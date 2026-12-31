import { reverseSamples } from './clipAnalysis'
import { crossfadeLoop, stretchPcm } from './clipStretch'
import { midiToHz } from './pitchMath'

export interface PlaybackSettings {
  speed: number
  reverse: boolean
  a?: number
  b?: number
}

export function setLoopPoint(settings: PlaybackSettings, point: 'a' | 'b', time: number) {
  const a = point === 'a' ? time : settings.a ?? 0
  const b = point === 'b' ? time : settings.b
  return b !== undefined && b < a ? { a: b, b: a } : { a, b }
}

export function monoPcm(buffer: AudioBuffer) {
  const samples = new Float32Array(buffer.length)
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) samples[i] += input[i] / buffer.numberOfChannels
  }
  return samples
}

const ramp = 0.008
interface Envelope {
  source: AudioBufferSourceNode
  gain: GainNode
  filters?: BiquadFilterNode[]
  started: number
  attack: number
  remaining: number
}

interface Voice extends Envelope {
  offset: number
  length: number
  speed: number
  reverse: boolean
  a: number
  b: number
}

/** The UI clock always uses original clip seconds. Only scrub previews vary
 * the playback rate. Each source has its own envelope for soft handovers. */
export class ClipPlayer {
  private cache = new Map<number, AudioBuffer>()
  private loop?: { input: AudioBuffer; start: number; end: number; buffer: AudioBuffer }
  private voice?: Voice
  private drag?: { resume: boolean; lastGrain: number; lastPos: number }
  private readonly grains = new Set<Envelope>()
  private scrubFilter?: BiquadFilterNode
  private readonly makeupGain: number
  private mixScale = 1
  private stoppedAt = 0

