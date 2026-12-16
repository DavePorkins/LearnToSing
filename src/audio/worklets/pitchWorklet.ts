import { ContinuousPitchDetector, SpikeProtector, VoiceTelemetry } from '../mpm'
import { ReferenceCanceller } from '../nlms'
import type { PitchCommand, PitchMessage } from '../pitchProtocol'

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
  private readonly detector = new ContinuousPitchDetector(this.analysisRate)
  private readonly canceller = new ReferenceCanceller(this.analysisRate)
  private readonly spikeProtector = new SpikeProtector()
  private readonly telemetry = new VoiceTelemetry(this.analysisRate)
  private readonly hop = Math.round(sampleRate * 0.016)
  private readonly pcm = new Float32Array(Math.round(sampleRate * 5))
  private readonly message = {
    type: 'frame',
    frame: { frequency: 0, clarity: 0, rms: 0, peak: 0, timestamp: 0, brightness: 0, vocalFry: 0, stability: 0 },
  } satisfies PitchMessage
  private analysisWrite = 0
  private analysisCount = 0
  private pcmWrite = 0
  private pcmCount = 0
  private hopCount = 0
  private strideCount = 0
  private strideSum = 0
  private referenceSum = 0
  private nativeEnergy = 0
  private nativePeak = 0
  private cancelReference = false

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<PitchCommand>) => {
      if (data.type === 'snapshot') {
        const samples = new Float32Array(this.pcmCount)
        const start = (this.pcmWrite - this.pcmCount + this.pcm.length) % this.pcm.length
        const head = Math.min(samples.length, this.pcm.length - start)
        samples.set(this.pcm.subarray(start, start + head))
        samples.set(this.pcm.subarray(0, samples.length - head), head)
        const response = { type: 'snapshot', id: data.id, samples, sampleRate } satisfies PitchMessage
        this.port.postMessage(response, [samples.buffer])
      } else if (data.type === 'reference-filter' && (data.reset || data.enabled !== this.cancelReference)) {
        this.cancelReference = data.enabled
        this.canceller.reset()
        this.detector.reset()
        this.spikeProtector.reset()
        this.telemetry.reset()
        this.analysisCount = 0
        this.message.frame.frequency = 0
        this.message.frame.clarity = 0
        this.message.frame.brightness = 0
        this.message.frame.vocalFry = 0
        this.message.frame.stability = 0
      }
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const mono = inputs[0][0]
    const reference = inputs[1][0]
    if (!mono) return true
    for (let index = 0; index < mono.length; index++) {
      const value = mono[index]
      this.pcm[this.pcmWrite] = value
      this.pcmWrite = (this.pcmWrite + 1) % this.pcm.length
      if (this.pcmCount < this.pcm.length) this.pcmCount++

      this.nativeEnergy += value * value
      this.nativePeak = Math.max(this.nativePeak, Math.abs(value))
      // Box-filter the downsampled signal to keep the NSDF cost off the full-rate render path.
      this.strideSum += value
      this.referenceSum += reference?.[index] ?? 0
      if (++this.strideCount === this.stride) {
        const mic = this.strideSum / this.stride
        this.analysis[this.analysisWrite] = this.cancelReference
          ? this.canceller.process(mic, this.referenceSum / this.stride) : mic
        this.analysisWrite = (this.analysisWrite + 1) % this.analysis.length
        if (this.analysisCount < this.analysis.length) this.analysisCount++
        this.strideCount = 0
        this.strideSum = 0
        this.referenceSum = 0
      }

      if (++this.hopCount === this.hop) {
        const frame = this.message.frame
        frame.timestamp = (currentFrame + index + 1) / sampleRate
        if (this.analysisCount >= this.pitchWindow.length) {
          for (let i = this.ordered.length - this.analysisCount; i < this.ordered.length; i++) {
            this.ordered[i] = this.analysis[(this.analysisWrite + i) % this.analysis.length]
          }
          this.detector.detect(this.pitchWindow, frame, frame.timestamp)
          const rawFrequency = frame.frequency
          frame.frequency = this.spikeProtector.update(rawFrequency)
          this.telemetry.update(this.pitchWindow, frame, rawFrequency,
            this.analysisCount === this.analysis.length ? this.ordered : this.pitchWindow)
          if (frame.vocalFry > 0.5) frame.frequency = 0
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
