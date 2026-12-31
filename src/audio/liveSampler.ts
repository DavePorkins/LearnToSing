import { midiToHz } from './pitchMath'

/**
 * UI-free Live Retro-Sampler engine.
 * Supports simultaneous playback, velvety scrubbing, crossfade-looping, AND
 * 2D Time × Frequency bandpass isolation (listen to specific overtones or pitch bands!).
 */

const maxReplays = 12
const maxMakeupGain = 6.3 // +16 dB for quiet acoustic captures
const targetPeak = 0.72
const loopFadeSec = 0.028
const scrubGrainSec = 0.095
const scrubMinIntervalMs = 36

export interface FrequencyBand {
  lowMidi: number
  highMidi: number
}

/** The corner frequencies shared by playback and the on-screen brush band. */
export function sampleBandCutoffs(band: FrequencyBand, sampleRate: number) {
  const nyquistMargin = sampleRate * 0.45
  const lowHz = Math.max(24, Math.min(nyquistMargin * 0.9, midiToHz(Math.min(band.lowMidi, band.highMidi))))
  const highHz = Math.max(lowHz * 1.08, Math.min(nyquistMargin, midiToHz(Math.max(band.lowMidi, band.highMidi))))
  return { lowHz, highHz }
}

export interface CapturedTimeline {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
  /** performance.now() timestamp corresponding to the last sample in `samples`. */
  capturedAtMs: number
}

export interface ActiveReplay {
  id: number
  startMs: number
  endMs: number
  startedAtMs: number
  band?: FrequencyBand
}

export interface ActiveLoop {
  id: number
  startMs: number
  endMs: number
  durationMs: number
  startedAtMs: number
  band?: FrequencyBand
}

interface PlayingReplay {
  source: AudioBufferSourceNode
  gain: GainNode
  filters: BiquadFilterNode[]
  baseGain: number
  meta: ActiveReplay
}

interface PlayingLoop extends ActiveLoop {
  source: AudioBufferSourceNode
  gain: GainNode
  filters: BiquadFilterNode[]
  baseGain: number
}

/** Smoothly lifts quiet retro-captured slices toward a comfortable listening peak without clipping. */
export function computeSampleGain(samples: Float32Array, start = 0, end = samples.length): number {
  const from = Math.max(0, Math.min(samples.length, Math.floor(start)))
  const to = Math.max(from, Math.min(samples.length, Math.floor(end)))
  let peak = 0
  for (let i = from; i < to; i++) {
    const abs = Math.abs(samples[i])
    if (abs > peak) peak = abs
  }
  if (peak < 1e-4) return 1
  if (peak >= targetPeak) return Math.min(1, 0.92 / peak)
  return Math.min(maxMakeupGain, targetPeak / peak)
}

/**
 * Extracts `[start, end)` and blends the trailing seam into the head with an equal-power
 * cosine/sine crossfade so live vocal/audio loops play seamlessly with zero clicks.
 */
export function extractCrossfadedLoop(samples: Float32Array, start: number, end: number, crossfadeSamples: number): Float32Array {
  const from = Math.max(0, Math.min(samples.length, Math.floor(start)))
  const to = Math.max(from + 1, Math.min(samples.length, Math.floor(end)))
  const rawLength = to - from
  const fade = Math.max(0, Math.min(Math.floor(crossfadeSamples), Math.floor(rawLength / 4)))
  const outLength = Math.max(1, rawLength - fade)
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) out[i] = samples[from + i]
  if (fade > 0) {
    for (let i = 0; i < fade; i++) {
      const t = i / fade
      const headWeight = Math.sin(t * Math.PI * 0.5)
      const tailWeight = Math.cos(t * Math.PI * 0.5)
      out[i] = out[i] * headWeight + samples[from + outLength + i] * tailWeight
    }
  }
  return out
}

export class LiveSampler {
  private readonly master: GainNode
  private readonly scrubFilter: BiquadFilterNode
  private timeline?: CapturedTimeline
  private readonly replays = new Map<number, PlayingReplay>()
  private readonly holdLoops = new Map<number, PlayingLoop>()
  private readonly loops = new Map<number, PlayingLoop>()
  private readonly lastScrubByPointer = new Map<number, number>()
  private nextLoopId = 1
  private volume = 0.85

