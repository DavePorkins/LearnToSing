export const livePcmHistorySec = 300

export interface AudioFrameClock {
  sampleRate: number
  audioTime: number
  performanceMs: number
}

export function audioFrameAt(clock: AudioFrameClock, timeMs: number) {
  return Math.round((clock.audioTime + (timeMs - clock.performanceMs) / 1000) * clock.sampleRate)
}

export function audioFrameTimeMs(clock: AudioFrameClock, frame: number) {
  return clock.performanceMs + (frame / clock.sampleRate - clock.audioTime) * 1000
}

/** Absolute, half-open frame ranges over a preallocated Int16 ring. */
export class LivePcmRing {
  private readonly data: Int16Array
  private endFrame = 0
  private count = 0

  constructor(capacity: number) {
    this.data = new Int16Array(capacity)
  }

  append(samples: Float32Array, startFrame: number) {
    const { data } = this
    const capacity = data.length
    if (this.count && startFrame !== this.endFrame) {
      const gap = startFrame - this.endFrame
      if (gap > 0 && gap < capacity) {
        const pos = this.endFrame % capacity
        const first = Math.min(gap, capacity - pos)
        data.fill(0, pos, pos + first)
        if (gap > first) data.fill(0, 0, gap - first)
        this.count = Math.min(capacity, this.count + gap)
      } else {
        this.count = 0
      }
    }
    let pos = startFrame % capacity
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]))
      data[pos] = Math.round(value * (value < 0 ? 32768 : 32767))
      if (++pos === capacity) pos = 0
    }
    this.endFrame = startFrame + samples.length
    this.count = Math.min(capacity, this.count + samples.length)
  }

  snapshot(from: number, to: number) {
    const { data, endFrame, count } = this
    const end = Math.min(to, endFrame)
    const start = Math.max(from, endFrame - count)
    const samples = new Float32Array(Math.max(0, end - start))
    let pos = start % data.length
    for (let i = 0; i < samples.length; i++) {
      samples[i] = data[pos] / 32768
      if (++pos === data.length) pos = 0
    }
    return { samples, endFrame: end }
  }
}
