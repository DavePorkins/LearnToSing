import { midiToHz } from './pitchMath'

export interface MusicMelodyFrame {
  /** Timestamp in milliseconds (matches performance.now() clock). */
  time: number
  /** Tracked lead melody frequency in Hz, or 0 when unvoiced/noise. */
  frequency: number
  /** Continuous MIDI note number, or 0 when unvoiced. */
  midi: number
  /** Smoothed display MIDI for the laser trace. */
  visualMidi: number
  /** Detection confidence in [0, 1]. */
  confidence: number
  /** Estimated tonal stability in [0, 1]. */
  stability: number
  /** Spectral brightness in [0, 1] for laser trace coloring. */
  brightness: number
  /** Normalized visual energy in [0, 1] for laser head glow. */
  rms: number
  /** Peak vocal-band level in dBFS. */
  peakDb: number
}

const minMidi = 45 // A2 (110 Hz) — above kick/bass guitar fundamentals
const maxMidi = 84 // C6 (1046.5 Hz)
const stepsPerSemitone = 4 // 25 cents resolution before parabolic interpolation
const candidateCount = (maxMidi - minMidi) * stepsPerSemitone + 1
const maxHarmonics = 7
const maxAnalysisHz = 4400
const floorRadiusBins = 9
const harmonicWeights = [1.0, 0.85, 0.72, 0.60, 0.50, 0.42, 0.35] as const

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Polyphonic lead-melody tracker for live room music (e.g. Spotify over speakers).
 * Pure DSP operating on AnalyserNode dB FFT bins with pre-allocated scratch buffers.
 *
 * Uses local spectral-floor subtraction (whitening) to suppress broadband drums/noise,
 * vocal-band harmonic summation salience with octave-error guards, and mild pitch
 * continuity tracking.
 */
export class MusicMelodyTracker {
  private readonly candidateMidis = new Float64Array(candidateCount)
  private readonly candidateFreqs = new Float64Array(candidateCount)
  private readonly rawSalience = new Float32Array(candidateCount)
  private readonly biasedSalience = new Float32Array(candidateCount)
  private readonly centroidRatios = new Float32Array(candidateCount)

  private sanitized = new Float32Array(0)
  private prefix = new Float64Array(0)
  private roughFloor = new Float32Array(0)
  private prominence = new Float32Array(0)

  private activeMidi = 0
  private visualMidi = 0
  private lastVoicedMs = -Infinity
  private pendingMidi = 0
  private pendingMs = -Infinity
  private jumpCandidateMidi = 0
  private jumpCandidateCount = 0
  private stableCount = 0

  constructor() {
    for (let i = 0; i < candidateCount; i++) {
      const midi = minMidi + i / stepsPerSemitone
      this.candidateMidis[i] = midi
      this.candidateFreqs[i] = midiToHz(midi)
    }
  }

  reset() {
    this.activeMidi = 0
    this.visualMidi = 0
    this.lastVoicedMs = -Infinity
    this.pendingMidi = 0
    this.pendingMs = -Infinity
    this.jumpCandidateMidi = 0
    this.jumpCandidateCount = 0
    this.stableCount = 0
  }

