/**
 * UI-free Live Retro-Sampler engine.
 * Supports simultaneous multi-finger playback, velvety scrubbing, and crossfade-looping
 * from the rolling 30-second live mic PCM buffer.
 */

const maxLoops = 6
const maxReplays = 6
const maxMakeupGain = 6.3 // +16 dB for quiet acoustic captures
const targetPeak = 0.72
const loopFadeSec = 0.028
const scrubGrainSec = 0.095
const scrubMinIntervalMs = 36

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
}

export interface ActiveLoop {
  id: number
  startMs: number
  endMs: number
  durationMs: number
  startedAtMs: number
}

interface PlayingReplay {
  source: AudioBufferSourceNode
  gain: GainNode
  baseGain: number
  meta: ActiveReplay
}

interface PlayingLoop extends ActiveLoop {
  source: AudioBufferSourceNode
  gain: GainNode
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
  private readonly loops = new Map<number, PlayingLoop>()
  private readonly lastScrubByPointer = new Map<number, number>()
  private nextLoopId = 1
  private volume = 0.85

  constructor(private readonly context: AudioContext, destination: AudioNode = context.destination) {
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
    this.scrubFilter.frequency.value = 4200
    this.scrubFilter.Q.value = 0.65
    this.scrubFilter.connect(this.master)
    this.master.connect(limiter).connect(destination)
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

  private rebalanceVoices() {
    const total = this.replays.size + this.loops.size
    const scale = 1 / Math.sqrt(Math.max(1, total))
    const now = this.context.currentTime
    for (const replay of this.replays.values()) {
      replay.gain.gain.setTargetAtTime(replay.baseGain * scale, now, 0.02)
    }
    for (const loop of this.loops.values()) {
      loop.gain.gain.setTargetAtTime(loop.baseGain * scale, now, 0.025)
    }
  }

  /** Play back the captured rolling buffer from `startMs` forward; supports multi-finger voices by `id`. */
  playReplay(startMs: number, nowMs: number, id = 0, durationLimitSec?: number): ActiveReplay | undefined {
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
    const baseGain = computeSampleGain(timeline.samples, startIdx, endIdx)

    const source = this.context.createBufferSource()
    source.buffer = buffer
    const gain = this.context.createGain()
    const now = this.context.currentTime
    const durSec = length / timeline.sampleRate
    const scale = 1 / Math.sqrt(Math.max(1, this.replays.size + this.loops.size + 1))
    const fadeIn = Math.min(0.012, durSec * 0.2)
    const fadeOut = Math.min(0.025, durSec * 0.2)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(baseGain * scale, now + fadeIn)
    gain.gain.setValueAtTime(baseGain * scale, Math.max(now + fadeIn, now + durSec - fadeOut))
    gain.gain.linearRampToValueAtTime(0, now + durSec)

    source.connect(gain).connect(this.master)
    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const actualEndMs = timeline.capturedAtMs - ((timeline.samples.length - endIdx) / timeline.sampleRate) * 1000
    const meta: ActiveReplay = { id, startMs: actualStartMs, endMs: actualEndMs, startedAtMs: nowMs }
    const entry: PlayingReplay = { source, gain, baseGain, meta }
    this.replays.set(id, entry)
    this.rebalanceVoices()
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      if (this.replays.get(id) === entry) {
        this.replays.delete(id)
        this.rebalanceVoices()
      }
    }
    source.start(now)
    return meta
  }

  /** Play a velvety Hann-windowed scrub grain at `timeMs` (supports multi-finger scrubbing by `id`). */
  scrubAt(timeMs: number, direction: number, nowMs: number, id = 0) {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 128) return
    const lastAt = this.lastScrubByPointer.get(id) ?? 0
    if (nowMs - lastAt < scrubMinIntervalMs) return
    this.lastScrubByPointer.set(id, nowMs)

