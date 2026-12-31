import { midiToHz } from './pitchMath'

/**
 * UI-free Live Retro-Sampler engine.
 * Supports simultaneous playback, velvety scrubbing, crossfade-looping, AND
 * 2D Time × Frequency bandpass isolation (listen to specific overtones or pitch bands!).
 */

const maxReplays = 12
const maxMakeupGain = 6.3 // +16 dB for quiet acoustic captures
const targetRms = 0.18
const peakCeiling = 0.85
const loopFadeSec = 0.028
export const liveScrubRadiusMs = 24
export const liveScrubPumpMs = 12
export const maxPinnedLoopMs = 12000
// Web Audio expects the Q of highpass and lowpass filters in decibels.
const bandFilterQsDb = [0.5412, 1.3066].map(q => 20 * Math.log10(q))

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
  /** performance.now() timestamp immediately after the last sample in `samples`. */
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
  baseGain: number
  meta: ActiveReplay
}

interface ScrubStream {
  gain: GainNode
  nextAt: number
  grains: number
  stopped: boolean
  previous?: { samples: Float32Array; start: number }
}

interface PlayingLoop extends ActiveLoop {
  source: AudioBufferSourceNode
  gain: GainNode
  filters: BiquadFilterNode[]
  baseGain: number
}

/** Levels audible captures while limiting peaks and keeping the noise floor quiet. */
export function computeSampleGain(samples: Float32Array, start = 0, end = samples.length, makeup = 1): number {
  const from = Math.max(0, Math.min(samples.length, Math.floor(start)))
  const to = Math.max(from, Math.min(samples.length, Math.floor(end)))
  let peak = 0
  let energy = 0
  for (let i = from; i < to; i++) {
    const abs = Math.abs(samples[i])
    if (abs > peak) peak = abs
    energy += abs * abs
  }
  if (!peak) return 1
  const rms = Math.sqrt(energy / (to - from))
  const lift = Math.min(1, Math.max(0, (rms - 0.001) / 0.011))
  const desired = Math.min(maxMakeupGain, peakCeiling / peak, targetRms * makeup / rms)
  return Math.min(1, desired) + Math.max(0, desired - 1) * lift
}

/**
 * Blends the trailing seam into the head, reducing the overlap boost for similar waveforms.
 */
export function extractCrossfadedLoop(samples: Float32Array, start: number, end: number, crossfadeSamples: number): Float32Array {
  const from = Math.max(0, Math.min(samples.length, Math.floor(start)))
  const to = Math.max(from, Math.min(samples.length, Math.floor(end)))
  const rawLength = to - from
  if (!rawLength) return new Float32Array(0)
  const fade = Math.max(0, Math.min(Math.floor(crossfadeSamples), Math.floor(rawLength / 4)))
  const outLength = Math.max(1, rawLength - fade)
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) out[i] = samples[from + i]
  if (fade > 0) {
    let headEnergy = 0
    let tailEnergy = 0
    let dot = 0
    for (let i = 0; i < fade; i++) {
      const head = out[i]
      const tail = samples[from + outLength + i]
      headEnergy += head * head
      tailEnergy += tail * tail
      dot += head * tail
    }
    const power = headEnergy + tailEnergy
    const similarity = power > 0 ? Math.max(0, 2 * dot / power) : 0
    for (let i = 0; i < fade; i++) {
      const t = i / fade
      const headWeight = Math.sin(t * Math.PI * 0.5)
      const tailWeight = Math.cos(t * Math.PI * 0.5)
      const normalization = Math.sqrt(1 + 2 * similarity * headWeight * tailWeight)
      out[i] = (out[i] * headWeight + samples[from + outLength + i] * tailWeight) / normalization
    }
  }
  return out
}

/** Align nearby waveforms before overlap so sustained tones do not cancel between grains. */
function alignScrubGrain(previous: NonNullable<ScrubStream['previous']>, samples: Float32Array,
  start: number, length: number, rate: number) {
  const hop = Math.round(length / 2)
  const step = Math.max(1, Math.round(rate * 0.000125))
  const search = Math.round(rate * 0.004 / step) * step
  let bestStart = start
  let bestScore = 0.35
  for (let shift = -search; shift <= search; shift += step) {
    const candidate = start + shift
    if (candidate < 0 || candidate + length > samples.length) continue
    let dot = 0
    let oldEnergy = 0
    let newEnergy = 0
    for (let i = 0; i < hop; i += step * 2) {
      const old = previous.samples[previous.start + hop + i]
      const next = samples[candidate + i]
      dot += old * next
      oldEnergy += old * old
      newEnergy += next * next
    }
    if (!oldEnergy || !newEnergy) continue
    const score = dot / Math.sqrt(oldEnergy * newEnergy) - 0.08 * Math.abs(shift) / Math.max(1, search)
    if (score > bestScore) {
      bestScore = score
      bestStart = candidate
    }
  }
  return bestStart
}