  constructor(private context: AudioContext, private buffer: AudioBuffer) {
    // Gently boost very quiet phone recordings during preview playback without touching raw downloads.
    let peak = 0
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch)
      const stride = Math.max(1, Math.floor(data.length / 24000))
      for (let i = 0; i < data.length; i += stride) {
        const value = Math.abs(data[i])
        if (value > peak) peak = value
      }
    }
    this.makeupGain = peak > 0.002 && peak < 0.35 ? Math.min(8, 0.7 / peak) : 1
  }

  hasSpeed(speed: number) {
    return speed === 1 || this.cache.has(speed) || this.cache.has(-speed)
  }

  private remember(key: number, buffer: AudioBuffer) {
    this.cache.set(key, buffer)
    // Keep both directions for short practice clips, bound derived PCM for
    // long songs. The currently playing source owns its buffer independently.
    let bytes = 0
    for (const [speed, entry] of [...this.cache].reverse()) {
      bytes += entry.length * entry.numberOfChannels * 4
      if (bytes > 160 * 1024 * 1024 && speed !== key) this.cache.delete(speed)
    }
    return buffer
  }

  cacheStretch(speed: number, samples: Float32Array) {
    const buffer = this.context.createBuffer(1, samples.length, this.buffer.sampleRate)
    buffer.getChannelData(0).set(samples)
    return this.remember(speed, buffer)
  }

  private render(speed: number, reverse: boolean) {
    const key = reverse ? -speed : speed
    if (key === 1) return this.buffer
    const cached = this.cache.get(key)
    if (cached) return cached
    let input = speed === 1 ? this.buffer : this.cache.get(-key)
    if (!input) {
      input = this.cacheStretch(speed, stretchPcm(monoPcm(this.buffer), this.buffer.sampleRate, speed))
      if (!reverse) return input
    }
    const { numberOfChannels, length, sampleRate } = input
    const reversed = this.context.createBuffer(numberOfChannels, length, sampleRate)
    for (let channel = 0; channel < numberOfChannels; channel++) {
      reversed.getChannelData(channel).set(reverseSamples(input.getChannelData(channel)))
    }
    return this.remember(key, reversed)
  }

  private loopBuffer(input: AudioBuffer, from: number, to: number) {
    const { length, sampleRate, numberOfChannels } = input
    const start = Math.min(length - 1, Math.max(0, Math.round(from * sampleRate)))
    const end = Math.max(start + 1, Math.min(length, Math.round(to * sampleRate)))
    const cached = this.loop
    if (cached && cached.input === input && cached.start === start && cached.end === end) return cached.buffer
    const buffer = this.context.createBuffer(numberOfChannels, end - start, sampleRate)
    for (let channel = 0; channel < numberOfChannels; channel++) {
      const samples = input.getChannelData(channel).subarray(start, end)
      buffer.getChannelData(channel).set(crossfadeLoop(samples, sampleRate))
    }
    this.loop = { input, start, end, buffer }
    return buffer
  }

  get playing() { return !!this.voice }

  get position() {
    if (!this.voice) return this.stoppedAt
    const { source, started, offset, length, speed, reverse, a, b } = this.voice
    const elapsed = offset + Math.max(0, this.context.currentTime - started)
    const time = source.loop ? (elapsed % length) * (b - a) / length : Math.min(b - a, elapsed * speed)
    return reverse ? b - time : a + time
  }

  /** Smoothly adjust original-audio mix level (0 = Piano-only A/B check, 0.48 = Mix, 1 = Original). */
  setMixGain(scale: number) {
    const next = Math.max(0, Math.min(1, scale))
    if (next === this.mixScale) return
    this.mixScale = next
    if (!this.voice) return
    const now = this.context.currentTime
    const target = this.makeupGain * this.mixScale
    this.voice.gain.gain.cancelScheduledValues(now)
    this.voice.gain.gain.linearRampToValueAtTime(target, now + 0.025)
  }

  play(position: number, settings: PlaybackSettings) {
    const { speed, reverse } = settings
    const duration = this.buffer.duration
    const { a: start, b: end } = settings
    const loop = start !== undefined && end !== undefined && end > start
    const a = loop ? start : 0
    const b = loop ? end : duration
    const input = this.render(speed, reverse)
    const rendered = loop ? this.loopBuffer(input, (reverse ? duration - b : a) / speed,
      (reverse ? duration - a : b) / speed) : input
    if (!loop) this.loop = undefined
    const distance = reverse ? b - position : position - a
    const offset = distance < 0 || distance >= b - a ? 0 : distance * rendered.duration / (b - a)
    this.pause()
    const voice = this.start(rendered, loop, offset, 1, this.context.destination, this.mixScale)
    this.voice = { ...voice, offset, length: rendered.duration, speed, reverse, a, b }
  }

  private buildSpotlightChain(bandMidi: number, semitoneRadius: number, target: AudioNode) {
    if (typeof this.context.createBiquadFilter !== 'function') return { entry: target, filters: [] as BiquadFilterNode[], boost: 1 }
    const nyquist = (this.context.sampleRate || this.buffer.sampleRate) * 0.46
    const loHz = Math.max(35, Math.min(nyquist * 0.85, midiToHz(bandMidi - semitoneRadius)))
    const hiHz = Math.max(loHz * 1.15, Math.min(nyquist, midiToHz(bandMidi + semitoneRadius)))
    const hp1 = this.context.createBiquadFilter()
    const hp2 = this.context.createBiquadFilter()
    const lp1 = this.context.createBiquadFilter()
    const lp2 = this.context.createBiquadFilter()
    hp1.type = hp2.type = 'highpass'
    lp1.type = lp2.type = 'lowpass'
    hp1.frequency.value = hp2.frequency.value = loHz
    lp1.frequency.value = lp2.frequency.value = hiHz
    hp1.Q.value = hp2.Q.value = lp1.Q.value = lp2.Q.value = 0.7071
    hp1.connect(hp2)
    hp2.connect(lp1)
    lp1.connect(lp2)
    lp2.connect(target)
    return { entry: hp1 as AudioNode, filters: [hp1, hp2, lp1, lp2], boost: 1.55 }
  }

  /**
   * "Spektrum-Pinsel" selective audition: plays a focused time slice of the original recording,
   * optionally isolated around `bandMidi ± semitoneRadius` so you hear ONLY that melody/note line!
   */
  auditionSegment(startSec: number, endSec: number, bandMidi?: number, semitoneRadius = 2.0) {
    const duration = this.buffer.duration
    const from = Math.max(0, Math.min(duration - 0.02, startSec))
    const to = Math.max(from + 0.08, Math.min(duration, endSec))
    const { sampleRate, numberOfChannels, length } = this.buffer
    const i0 = Math.max(0, Math.min(length - 2, Math.round(from * sampleRate)))
    const i1 = Math.max(i0 + 2, Math.min(length, Math.round(to * sampleRate)))
    const count = i1 - i0
    const slice = this.context.createBuffer(numberOfChannels, count, sampleRate)
    const fadeSamples = Math.min(Math.floor(count / 4), Math.round(0.015 * sampleRate))
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const dst = slice.getChannelData(ch)
      this.buffer.copyFromChannel(dst, ch, i0)
      for (let i = 0; i < fadeSamples; i++) {
        const w = 0.5 * (1 - Math.cos(Math.PI * i / Math.max(1, fadeSamples)))
        dst[i] *= w
        dst[count - 1 - i] *= w
      }
    }
    for (const grain of this.grains) this.fade(grain)
    this.grains.clear()
    const chain = bandMidi !== undefined
      ? this.buildSpotlightChain(bandMidi, semitoneRadius, this.context.destination)
      : { entry: this.context.destination as AudioNode, filters: [] as BiquadFilterNode[], boost: 1 }
    const env = this.start(slice, false, 0, 1, chain.entry, chain.boost, chain.filters)
    this.grains.add(env)
  }

  private start(rendered: AudioBuffer, loop: boolean, offset: number, rate: number,
    destination: AudioNode = this.context.destination, levelScale = 1, filters?: BiquadFilterNode[]): Envelope {
    const source = this.context.createBufferSource()
    const gain = this.context.createGain()
    source.buffer = rendered
    source.loop = loop
    source.playbackRate.value = rate
    source.connect(gain)
    gain.connect(destination)
    const started = this.context.currentTime
    const remaining = loop ? Infinity : (rendered.duration - offset) / rate
    const attack = Math.min(ramp, remaining / 2)
    const level = this.makeupGain * levelScale
    gain.gain.setValueAtTime(0, started)
    gain.gain.linearRampToValueAtTime(level, started + attack)
    if (!loop) {
      gain.gain.setValueAtTime(level, started + remaining - attack)
      gain.gain.linearRampToValueAtTime(0, started + remaining)
    }
    const envelope: Envelope = { source, gain, filters, started, attack, remaining }
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      filters?.forEach(f => f.disconnect())
      this.grains.delete(envelope)
      if (this.voice?.source === source) {
        this.stoppedAt = this.voice.reverse ? this.voice.a : this.voice.b
        this.voice = undefined
      }
    }
    source.start(started, offset)
    return envelope
  }

  private fade({ source, gain, started, attack, remaining }: Envelope) {
    const now = this.context.currentTime
    const elapsed = now - started
    const level = this.makeupGain
    if (remaining - elapsed > ramp) {
      gain.gain.cancelScheduledValues(now)
      if (elapsed < attack) gain.gain.linearRampToValueAtTime(level * elapsed / attack, now)
      else gain.gain.setValueAtTime(level, now)
      gain.gain.linearRampToValueAtTime(0, now + ramp)
      source.stop(now + ramp)
    }
  }

  /** Silky 50% overlap-add Hann vocal-freeze scrub preview with optional bandpass Brush spotlight (`bandMidi`). */
  scrub(position: number, velocity: number, bandMidi?: number) {
    if (!this.drag) {
      const resume = this.playing
      this.pause()
      this.drag = { resume, lastGrain: -Infinity, lastPos: -Infinity }
    }
    this.stoppedAt = Math.max(0, Math.min(this.buffer.duration, position))
    const now = this.context.currentTime
    if (!velocity || now - this.drag.lastGrain < 0.08 || Math.abs(this.stoppedAt - this.drag.lastPos) < 0.015) return
    this.drag.lastGrain = now
    this.drag.lastPos = this.stoppedAt
    const { sampleRate, numberOfChannels, length } = this.buffer
    const count = Math.min(length, Math.round(0.16 * sampleRate))
    if (count < 2) return
    const start = Math.max(0, Math.min(length - count, Math.round(this.stoppedAt * sampleRate - count / 2)))
    const buffer = this.context.createBuffer(numberOfChannels, count, sampleRate)
    const denom = count - 1
    for (let channel = 0; channel < numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel)
      this.buffer.copyFromChannel(samples, channel, start)
      for (let i = 0; i < count; i++) {
        // Raised-cosine Hann bell sums to constant amplitude at 50% overlap.
        samples[i] *= 0.55 * 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom))
      }
    }
    if (bandMidi !== undefined) {
      const chain = this.buildSpotlightChain(bandMidi, 2.2, this.context.destination)
      const grain = this.start(buffer, false, 0, 1, chain.entry, chain.boost, chain.filters)
      this.grains.add(grain)
      return
    }
    if (!this.scrubFilter && typeof this.context.createBiquadFilter === 'function') {
      const filter = this.context.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 3200
      filter.Q.value = 0.6
      filter.connect(this.context.destination)
      this.scrubFilter = filter
    }
    const grain = this.start(buffer, false, 0, 1, this.scrubFilter ?? this.context.destination)
    this.grains.add(grain)
  }

  endScrub(position: number, settings: PlaybackSettings) {
    if (!this.drag) return
    const { resume } = this.drag
    this.pause()
    this.stoppedAt = Math.max(0, Math.min(this.buffer.duration, position))
    if (resume) this.play(this.stoppedAt, settings)
  }

  pause() {
    this.stoppedAt = this.position
    if (this.voice) this.fade(this.voice)
    for (const grain of this.grains) this.fade(grain)
    this.voice = undefined
    this.grains.clear()
    this.drag = undefined
    return this.stoppedAt
  }

  dispose() {
    this.pause()
    this.scrubFilter?.disconnect()
    this.scrubFilter = undefined
    this.cache.clear()
    this.loop = undefined
  }
}
