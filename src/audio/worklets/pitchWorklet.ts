import { ContinuousPitchDetector, SpikeProtector, vocalFryThreshold, VoiceTelemetry } from '../mpm'
import { ReferenceCanceller } from '../nlms'
import { PitchLowPass } from '../pitchLowPass'
import { referenceFrequency, VoiceDiscriminator } from '../voiceDiscriminator'
import type { ReferenceFilter } from '../micOptions'
import { speakerReferenceGuardSec } from '../pitchProtocol'
import type { AcousticProbe, PitchCommand, PitchMessage, ReferenceTone } from '../pitchProtocol'

declare const sampleRate: number
declare const currentFrame: number
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort
  abstract process(inputs: Float32Array[][]): boolean
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class PitchWorklet extends AudioWorkletProcessor {
  private readonly stride = Math.max(1, Math.round(sampleRate / 16000))
  private readonly analysisRate = sampleRate / this.stride
  // A 160 ms window holds at least three pulses even at 20 Hz.
  private readonly analysis = new Float32Array(Math.ceil(this.analysisRate * 0.16))
  private readonly ordered = new Float32Array(this.analysis.length)
  private readonly pitchWindow = this.ordered.subarray(this.ordered.length - Math.ceil(this.analysisRate * 0.064))
  private readonly reference = new Float32Array(this.analysis.length)
  private readonly render = new Float32Array(this.pitchWindow.length)
  private probe?: AcousticProbe
  private readonly detector = new ContinuousPitchDetector(this.analysisRate)
  private readonly canceller = new ReferenceCanceller(this.analysisRate)
  private readonly spikeProtector = new SpikeProtector()
  private readonly telemetry = new VoiceTelemetry(this.analysisRate)
  private readonly discriminator = new VoiceDiscriminator(this.analysisRate, this.analysis.length, this.pitchWindow.length)
  private readonly tones: ReferenceTone[] = []
  private readonly hop = Math.round(sampleRate * 0.016)
  // 300-second (5-minute!) 16-bit rolling PCM ring buffer (~28.8 MB at 48 kHz, allocation-free in process()!).
  private readonly pcm = new Int16Array(Math.round(sampleRate * 300))
  private readonly message: Extract<PitchMessage, { type: 'frame' }> = {
    type: 'frame',
    frame: {
      frequency: 0, clarity: 0, rms: 0, peak: 0, timestamp: 0, brightness: 0, vocalFry: 0, stability: 0,
      isLikelyReference: false, referenceActive: false, voiceEvidence: undefined, probeVerified: false,
    },
  }
  private analysisWrite = 0
  private analysisCount = 0
  private pcmWrite = 0
  private pcmCount = 0
  private hopCount = 0
  private strideCount = 0
  private readonly micLowPass = new PitchLowPass(this.stride)
  private readonly referenceLowPass = new PitchLowPass(this.stride)
  private nativeEnergy = 0
  private nativePeak = 0
  private referenceFilter: ReferenceFilter = 'off'
  private hadReference = false

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<PitchCommand>) => {
      if (data.type === 'snapshot') {
        const limit = data.maxSeconds && data.maxSeconds > 0
          ? Math.min(this.pcmCount, Math.round(sampleRate * data.maxSeconds))
          : this.pcmCount
        const samples = new Float32Array(limit)
        const start = (this.pcmWrite - limit + this.pcm.length) % this.pcm.length
        const inv = 1 / 32768
        for (let i = 0; i < limit; i++) {
          samples[i] = this.pcm[(start + i) % this.pcm.length] * inv
        }
        const response = { type: 'snapshot', id: data.id, samples, sampleRate } satisfies PitchMessage
        this.port.postMessage(response, [samples.buffer])
      } else if (data.type === 'reference-probe') {
        this.probe = data
      } else if (data.type === 'reference-tone') {
        const now = currentFrame / sampleRate
        for (let i = this.tones.length - 1; i >= 0; i--) {
          if (this.tones[i].id === data.id || this.tones[i].stopAt + speakerReferenceGuardSec <= now) this.tones.splice(i, 1)
        }
        if (data.referenceHz > 0) this.tones.push(data)
      } else if (data.type === 'reference-filter' && (data.reset || data.mode !== this.referenceFilter)) {
        this.referenceFilter = data.mode
        this.canceller.reset()
        this.detector.reset()
        this.spikeProtector.reset()
        this.telemetry.reset()
        this.discriminator.reset()
        this.analysisCount = 0
        this.message.frame.frequency = 0
        this.message.frame.clarity = 0
        this.message.frame.brightness = 0
        this.message.frame.vocalFry = 0
        this.message.frame.stability = 0
        this.message.frame.isLikelyReference = false
      }
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const mono = inputs[0]?.[0]
    const reference = inputs[1]?.[0]
    if (!mono) return true
    const cancelReference = this.referenceFilter === 'nlms' && this.findReference(currentFrame / sampleRate, 0) !== undefined
    for (let index = 0; index < mono.length; index++) {
      const value = mono[index]
      const clamped = value > 1 ? 1 : value < -1 ? -1 : value
      this.pcm[this.pcmWrite] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767)
      this.pcmWrite = (this.pcmWrite + 1) % this.pcm.length
      if (this.pcmCount < this.pcm.length) this.pcmCount++

      this.nativeEnergy += value * value
      this.nativePeak = Math.max(this.nativePeak, Math.abs(value))
      // Match the phase delay of the two NLMS inputs, including during reference tails.
      const mic = this.micLowPass.filter(value)
      const ref = this.referenceLowPass.filter(reference?.[index] ?? 0)
      if (++this.strideCount === this.stride) {
        this.reference[this.analysisWrite] = ref
        this.analysis[this.analysisWrite] = cancelReference ? this.canceller.process(mic, ref) : mic
        this.analysisWrite = (this.analysisWrite + 1) % this.analysis.length
        if (this.analysisCount < this.analysis.length) this.analysisCount++
        this.strideCount = 0
      }

      if (++this.hopCount === this.hop) {
        const frame = this.message.frame
        frame.voiceEvidence = undefined
        frame.probeVerified = false
        frame.timestamp = (currentFrame + index + 1) / sampleRate
        frame.referenceActive = this.referenceFilter !== 'off'
          && this.findReference(frame.timestamp, 0, speakerReferenceGuardSec) !== undefined
        if (this.analysisCount >= this.pitchWindow.length) {
          for (let i = this.ordered.length - this.analysisCount; i < this.ordered.length; i++) {
            this.ordered[i] = this.analysis[(this.analysisWrite + i) % this.analysis.length]
          }
          this.detector.detect(this.pitchWindow, frame, frame.timestamp)
          const tone = this.referenceFilter === 'off' ? undefined : this.findReference(frame.timestamp, frame.frequency)
          frame.isLikelyReference = false
          let recovered = false
          if (tone) {
            const hz = referenceFrequency(tone, frame.timestamp - 0.032)
            const active = this.referenceFilter === 'speaker' && tone.activeSustain
            if (active) {
              for (let i = 0; i < this.render.length; i++) {
                this.render[i] = this.reference[(this.analysisWrite + this.reference.length - this.render.length + i) % this.reference.length]
              }
            }
            recovered = this.discriminator.analyze(this.ordered, this.pitchWindow, frame, tone, hz, this.analysisCount,
              this.tones, active ? this.render : undefined, frame.timestamp - this.strideCount / sampleRate, this.probe)
          } else if (this.hadReference) {
            this.discriminator.reset()
          }
          this.hadReference = tone !== undefined
          const candidate = frame.isLikelyReference ? 0 : frame.frequency
          frame.frequency = this.spikeProtector.update(candidate)
          const samples = recovered ? this.discriminator.filteredPitch : this.pitchWindow
          const pulses = !recovered && this.analysisCount === this.analysis.length ? this.ordered : samples
          this.telemetry.update(samples, frame, pulses, candidate)
          if (frame.vocalFry >= vocalFryThreshold) this.spikeProtector.reset()
          if (frame.voiceEvidence === 'verified' && !frame.frequency) {
            frame.voiceEvidence = frame.probeVerified ? 'verifying' : 'uncertain'
            frame.isLikelyReference = true
            frame.probeVerified = false
          }
          if (this.referenceFilter === 'speaker' && !frame.referenceActive && frame.frequency > 0) {
            frame.voiceEvidence = 'verified'
          }
        }
        frame.rms = Math.sqrt(this.nativeEnergy / this.hop)
        frame.peak = this.nativePeak
        this.port.postMessage(this.message)
        this.hopCount = 0
        this.nativeEnergy = 0
        this.nativePeak = 0
      }
    }
    return true
  }

  private findReference(time: number, pitch: number, tail = 0.064) {
    let best: ReferenceTone | undefined
    let distance = Infinity
    for (let i = this.tones.length - 1; i >= 0; i--) {
      const tone = this.tones[i]
      if (time < tone.at || time >= tone.stopAt + tail) continue
      if (tone.activeSustain && time < tone.stopAt) return tone
      if (!(pitch > 0)) {
        best ??= tone
        continue
      }
      const hz = referenceFrequency(tone, time - 0.032)
      const difference = Math.abs(Math.log2(pitch / hz))
      if (difference < distance) {
        distance = difference
        best = tone
      }
    }
    return best
  }
}

registerProcessor('learn-to-sing-pitch', PitchWorklet)

/** WAV fallback captures the same post-gate signal as MediaRecorder. */
class PcmRecorderWorklet extends AudioWorkletProcessor {
  private readonly chunk = {
    type: 'record-chunk',
    samples: new Float32Array(4096),
    length: 0,
  } satisfies PitchMessage
  private recording = false

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<PitchCommand>) => {
      if (data.type === 'record-start') {
        this.chunk.length = 0
        this.recording = true
      } else if (data.type === 'record-stop') {
        this.recording = false
        this.flush()
        this.port.postMessage({ type: 'record-end' } satisfies PitchMessage)
      }
    }
  }

  private flush() {
    if (this.chunk.length) this.port.postMessage(this.chunk)
    this.chunk.length = 0
  }

  process(inputs: Float32Array[][]) {
    const mono = inputs[0][0]
    if (this.recording && mono) {
      for (let i = 0; i < mono.length; i++) {
        this.chunk.samples[this.chunk.length++] = mono[i]
        if (this.chunk.length === this.chunk.samples.length) this.flush()
      }
    }
    return true
  }
}

registerProcessor('learn-to-sing-recorder', PcmRecorderWorklet)