export class LiveSampler {
  private readonly master: GainNode
  private timeline?: CapturedTimeline
  private readonly replays = new Map<number, PlayingReplay>()
  private readonly holdLoops = new Map<number, PlayingLoop>()
  private readonly loops = new Map<number, PlayingLoop>()
  private readonly scrubStreams = new Map<number, ScrubStream>()
  private nextLoopId = 1
  private volume = 0.85
  get outputRate() { return this.context.sampleRate }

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
    return Math.round(((clampedMs - startTimelineMs) / 1000) * timeline.sampleRate)
  }

  /** Fourth-order Butterworth highpass and lowpass stages for the selected frequency band. */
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
    for (const qDb of bandFilterQsDb) {
      const hp = this.context.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = lowHz
      hp.Q.value = qDb
      head.connect(hp)
      head = hp
      filters.push(hp)
    }
    for (const qDb of bandFilterQsDb) {
      const lp = this.context.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = highHz
      lp.Q.value = qDb
      head.connect(lp)
      head = lp
      filters.push(lp)
    }
    head.connect(target)
    const octaves = Math.max(0, (hi - lo) / 12)
    const makeup = 1 + 0.6 / (1 + 2 * octaves)
    return { filters, makeup }
  }

  private voiceScale() {
    const total = this.replays.size + this.holdLoops.size + this.loops.size + this.scrubStreams.size
    return 1 / Math.sqrt(Math.max(1, total))
  }

  private rebalanceVoices() {
    const scale = this.voiceScale()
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
    for (const stream of this.scrubStreams.values()) {
      stream.gain.gain.setTargetAtTime(scale, now, 0.02)
    }
  }

  /** Play back the captured rolling buffer from `startMs` forward; supports optional frequency band isolation. */
  playReplay(startMs: number, nowMs: number, id = 0, durationLimitSec?: number, band?: FrequencyBand): ActiveReplay | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 64) return
    const startIdx = this.sampleIndexAt(startMs, timeline)
    const endIdx = durationLimitSec === undefined ? timeline.samples.length
      : this.sampleIndexAt(startMs + durationLimitSec * 1000, timeline)
    const length = endIdx - startIdx
    if (length < 64) return
    this.stopReplay(id)
    if (this.replays.size >= maxReplays) {
      const oldest = this.replays.keys().next().value
      if (oldest !== undefined) this.stopReplay(oldest)
    }

    const buffer = this.context.createBuffer(1, length, timeline.sampleRate)
    buffer.getChannelData(0).set(timeline.samples.subarray(startIdx, endIdx))
    const source = this.context.createBufferSource()
    source.buffer = buffer
    const envelope = this.context.createGain()
    const gain = this.context.createGain()
    const { filters, makeup } = this.connectThroughBand(source, envelope, band)
    const baseGain = computeSampleGain(timeline.samples, startIdx, endIdx, makeup)
    envelope.connect(gain)
    gain.connect(this.master)

    const now = this.context.currentTime
    const durSec = length / timeline.sampleRate
    const fadeIn = Math.min(0.012, durSec * 0.2)
    const fadeOut = Math.min(0.025, durSec * 0.2)
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(1, now + fadeIn)
    envelope.gain.setValueAtTime(1, now + durSec - fadeOut)
    envelope.gain.linearRampToValueAtTime(0, now + durSec)

    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const actualEndMs = timeline.capturedAtMs - ((timeline.samples.length - endIdx) / timeline.sampleRate) * 1000
    const meta: ActiveReplay = { id, startMs: actualStartMs, endMs: actualEndMs, startedAtMs: nowMs, band }
    const entry: PlayingReplay = { source, gain, baseGain, meta }
    this.replays.set(id, entry)
    gain.gain.value = baseGain * this.voiceScale()
    this.rebalanceVoices()
    this.notifyCounts()
    source.onended = () => {
      source.disconnect()
      for (const f of filters) f.disconnect()
      envelope.disconnect()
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

  /** Queue one 50%-overlapped grain, using the audio clock to keep a steady cadence. */
  scrubAt(timeMs: number, direction: number, id = 0, band?: FrequencyBand) {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 128) return
    const now = this.context.currentTime
    let stream = this.scrubStreams.get(id)
    const at = Math.max(now, stream?.nextAt ?? now)
    if (at - now > (liveScrubPumpMs + 3) / 1000) return
    const startIdx = this.sampleIndexAt(timeMs - liveScrubRadiusMs, timeline)
    const endIdx = this.sampleIndexAt(timeMs + liveScrubRadiusMs, timeline)
    const hopSamples = Math.floor(liveScrubRadiusMs * timeline.sampleRate / 1000)
    const grainSamples = 2 * hopSamples
    if (endIdx - startIdx < 128) return
    if (!stream) {
      const gain = this.context.createGain()
      gain.gain.value = 0
      gain.connect(this.master)
      stream = { gain, nextAt: at, grains: 0, stopped: false }
      this.scrubStreams.set(id, stream)
      this.rebalanceVoices()
    }
    const previous = at - stream.nextAt < 0.004 ? stream.previous : undefined
    stream.nextAt = at + hopSamples / timeline.sampleRate
    const available = Math.min(grainSamples, endIdx - startIdx)
    const start = direction >= 0 && available === grainSamples && previous
      ? alignScrubGrain(previous, timeline.samples, startIdx, grainSamples, timeline.sampleRate) : startIdx
    stream.previous = direction >= 0 && available === grainSamples ? { samples: timeline.samples, start } : undefined
    const buffer = this.context.createBuffer(1, grainSamples, timeline.sampleRate)
    const source = this.context.createBufferSource()
    const { filters, makeup } = this.connectThroughBand(source, stream.gain, band)
    const gainLevel = computeSampleGain(timeline.samples, start, start + available, makeup * 1.15)
    const out = buffer.getChannelData(0)
    const reverse = direction < 0
    const edgeFade = Math.max(1, Math.min(available / 3, 0.004 * timeline.sampleRate))
    for (let i = 0; i < available; i++) {
      const window = 0.5 * (1 - Math.cos(2 * Math.PI * i / grainSamples))
      const edge = Math.min(1, (available - 1 - i) / edgeFade)
      const srcIdx = reverse ? start + available - 1 - i : start + i
      out[i] = timeline.samples[srcIdx] * window * edge * gainLevel
    }
    source.buffer = buffer
    const current = stream
    current.grains++
    source.onended = () => {
      source.disconnect()
      for (const f of filters) f.disconnect()
      if (--current.grains === 0 && current.stopped) current.gain.disconnect()
    }
    source.start(at)
    return true
  }

  stopScrub(id: number) {
    const stream = this.scrubStreams.get(id)
    if (!stream) return
    this.scrubStreams.delete(id)
    stream.stopped = true
    stream.gain.gain.setTargetAtTime(0, this.context.currentTime, 0.007)
    if (!stream.grains) stream.gain.disconnect()
    this.rebalanceVoices()
  }

  stopReplay(id?: number) {
    if (id === undefined) {
      for (const key of Array.from(this.replays.keys())) this.stopReplay(key)
      for (const key of this.scrubStreams.keys()) this.stopScrub(key)
      return
    }
    this.stopScrub(id)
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
  startHoldLoop(startMs: number, endMs: number, nowMs: number, id = 0, band?: FrequencyBand, anchorMs = startMs): ActiveLoop | undefined {
    const timeline = this.timeline
    if (!timeline || timeline.samples.length < 256) return
    const minSamples = Math.round(0.08 * timeline.sampleRate)
    const maxSamples = Math.round(6.0 * timeline.sampleRate)
    const startIdx = this.sampleIndexAt(Math.min(startMs, endMs), timeline)
    const endIdx = Math.min(startIdx + maxSamples, this.sampleIndexAt(Math.max(startMs, endMs), timeline))
    if (endIdx - startIdx < minSamples) return
    this.stopHoldLoop(id)

    const fadeSamples = Math.min(Math.round(loopFadeSec * timeline.sampleRate), Math.floor((endIdx - startIdx) / 4))
    const looped = extractCrossfadedLoop(timeline.samples, startIdx, endIdx, fadeSamples)
    const buffer = this.context.createBuffer(1, looped.length, timeline.sampleRate)
    buffer.getChannelData(0).set(looped)

    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = this.context.createGain()
    const { filters, makeup } = this.connectThroughBand(source, gain, band)
    const baseGain = computeSampleGain(looped, 0, looped.length, makeup)
    const now = this.context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.connect(this.master)

    const actualStartMs = timeline.capturedAtMs - ((timeline.samples.length - startIdx) / timeline.sampleRate) * 1000
    const durationMs = (looped.length / timeline.sampleRate) * 1000
    const actualEndMs = actualStartMs + durationMs
    const replay = this.replays.get(id)?.meta
    const cursor = replay ? Math.min(replay.endMs, replay.startMs + Math.max(0, nowMs - replay.startedAtMs)) : anchorMs
    const phaseMs = Math.max(0, cursor - actualStartMs) % durationMs
    const startedAtMs = nowMs - phaseMs
    const entry: PlayingLoop = {
      id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs, band,
      source, gain, filters, baseGain,
    }
    this.holdLoops.set(id, entry)
    this.rebalanceVoices()
    this.notifyCounts()
    source.start(now, phaseMs / 1000)
    return { id, startMs: actualStartMs, endMs: actualEndMs, durationMs, startedAtMs, band }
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
    const maxSamples = Math.round(maxPinnedLoopMs * timeline.sampleRate / 1000)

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
    const baseGain = computeSampleGain(looped, 0, looped.length, makeup)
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
    const replacement = this.addLoop(startMs, endMs, nowMs, keepBand)
    if (replacement) this.removeLoop(id)
    return replacement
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
