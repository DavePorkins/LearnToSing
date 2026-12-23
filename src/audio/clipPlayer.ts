import { reverseSamples } from './clipAnalysis'

export interface PlaybackSettings {
  speed: number
  reverse: boolean
  a?: number
  b?: number
}

/** Positions exposed to the UI are always in original clip seconds. The source
 * and its clock both run forward, even when reading the reversed buffer. */
export class ClipPlayer {
  private reversed?: AudioBuffer
  private source?: AudioBufferSourceNode
  private startedAt = 0
  private offset = 0

  constructor(private context: AudioContext, private buffer: AudioBuffer) {}

  private reverseBuffer() {
    if (this.reversed) return this.reversed
    const { numberOfChannels, length, sampleRate } = this.buffer
    const reversed = this.context.createBuffer(numberOfChannels, length, sampleRate)
    for (let channel = 0; channel < numberOfChannels; channel++) {
      reversed.getChannelData(channel).set(reverseSamples(this.buffer.getChannelData(channel)))
    }
    this.reversed = reversed
    return reversed
  }

  get playing() { return !!this.source }

  get position() {
    const source = this.source
    if (!source) return this.offset
    const elapsed = Math.max(0, this.context.currentTime - this.startedAt) * source.playbackRate.value
    let time = this.offset + elapsed
    if (source.loop) {
      time = source.loopStart + (time - source.loopStart) % (source.loopEnd - source.loopStart)
    }
    time = Math.min(this.buffer.duration, time)
    return source.buffer === this.reversed ? this.buffer.duration - time : time
  }

  play(position: number, { speed, reverse, a, b }: PlaybackSettings) {
    this.pause()
    const source = this.context.createBufferSource()
    const duration = this.buffer.duration
    source.buffer = reverse ? this.reverseBuffer() : this.buffer
    source.playbackRate.value = speed
    if (a !== undefined && b !== undefined && b > a) {
      source.loop = true
      source.loopStart = reverse ? duration - b : a
      source.loopEnd = reverse ? duration - a : b
    }
    let offset = reverse ? duration - position : position
    if (offset < source.loopStart || offset >= (source.loop ? source.loopEnd : duration)) offset = source.loopStart
    this.offset = offset
    source.connect(this.context.destination)
    source.onended = () => {
      if (this.source !== source) return
      this.offset = reverse ? 0 : duration
      this.source = undefined
      source.disconnect()
    }
    this.startedAt = this.context.currentTime
    this.source = source
    source.start(this.startedAt, offset)
  }

  pause() {
    if (!this.source) return this.offset
    this.offset = this.position
    this.source.onended = null
    this.source.stop()
    this.source.disconnect()
    this.source = undefined
    return this.offset
  }

  dispose() {
    this.pause()
    this.reversed = undefined
  }
}