  analyze(binsDb: Float32Array, sampleRate: number, fftSize: number, timeMs: number): MusicMelodyFrame {
    const empty = (peakDb = -120): MusicMelodyFrame => ({
      time: timeMs,
      frequency: 0,
      midi: 0,
      visualMidi: 0,
      confidence: 0,
      stability: 0,
      brightness: 0.5,
      rms: 0,
      peakDb,
    })

    if (!binsDb.length || !Number.isFinite(sampleRate) || sampleRate <= 0 || fftSize <= 0) {
      return empty()
    }

    const binScale = fftSize / sampleRate
    const limit = Math.min(binsDb.length, Math.ceil((maxAnalysisHz + 250) * binScale) + floorRadiusBins + 2)
    if (limit < 16) return empty()
    this.ensureCapacity(limit)

    const vocalLowBin = Math.max(1, Math.floor(110 * binScale))
    const vocalHighBin = Math.min(limit - 1, Math.ceil(3500 * binScale))
    let vocalPeakDb = -120
    for (let k = 0; k < limit; k++) {
      const raw = binsDb[k]
      const value = Number.isFinite(raw) ? clamp(raw, -120, 0) : -120
      this.sanitized[k] = value
      if (k >= vocalLowBin && k <= vocalHighBin && value > vocalPeakDb) vocalPeakDb = value
    }

    // Silence gate — allows quiet room-speaker playback down to ~ -88 dBFS peak bin.
    if (vocalPeakDb < -88) {
      this.pendingMidi = 0
      this.stableCount = 0
      return empty(vocalPeakDb)
    }

    // Pass 1: Coarse local background average over [k - R, k + R].
    this.prefix[0] = 0
    for (let k = 0; k < limit; k++) this.prefix[k + 1] = this.prefix[k] + this.sanitized[k]
    for (let k = 0; k < limit; k++) {
      const lo = Math.max(0, k - floorRadiusBins)
      const hi = Math.min(limit - 1, k + floorRadiusBins)
      this.roughFloor[k] = (this.prefix[hi + 1] - this.prefix[lo]) / (hi - lo + 1)
    }

    // Pass 2: Trimmed background floor so strong tonal harmonics do not raise the noise floor.
    this.prefix[0] = 0
    for (let k = 0; k < limit; k++) {
      const clipped = Math.min(this.sanitized[k], this.roughFloor[k] + 4.5)
      this.prefix[k + 1] = this.prefix[k] + clipped
    }
    for (let k = 0; k < limit; k++) {
      const lo = Math.max(0, k - floorRadiusBins)
      const hi = Math.min(limit - 1, k + floorRadiusBins)
      const localFloor = (this.prefix[hi + 1] - this.prefix[lo]) / (hi - lo + 1)
      const aboveFloor = this.sanitized[k] - localFloor - 2.2
      if (aboveFloor > 0) {
        // Gentle audibility gate rejects deep quantization ripples below -92 dB while preserving quiet music.
        const audibility = clamp((this.sanitized[k] + 92) / 14, 0, 1)
        this.prominence[k] = aboveFloor * audibility
      } else {
        this.prominence[k] = 0
      }
    }

    // Vocal-band harmonic summation salience across candidate MIDI grid.
    let salienceSum = 0
    for (let i = 0; i < candidateCount; i++) {
      const f0 = this.candidateFreqs[i]
      const midi = this.candidateMidis[i]
      let sum = 0
      let oddSum = 0
      let evenSum = 0
      let h1Prom = 0
      let activeHarmonics = 0
      let centroidNum = 0
      let centroidDen = 0

      for (let h = 1; h <= maxHarmonics; h++) {
        const fh = f0 * h
        if (fh > maxAnalysisHz) break
        const bin = fh * binScale
        const lo = Math.floor(bin)
        if (lo + 1 >= limit) break
        const frac = bin - lo
        const p = this.prominence[lo] + (this.prominence[lo + 1] - this.prominence[lo]) * frac
        if (h === 1) h1Prom = p
        if (p <= 0) continue

        // Keep the singing fundamental band (110–600 Hz) strong so phone/room speakers
        // with weaker bass don't get outscored by 2nd/3rd overtones above 650 Hz.
        const band = fh < 130 ? 0.85 : fh <= 1800 ? 1.15 : fh <= 3200 ? 1.0 : 0.70
        const contrib = p * harmonicWeights[h - 1] * band
        sum += contrib
        if (h % 2 === 1) oddSum += contrib
        else evenSum += contrib
        if (p >= 2.2) activeHarmonics++
        centroidNum += h * contrib
        centroidDen += contrib
      }

      // Octave-down (sub-harmonic) guard: a note one octave below the true pitch only collects even harmonics.
      // Allow real speakers with weaker h1 as long as odd harmonics (h1/h3/h5) are clearly present.
      if (evenSum > 0 && oddSum < evenSum * 0.25) {
        sum *= 0.22
      } else if (h1Prom < 0.8 && oddSum < evenSum * 0.45) {
        sum *= 0.45
      }

      // Guard against isolated single-bin tonal artifacts unless very clear.
      if (activeHarmonics < 2 && h1Prom < 15) {
        sum *= 0.55
      }

      // Keep the singing fundamental band (110–1800 Hz) balanced and gently taper
      // upper overtone territory (> F#5 / MIDI 78) where cymbals and 2nd/3rd harmonics dominate.
      const registerPrior = midi <= 74 ? 1.04 : midi <= 78 ? 0.96 : 0.76
      const value = sum * registerPrior
      this.rawSalience[i] = value
      this.centroidRatios[i] = centroidDen > 0 ? centroidNum / centroidDen : 2.0
      salienceSum += value
    }

    const meanSalience = salienceSum / candidateCount
    const hasRecentVoice = this.activeMidi > 0 && timeMs - this.lastVoicedMs <= 280 && timeMs >= this.lastVoicedMs

    let bestIdx = 0
    let bestBiased = -1
    for (let i = 0; i < candidateCount; i++) {
      let score = this.rawSalience[i]
      if (hasRecentVoice) {
        const diff = this.candidateMidis[i] - this.activeMidi
        // Smooth continuity preference within ±3 semitones so melody lines resist overtone jumps.
        score *= 1 + 0.30 * Math.exp(-(diff * diff) / (2 * 2.6 * 2.6))
      }
      this.biasedSalience[i] = score
      if (score > bestBiased) {
        bestBiased = score
        bestIdx = i
      }
    }

    // Sub-octave fundamental recovery: if the winner sits in upper harmonic territory (>= F4 / MIDI 65)
    // and one octave lower is nearly tied (>= 82% of raw salience), prefer the lower fundamental.
    const octaveStep = 12 * stepsPerSemitone
    if (bestIdx >= octaveStep && this.candidateMidis[bestIdx] >= 65) {
      const subIdx = bestIdx - octaveStep
      if (this.rawSalience[subIdx] >= this.rawSalience[bestIdx] * 0.82) {
        bestIdx = subIdx
      }
    }

    const bestRaw = this.rawSalience[bestIdx]
    const salienceRatio = bestRaw / (meanSalience + 1.0)
    if (bestRaw < 6.5 || salienceRatio < 1.55) {
      this.pendingMidi = 0
      this.jumpCandidateCount = 0
      this.stableCount = 0
      return empty(vocalPeakDb)
    }

    // Parabolic refinement on un-biased raw salience so continuity bonus never pulls pitch off-center.
    let deltaSteps = 0
    if (bestIdx > 0 && bestIdx < candidateCount - 1) {
      const left = this.rawSalience[bestIdx - 1]
      const center = this.rawSalience[bestIdx]
      const right = this.rawSalience[bestIdx + 1]
      if (center >= left && center >= right) {
        const denom = left - 2 * center + right
        if (denom < -1e-6) deltaSteps = clamp(0.5 * (left - right) / denom, -0.5, 0.5)
      }
    }

    let refinedMidi = this.candidateMidis[bestIdx] + deltaSteps / stepsPerSemitone
    const isContinuing = this.activeMidi > 0 && timeMs - this.lastVoicedMs <= 200 && timeMs >= this.lastVoicedMs

    if (!isContinuing) {
      // Require 2 consecutive agreeing frames (~20–140 ms apart) to confirm a melody onset and ignore drum clicks.
      const matchesPending = this.pendingMidi > 0
        && Math.abs(refinedMidi - this.pendingMidi) <= 3.0
        && timeMs - this.pendingMs >= 0
        && timeMs - this.pendingMs <= 140
      if (!matchesPending) {
        this.pendingMidi = refinedMidi
        this.pendingMs = timeMs
        this.jumpCandidateCount = 0
        this.stableCount = 0
        return empty(vocalPeakDb)
      }
      this.visualMidi = refinedMidi
      this.jumpCandidateCount = 0
      this.stableCount = 1
    } else {
      const jump = Math.abs(refinedMidi - this.activeMidi)
      if (jump > 5.0) {
        // Require 3 consecutive frames (~60 ms) before accepting a large jump (> 5 semitones)
        // so fleeting overtone/instrument spikes never yank the laser sky-high.
        if (this.jumpCandidateCount > 0 && Math.abs(refinedMidi - this.jumpCandidateMidi) <= 2.5) {
          this.jumpCandidateCount++
          this.jumpCandidateMidi = refinedMidi
        } else {
          this.jumpCandidateMidi = refinedMidi
          this.jumpCandidateCount = 1
        }
        if (this.jumpCandidateCount < 3) {
          refinedMidi = this.activeMidi
        } else {
          this.jumpCandidateCount = 0
          this.visualMidi = refinedMidi
          this.stableCount = 1
        }
      } else {
        this.jumpCandidateCount = 0
        const step = refinedMidi - this.visualMidi
        if (Math.abs(step) < 0.7) {
          this.visualMidi += step * 0.55
          this.stableCount = Math.min(20, this.stableCount + 1)
        } else if (Math.abs(step) < 2.5) {
          this.visualMidi += step * 0.78
          this.stableCount = Math.max(1, this.stableCount - 1)
        } else {
          this.visualMidi = refinedMidi
          this.stableCount = 1
        }
      }
    }

    this.activeMidi = refinedMidi
    this.lastVoicedMs = timeMs
    this.pendingMidi = 0

    const frequency = midiToHz(refinedMidi)
    const confidence = clamp((salienceRatio - 1.35) / 3.5, 0.2, 1)
    const stability = clamp(this.stableCount / 10, 0.15, 0.95)
    const brightness = clamp((this.centroidRatios[bestIdx] - 1.2) / 3.0, 0, 1)
    // Visual energy calibrated so room-speaker playback (-65 to -20 dBFS peak bin) glows cleanly.
    const rms = clamp(Math.pow(10, (vocalPeakDb + 20) / 24), 0.08, 1)

    return {
      time: timeMs,
      frequency,
      midi: refinedMidi,
      visualMidi: this.visualMidi,
      confidence,
      stability,
      brightness,
      rms,
      peakDb: vocalPeakDb,
    }
  }

  private ensureCapacity(size: number) {
    if (this.sanitized.length >= size) return
    this.sanitized = new Float32Array(size)
    this.prefix = new Float64Array(size + 1)
    this.roughFloor = new Float32Array(size)
    this.prominence = new Float32Array(size)
  }
}
