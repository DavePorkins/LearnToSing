export interface BpmEstimate {
  bpm: number
  confidence: number
  locked: boolean
}

export const bpmHopSec = 0.02
const minBpm = 50
const maxBpm = 200
const spectrumFloorDb = -85
const spectrumFloor = 10 ** (spectrumFloorDb / 40)
const noTempo: BpmEstimate = { bpm: 0, confidence: 0, locked: false }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const naturalPulse = (bpm: number) => bpm >= 75 && bpm <= 160
const harmonic = (a: number, b: number) => {
  const ratio = Math.max(a, b) / Math.min(a, b)
  return Math.round(ratio) >= 2 && Math.abs(ratio - Math.round(ratio)) < 0.07
}

/** Estimate tempo from uniformly spaced, nonnegative onset strengths. */
export function estimateClipBpm(flux: Float32Array, hopSec: number): BpmEstimate {
  if (!(hopSec > 0 && hopSec <= 0.06) || flux.length * hopSec < 2.4) return noTempo
  const onset = new Float32Array(flux.length)
  let mean = 0
  let peak = 0
  for (let i = 0; i < onset.length; i++) {
    onset[i] = Number.isFinite(flux[i]) ? Math.max(0, flux[i]) : 0
    mean += onset[i]
    peak = Math.max(peak, onset[i])
  }
  mean /= onset.length
  if (peak <= mean * 1.12) return noTempo
  const peaks: number[] = []
  const threshold = Math.max(peak * 0.34, mean * 1.35)
  for (let i = 0; i < onset.length; i++) {
    if (onset[i] >= threshold && onset[i] > (onset[i - 1] ?? 0) && onset[i] >= (onset[i + 1] ?? 0)
      && i - (peaks.at(-1) ?? -Infinity) >= 0.105 / hopSec) peaks.push(i)
  }
  if (peaks.length < 3) return noTempo

  // Smooth in seconds so tempo estimates tolerate similar timing jitter at different hop sizes.
  const radius = Math.max(1, Math.round(0.065 / hopSec))
  const weight = (radius + 1) ** 2
  const envelope = onset.map((_, i) => {
    let sum = 0
    for (let offset = -radius; offset <= radius; offset++) {
      sum += (onset[i + offset] ?? 0) * (radius + 1 - Math.abs(offset))
    }
    return sum / weight - mean
  })
  const minLag = Math.floor(60 / (maxBpm * hopSec))
  const maxLag = Math.ceil(60 / (minBpm * hopSec))
  const correlations = new Float32Array(Math.min(envelope.length, 3 * maxLag + 4))
  for (let lag = minLag - 1; lag < correlations.length; lag++) {
    let cross = 0
    let early = 0
    let late = 0
    for (let i = lag; i < envelope.length; i++) {
      const a = envelope[i - lag]
      const b = envelope[i]
      cross += a * b
      early += a * a
      late += b * b
    }
    if (early > 0 && late > 0) correlations[lag] = cross / Math.sqrt(early * late)
  }
  const candidates: { bpm: number; score: number; rank: number }[] = []
  for (let lag = minLag; lag <= maxLag; lag++) {
    const value = correlations[lag]
    const before = correlations[lag - 1]
    const after = correlations[lag + 1]
    if (value < 0.23 || value < before || value < after) continue
    const curvature = 2 * value - before - after
    const period = lag + (curvature > 0 ? (after - before) / (2 * curvature) : 0)
    if (period < 60 / (maxBpm * hopSec) - 0.5 || period > 60 / (minBpm * hopSec) + 0.5) continue
    const bpm = clamp(60 / (period * hopSec), minBpm, maxBpm)
    const repeat = (multiple: number) => {
      const index = Math.round(period * multiple)
      return index <= envelope.length - lag
        ? Math.max(0, correlations[index - 1] ?? 0, correlations[index] ?? 0, correlations[index + 1] ?? 0)
        : value
    }
    const score = 0.78 * value + 0.15 * repeat(2) + 0.07 * repeat(3)
    // Consecutive strong onsets help distinguish the beat from a multiple that
    // looks cleaner in autocorrelation because its timing jitter happens to cancel.
    const tolerance = Math.max(0.075 / hopSec, period * 0.10)
    let support = 0
    for (let i = 1; i < peaks.length; i++) {
      if (Math.abs(peaks[i] - peaks[i - 1] - period) <= tolerance) support++
    }
    candidates.push({ bpm, score, rank: score + 0.28 * support / (peaks.length - 1) + 0.025 * Math.log2(bpm / minBpm) })
  }
  // A repeated beat also correlates at two and three beats out. Break near ties
  // in favor of the shorter beat before checking the natural half/double pulse.
  candidates.sort((a, b) => b.rank - a.rank)
  const strongest = candidates[0]
  if (!strongest) return noTempo
  let best = strongest
  if (!naturalPulse(strongest.bpm)) {
    best = candidates.find(candidate => naturalPulse(candidate.bpm) && strongest.score - candidate.score <= 0.055
      && Math.abs(Math.max(strongest.bpm, candidate.bpm) / Math.min(strongest.bpm, candidate.bpm) - 2) < 0.07)
      ?? strongest
  }
  const rival = candidates.find(candidate => candidate !== best && !harmonic(candidate.bpm, best.bpm))
  const separation = rival ? clamp((best.score - rival.score) / 0.2, 0, 1) : 1
  const confidence = clamp(best.score * (0.72 + 0.28 * separation), 0, 1)
  return { bpm: best.bpm, confidence, locked: confidence >= 0.42 }
}