    const grainSamples = Math.min(timeline.samples.length, Math.max(128, Math.round(scrubGrainSec * timeline.sampleRate)))
    const centerIdx = this.sampleIndexAt(timeMs, timeline)
    const startIdx = Math.max(0, Math.min(timeline.samples.length - grainSamples, centerIdx - Math.floor(grainSamples / 2)))
    const gainLevel = computeSampleGain(timeline.samples, startIdx, startIdx + grainSamples) * 0.8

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
    source.connect(this.scrubFilter)
    source.onended = () => source.disconnect()
    source.start(this.context.currentTime)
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
  }

  /** Pin a seamless crossfaded live loop of `[startMs, endMs]` (down to an 80 ms single-note grain freeze!). */
  addLoop(startMs: number, endMs: number, nowMs: number): ActiveLoop | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 256 || this.loops.size >= maxLoops) return
    const loMs = Math.min(startMs, endMs)
    const hiMs = Math.max(startMs, endMs)
    const minSamples = Math.round(0.08 * timeline.sampleRate)
    const maxSamples = Math.round(12.0 * timeline.sampleRate)

    let startIdx = this.sampleIndexAt(loMs, timeline)
    let endIdx = this.sampleIndexAt(hiMs, timeline)
    if (endIdx - startIdx < minSamples) {
      // Single-point tap: micro-freeze ~180 ms centered on the tapped moment!
      const half = Math.round(0.09 * timeline.sampleRate)
      startIdx = Math.max(0, startIdx - half)
      endIdx = Math.min(timeline.samples.length, startIdx + half * 2)
    }
    if (endIdx - startIdx > maxSamples) endIdx = startIdx + maxSamples
    if (endIdx - startIdx < minSamples) return

    const fadeSamples = Math.min(Math.round(loopFadeSec * timeline.sampleRate), Math.floor((endIdx - startIdx) / 4))
    const looped = extractCrossfadedLoop(timeline.samples, startIdx, endIdx, fadeSamples)
    const baseGain = computeSampleGain(looped)
    const buffer = this.context.createBuffer(1, looped.length, timeline.sampleRate)
    buffer.getChannelData(0).set(looped)

    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = this.context.createGain()
    const now = this.context.currentTime
    gain.gain.setValueAtTime(0, now)
    source.connect(gain).connect(this.master)

    const id = this.nextLoopId++
    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const durationMs = (looped.length / timeline.sampleRate) * 1000
    const actualEndMs = actualStartMs + durationMs
    const entry: PlayingLoop = {
      id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs,
      source, gain, baseGain,
    }
    this.loops.set(id, entry)
    this.rebalanceVoices()
    source.start(now)
    return { id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs: nowMs }
  }

  /** Resize an existing pinned loop cleanly (e.g. when dragging its start/end edge). */
  updateLoop(id: number, startMs: number, endMs: number, nowMs: number): ActiveLoop | undefined {
    if (!this.loops.has(id)) return
    this.removeLoop(id)
    return this.addLoop(startMs, endMs, nowMs)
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
      loop.gain.disconnect()
    }
    try { loop.source.stop(now + 0.06) } catch { /* already stopped */ }
    this.rebalanceVoices()
  }

  clearLoops() {
    for (const id of Array.from(this.loops.keys())) this.removeLoop(id)
  }

  stopAll() {
    this.stopReplay()
    this.clearLoops()
  }

  /** Live playback telemetry for 60 fps spectrogram playheads & loop bracket rendering. */
  activeState(nowMs: number) {
    const replayTimesMs: number[] = []
    for (const replay of this.replays.values()) {
      const elapsed = nowMs - replay.meta.startedAtMs
      const pos = replay.meta.startMs + elapsed
      if (pos <= replay.meta.endMs) replayTimesMs.push(pos)
    }
    const loops = Array.from(this.loops.values()).map(loop => {
      const phase = loop.durationMs > 0 ? ((nowMs - loop.startedAtMs) % loop.durationMs + loop.durationMs) % loop.durationMs : 0
      return { id: loop.id, startMs: loop.startMs, endMs: loop.endMs, playheadMs: loop.startMs + phase }
    })
    return { replayTimesMs, loops }
  }
}
