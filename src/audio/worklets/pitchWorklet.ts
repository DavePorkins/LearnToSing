import { MpmDetector, OctaveStability } from '../mpm'
import type { PitchCommand, PitchMessage } from '../pitchProtocol'

declare const sampleRate: number
declare const currentFrame: number
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort
  abstract process(inputs: Float32Array[][]): boolean
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class PitchWorklet extends AudioWorkletProcessor {
  private readonly stride = Math.max(1, Math.round(sampleRate / 12000))
  private readonly analysisRate = sampleRate / this.stride
  private readonly analysis = new Float32Array(Math.ceil(this.analysisRate * 0.064))
  private readonly ordered = new Float32Array(this.analysis.length)
  private readonly detector = new MpmDetector(this.analysisRate)
  private readonly stability = new OctaveStability()
  private readonly hop = Math.round(sampleRate * 0.016)
  private readonly pcm = new Float32Array(Math.round(sampleRate * 5))
  private readonly message = {
    type: 'frame',
    frame: { frequency: 0, clarity: 0, rms: 0, peak: 0, timestamp: 0 },
  } satisfies PitchMessage
  private readonly chunk = {
    type: 'record-chunk',
    samples: new Float32Array(4096),
    length: 0,
  } satisfies PitchMessage
  private analysisWrite = 0
  private analysisCount = 0
  private pcmWrite = 0
  private pcmCount = 0
  private hopCount = 0
  private strideCount = 0
  private strideSum = 0
  private nativeEnergy = 0
  private nativePeak = 0
  private recording = false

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
      } else if (data.type === 'record-start') {
        this.chunk.length = 0
        this.recording = true
      } else {
        this.recording = false
        this.flushChunk()
        this.port.postMessage({ type: 'record-end' } satisfies PitchMessage)
      }
    }
  }

  private flushChunk() {
    // MessagePort clones the reusable buffer. The render callback never builds a chunk.
    if (this.chunk.length) this.port.postMessage(this.chunk)
    this.chunk.length = 0
  }

  process(inputs: Float32Array[][]): boolean {
    const mono = inputs[0][0]
    const processed = inputs[1][0]
    if (!mono) return true
    for (let index = 0; index < mono.length; index++) {
      const value = mono[index]
      this.pcm[this.pcmWrite] = value
      this.pcmWrite = (this.pcmWrite + 1) % this.pcm.length
      if (this.pcmCount < this.pcm.length) this.pcmCount++

      if (this.recording) {
        this.chunk.samples[this.chunk.length++] = processed?.[index] ?? 0
        if (this.chunk.length === this.chunk.samples.length) this.flushChunk()
      }

      this.nativeEnergy += value * value
      this.nativePeak = Math.max(this.nativePeak, Math.abs(value))
      // Box-filter the downsampled signal to keep the NSDF cost off the full-rate render path.
      this.strideSum += value
      if (++this.strideCount === this.stride) {
        this.analysis[this.analysisWrite] = this.strideSum / this.stride
        this.analysisWrite = (this.analysisWrite + 1) % this.analysis.length
        if (this.analysisCount < this.analysis.length) this.analysisCount++
        this.strideCount = 0
        this.strideSum = 0
      }

      if (++this.hopCount === this.hop) {
        const frame = this.message.frame
        if (this.analysisCount === this.analysis.length) {
          for (let i = 0; i < this.ordered.length; i++) {
            this.ordered[i] = this.analysis[(this.analysisWrite + i) % this.analysis.length]
          }
          this.detector.detect(this.ordered, frame)
        }
        frame.frequency = this.stability.update(frame.frequency)
        frame.rms = Math.sqrt(this.nativeEnergy / this.hop)
        frame.peak = this.nativePeak
        frame.timestamp = (currentFrame + index + 1) / sampleRate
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