  constructor(
    private readonly context: AudioContext,
    destination: AudioNode = context.destination,
    private readonly onCountChange?: (counts: { replays: number; loops: number }) => void,
  ) {
    this.master = context.createGain()
    this.master.gain.value = this.volume
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -4
    limiter.knee.value = 16
    limiter.ratio.value = 4
    limiter.attack.value = 0.004
    limiter.release.value = 0.12
    this.scrubFilter = context.createBiquadFilter()
    this.scrubFilter.type = 'lowpass'
    this.scrubFilter.frequency.value = 8000
    this.scrubFilter.Q.value = 0.65
    this.scrubFilter.connect(this.master)
    this.master.connect(limiter).connect(destination)
  }

  private notifyCounts() {
    this.onCountChange?.({ replays: this.replays.size + this.holdLoops.size, loops: this.loops.size })
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume))
    this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.02)
  }

  get currentTimeline() { return this.timeline }

  get loopCount() { return this.loops.size }

  get replayCount() { return this.replays.size }

  loadTimeline(samples: Float32Array<ArrayBuffer>, sampleRate: number, capturedAtMs: number) {
    this.timeline = { samples, sampleRate, capturedAtMs }
  }

  private sampleIndexAt(timeMs: number, timeline: CapturedTimeline) {
    const durationMs = (timeline.samples.length / timeline.sampleRate) * 1000
    const startTimelineMs = timeline.capturedAtMs - durationMs
    const clampedMs = Math.max(startTimelineMs, Math.min(timeline.capturedAtMs, timeMs))
    return Math.floor(((clampedMs - startTimelineMs) / 1000) * timeline.sampleRate)
  }

  /** Build a steep 24 dB/oct Butterworth highpass + lowpass chain to isolate a 2D spectrogram frequency band! */
  private connectThroughBand(source: AudioNode, target: AudioNode, band?: FrequencyBand): { filters: BiquadFilterNode[]; makeup: number } {
    if (!band) {
      source.connect(target)
      return { filters: [], makeup: 1 }
    }
    const lo = Math.min(band.lowMidi, band.highMidi)
    const hi = Math.max(band.lowMidi, band.highMidi)
    const { lowHz, highHz } = sampleBandCutoffs(band, this.context.sampleRate || 48000)
    const filters: BiquadFilterNode[] = []
    let head: AudioNode = source
    for (let stage = 0; stage < 2; stage++) {
      const hp = this.context.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = lowHz
      hp.Q.value = Math.SQRT1_2
      head.connect(hp)
      head = hp
      filters.push(hp)
    }
    for (let stage = 0; stage < 2; stage++) {
      const lp = this.context.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = highHz
      lp.Q.value = Math.SQRT1_2
      head.connect(lp)
      head = lp
      filters.push(lp)
    }
    head.connect(target)
    // Gentle makeup boost when isolating narrow overtone bands so quiet harmonics stay clearly audible!
    const octaves = Math.max(0.25, (hi - lo) / 12)
    const makeup = Math.min(2.6, 1 + 0.85 / Math.sqrt(octaves))
    return { filters, makeup }
  }

  private rebalanceVoices() {
    const total = this.replays.size + this.holdLoops.size + this.loops.size
    const scale = 1 / Math.sqrt(Math.max(1, total))
    const now = this.context.currentTime
    for (const replay of this.replays.values()) {
      replay.gain.gain.setTargetAtTime(replay.baseGain * scale, now, 0.02)
    }
    for (const loop of this.holdLoops.values()) {
      loop.gain.gain.setTargetAtTime(loop.baseGain * scale, now, 0.02)
    }
    for (const loop of this.loops.values()) {
      loop.gain.gain.setTargetAtTime(loop.baseGain * scale, now, 0.025)
    }
  }

  /** Play back the captured rolling buffer from `startMs` forward; supports optional frequency band isolation. */
  playReplay(startMs: number, nowMs: number, id = 0, durationLimitSec?: number, band?: FrequencyBand): ActiveReplay | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 64) return
    this.stopReplay(id)
    if (this.replays.size >= maxReplays) {
      const oldest = this.replays.keys().next().value
      if (oldest !== undefined) this.stopReplay(oldest)
    }
    const startIdx = Math.min(timeline.samples.length - 64, this.sampleIndexAt(startMs, timeline))
    const maxSamples = durationLimitSec ? Math.round(durationLimitSec * timeline.sampleRate) : timeline.samples.length
    const endIdx = Math.min(timeline.samples.length, startIdx + maxSamples)
    const length = endIdx - startIdx
    if (length < 64) return

    const buffer = this.context.createBuffer(1, length, timeline.sampleRate)
    buffer.getChannelData(0).set(timeline.samples.subarray(startIdx, endIdx))
    const source = this.context.createBufferSource()
    source.buffer = buffer
    const gain = this.context.createGain()
    const { filters, makeup } = this.connectThroughBand(source, gain, band)
    const baseGain = Math.min(maxMakeupGain, computeSampleGain(timeline.samples, startIdx, endIdx) * makeup)
    gain.connect(this.master)

    const now = this.context.currentTime
    const durSec = length / timeline.sampleRate
    const scale = 1 / Math.sqrt(Math.max(1, this.replays.size + this.loops.size + 1))
    const fadeIn = Math.min(0.012, durSec * 0.2)
    const fadeOut = Math.min(0.025, durSec * 0.2)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(baseGain * scale, now + fadeIn)
    gain.gain.setValueAtTime(baseGain * scale, Math.max(now + fadeIn, now + durSec - fadeOut))
    gain.gain.linearRampToValueAtTime(0, now + durSec)

    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const actualEndMs = timeline.capturedAtMs - ((timeline.samples.length - endIdx) / timeline.sampleRate) * 1000
    const meta: ActiveReplay = { id, startMs: actualStartMs, endMs: actualEndMs, startedAtMs: nowMs, band }
    const entry: PlayingReplay = { source, gain, filters, baseGain, meta }
    this.replays.set(id, entry)
    this.rebalanceVoices()
    this.notifyCounts()
    source.onended = () => {
      source.disconnect()
      for (const f of filters) f.disconnect()
      gain.disconnect()
      if (this.replays.get(id) === entry) {
        this.replays.delete(id)
        this.rebalanceVoices()
        this.notifyCounts()
      }
    }
    source.start(now)
    return meta
  }

  /** Play a velvety Hann-windowed scrub grain at `timeMs`, optionally band-isolated under the Brush (`band`). */
  scrubAt(timeMs: number, direction: number, nowMs: number, id = 0, band?: FrequencyBand) {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 128) return
    const lastAt = this.lastScrubByPointer.get(id) ?? 0
    if (nowMs - lastAt < scrubMinIntervalMs) return
    this.lastScrubByPointer.set(id, nowMs)

    const grainSamples = Math.min(timeline.samples.length, Math.max(128, Math.round(scrubGrainSec * timeline.sampleRate)))
    const centerIdx = this.sampleIndexAt(timeMs, timeline)
    const startIdx = Math.max(0, Math.min(timeline.samples.length - grainSamples, centerIdx - Math.floor(grainSamples / 2)))
    // Compensate for the Hann window's 0.5 average amplitude so scrubbing matches tap/replay loudness seamlessly!
    const gainLevel = Math.min(maxMakeupGain, computeSampleGain(timeline.samples, startIdx, startIdx + grainSamples) * 1.25)

    const buffer = this.context.createBuffer(1, grainSamples, timeline.sampleRate)
    const out = buffer.getChannelData(0)
    const reverse = direction < 0
    for (let i = 0; i < grainSamples; i++) {
      const window = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainSamples - 1)))
      const srcIdx = reverse ? startIdx + (grainSamples - 1 - i) : startIdx + i
      out[i] = timeline.samples[srcIdx] * window * gainLevel
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    if (band) {
      const gain = this.context.createGain()
      const { filters, makeup } = this.connectThroughBand(source, gain, band)
      gain.gain.value = Math.min(2.6, makeup)
      gain.connect(this.master)
      source.onended = () => {
        source.disconnect()
        for (const f of filters) f.disconnect()
        gain.disconnect()
      }
    } else {
      source.connect(this.scrubFilter)
      source.onended = () => source.disconnect()
    }
    source.start(this.context.currentTime)
    return true
  }

  stopReplay(id?: number) {
    if (id === undefined) {
      for (const key of Array.from(this.replays.keys())) this.stopReplay(key)
      this.lastScrubByPointer.clear()
      return
    }
    this.lastScrubByPointer.delete(id)
    const current = this.replays.get(id)
    if (!current) return
    this.replays.delete(id)
    const now = this.context.currentTime
    current.gain.gain.cancelScheduledValues(now)
    current.gain.gain.setTargetAtTime(0, now, 0.012)
    try { current.source.stop(now + 0.05) } catch { /* already ended */ }
    this.rebalanceVoices()
    this.notifyCounts()
  }

  /** Start a temporary continuous crossfaded loop while the user holds down (Slice or selective Brush). */
  startHoldLoop(startMs: number, endMs: number, nowMs: number, id = 0, band?: FrequencyBand): ActiveLoop | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 256) return
    this.stopHoldLoop(id)
    const loMs = Math.min(startMs, endMs)
    const hiMs = Math.max(startMs, endMs)
    const minSamples = Math.round(0.08 * timeline.sampleRate)
    const maxSamples = Math.round(6.0 * timeline.sampleRate)

    let startIdx = this.sampleIndexAt(loMs, timeline)
    let endIdx = this.sampleIndexAt(hiMs, timeline)
    if (endIdx - startIdx < minSamples) {
      const half = Math.round(0.16 * timeline.sampleRate)
      startIdx = Math.max(0, startIdx - half)
      endIdx = Math.min(timeline.samples.length, startIdx + half * 2)
    }
    if (endIdx - startIdx > maxSamples) endIdx = startIdx + maxSamples
    if (endIdx - startIdx < minSamples) return

    const fadeSamples = Math.min(Math.round(loopFadeSec * timeline.sampleRate), Math.floor((endIdx - startIdx) / 4))
    const looped = extractCrossfadedLoop(timeline.samples, startIdx, endIdx, fadeSamples)
    const buffer = this.context.createBuffer(1, looped.length, timeline.sampleRate)
    buffer.getChannelData(0).set(looped)

    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = this.context.createGain()
    const { filters, makeup } = this.connectThroughBand(source, gain, band)
    const baseGain = Math.min(maxMakeupGain, computeSampleGain(looped) * makeup)
    const now = this.context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.connect(this.master)

    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const durationMs = (looped.length / timeline.sampleRate) * 1000
    const actualEndMs = actualStartMs + durationMs
    const entry: PlayingLoop = {
      id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs, band,
      source, gain, filters, baseGain,
    }
    this.holdLoops.set(id, entry)
    this.rebalanceVoices()
    this.notifyCounts()
    source.start(now)
    return { id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs, band }
  }

  stopHoldLoop(id?: number) {
    if (id === undefined) {
      for (const key of Array.from(this.holdLoops.keys())) this.stopHoldLoop(key)
      return
    }
    const loop = this.holdLoops.get(id)
    if (!loop) return
    this.holdLoops.delete(id)
    const now = this.context.currentTime
    loop.gain.gain.cancelScheduledValues(now)
    loop.gain.gain.setTargetAtTime(0, now, 0.014)
    loop.source.onended = () => {
      loop.source.disconnect()
      for (const f of loop.filters) f.disconnect()
      loop.gain.disconnect()
    }
    try { loop.source.stop(now + 0.055) } catch { /* already stopped */ }
    this.rebalanceVoices()
    this.notifyCounts()
  }

  /** Pin a seamless crossfaded live loop of `[startMs, endMs]`, optionally isolated to a 2D frequency band (unlimited count!). */
  addLoop(startMs: number, endMs: number, nowMs: number, band?: FrequencyBand): ActiveLoop | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 256) return
    const loMs = Math.min(startMs, endMs)
    const hiMs = Math.max(startMs, endMs)
    const minSamples = Math.round(0.08 * timeline.sampleRate)
    const maxSamples = Math.round(12.0 * timeline.sampleRate)

    let startIdx = this.sampleIndexAt(loMs, timeline)
    let endIdx = this.sampleIndexAt(hiMs, timeline)
    if (endIdx - startIdx < minSamples) {
      const half = Math.round(0.09 * timeline.sampleRate)
      startIdx = Math.max(0, startIdx - half)
      endIdx = Math.min(timeline.samples.length, startIdx + half * 2)
    }
    if (endIdx - startIdx > maxSamples) endIdx = startIdx + maxSamples
    if (endIdx - startIdx < minSamples) return

    const fadeSamples = Math.min(Math.round(loopFadeSec * timeline.sampleRate), Math.floor((endIdx - startIdx) / 4))
    const looped = extractCrossfadedLoop(timeline.samples, startIdx, endIdx, fadeSamples)
    const buffer = this.context.createBuffer(1, looped.length, timeline.sampleRate)
    buffer.getChannelData(0).set(looped)

    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = this.context.createGain()
    const { filters, makeup } = this.connectThroughBand(source, gain, band)
    const baseGain = Math.min(maxMakeupGain, computeSampleGain(looped) * makeup)
    const now = this.context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.connect(this.master)

    const id = this.nextLoopId++
    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const durationMs = (looped.length / timeline.sampleRate) * 1000
    const actualEndMs = actualStartMs + durationMs
    const entry: PlayingLoop = {
      id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs, band,
      source, gain, filters, baseGain,
    }
    this.loops.set(id, entry)
    this.rebalanceVoices()
    this.notifyCounts()
    source.start(now)
    return { id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs, band }
  }

  /** Resize an existing pinned loop cleanly (preserving its frequency band if any). */
  updateLoop(id: number, startMs: number, endMs: number, nowMs: number, band?: FrequencyBand): ActiveLoop | undefined {
    const existing = this.loops.get(id)
    if (!existing) return
    const keepBand = band ?? existing.band
    this.removeLoop(id)
    return this.addLoop(startMs, endMs, nowMs, keepBand)
  }

  removeLoop(id: number) {
    const loop = this.loops.get(id)
    if (!loop) return
    this.loops.delete(id)
    const now = this.context.currentTime
    loop.gain.gain.cancelScheduledValues(now)
    loop.gain.gain.setTargetAtTime(0, now, 0.015)
    loop.source.onended = () => {
      loop.source.disconnect()
      for (const f of loop.filters) f.disconnect()
      loop.gain.disconnect()
    }
    try { loop.source.stop(now + 0.06) } catch { /* already stopped */ }
    this.rebalanceVoices()
    this.notifyCounts()
  }

  clearLoops() {
    for (const id of Array.from(this.loops.keys())) this.removeLoop(id)
  }

  stopAll() {
    this.stopReplay()
    this.stopHoldLoop()
    this.clearLoops()
  }

  /** Live playback telemetry for 60 fps spectrogram playheads & 2D loop/region rendering. */
  activeState(nowMs: number) {
    const activeReplays: Array<{ id: number; timeMs: number; band?: FrequencyBand }> = []
    for (const replay of this.replays.values()) {
      const elapsed = nowMs - replay.meta.startedAtMs
      const pos = replay.meta.startMs + elapsed
      if (pos <= replay.meta.endMs) activeReplays.push({ id: replay.meta.id, timeMs: pos, band: replay.meta.band })
    }
    const mapLoop = (loop: PlayingLoop) => {
      const phase = loop.durationMs > 0 ? ((nowMs - loop.startedAtMs) % loop.durationMs + loop.durationMs) % loop.durationMs : 0
      return { id: loop.id, startMs: loop.startMs, endMs: loop.endMs, playheadMs: loop.startMs + phase, band: loop.band }
    }
    const holdLoops = Array.from(this.holdLoops.values(), mapLoop)
    const loops = Array.from(this.loops.values(), mapLoop)
    return { replayTimesMs: activeReplays.map(r => r.timeMs), activeReplays, holdLoops, loops }
  }
}