/** Live adapter with a 7.6 s onset ring. FFT dB buffers are read synchronously. */
export class LiveBpmDetector {
  private readonly flux = new Float32Array(380)
  private readonly ordered = new Float32Array(this.flux.length)
  private previousBins?: Float32Array
  private sampleRate = 0
  private slot?: number
  private cursor = 0
  private count = 0
  private untilEstimate = 0
  private estimate = noTempo
  private candidate?: number
  private misses = 0

  reset() {
    this.slot = undefined
    this.cursor = 0
    this.count = 0
    this.untilEstimate = 0
    this.estimate = noTempo
    this.candidate = undefined
    this.misses = 0
  }

  /** Returns a new estimate about twice per second once there is enough history. */
  pushSpectrum(binsDb: Float32Array, timeMs: number, sampleRate: number): BpmEstimate | undefined {
    const slot = Math.floor(timeMs / (1000 * bpmHopSec))
    if (slot === this.slot) return
    const timingGap = this.slot !== undefined && (slot < this.slot || slot - this.slot > 10)
    const interrupted = this.estimate.locked && (timingGap || sampleRate !== this.sampleRate)
    if (timingGap || sampleRate !== this.sampleRate) this.reset()
    this.sampleRate = sampleRate
    if (this.previousBins?.length !== binsDb.length) {
      this.reset()
      this.previousBins = new Float32Array(binsDb.length)
    }
    const previous = this.previousBins
    const stepHz = sampleRate / (2 * binsDb.length)
    const first = Math.max(1, Math.ceil(45 / stepHz))
    const last = Math.min(binsDb.length, Math.ceil(8000 / stepHz))
    let flux = 0
    let magnitude = 0
    for (let i = first; i < last; i++) {
      // dB differences overemphasize noise-floor changes. Compressed magnitude
      // keeps quiet onsets audible to the detector without giving them equal weight.
      const level = binsDb[i] > spectrumFloorDb ? 10 ** (Math.min(0, binsDb[i]) / 40) - spectrumFloor : 0
      flux += Math.max(0, level - previous[i])
      magnitude += level
      previous[i] = level
    }
    if (this.slot !== undefined) {
      const gap = slot - this.slot
      for (let missed = 1; missed < gap; missed++) this.pushFlux(0)
      this.pushFlux(Math.max(0, flux - Math.max(0.012, magnitude * 0.015)))
    }
    this.slot = slot
    if (this.count < 150 || this.untilEstimate > 0) return interrupted ? noTempo : undefined
    this.untilEstimate = 25

    let peak = 0
    let recentPeak = 0
    const start = (this.cursor + this.flux.length - this.count) % this.flux.length
    for (let i = 0; i < this.count; i++) {
      const value = this.flux[(start + i) % this.flux.length]
      this.ordered[i] = value
      peak = Math.max(peak, value)
      if (i >= this.count - 100) recentPeak = Math.max(recentPeak, value)
    }
    const next = recentPeak >= peak * 0.14
      ? estimateClipBpm(this.ordered.subarray(0, this.count), bpmHopSec) : noTempo
    if (!next.locked) {
      this.candidate = undefined
      if (++this.misses >= 2) this.estimate = next
    } else {
      this.misses = 0
      const close = this.estimate.locked && Math.abs(this.estimate.bpm - next.bpm) < 5
      if (close) {
        this.estimate = { ...next, bpm: this.estimate.bpm + 0.35 * (next.bpm - this.estimate.bpm) }
      } else if (this.candidate !== undefined && Math.abs(this.candidate - next.bpm) < 4) {
        this.estimate = next
      }
      this.candidate = next.bpm
    }
    return this.estimate
  }

  private pushFlux(value: number) {
    this.flux[this.cursor] = value
    this.cursor = (this.cursor + 1) % this.flux.length
    this.count = Math.min(this.flux.length, this.count + 1)
    this.untilEstimate--
  }
}
