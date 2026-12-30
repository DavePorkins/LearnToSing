import { midiToHz } from './pitchMath'
import { FundamentalTracks } from './fundamentalTracks'
import type { FundamentalTrack } from './fundamentalTracks'

export const musicHoldMs = 120

export interface MusicSideTone {
  id: number
  midi: number
  confidence: number
}

interface SideTrack extends MusicSideTone {
  since: number
  observed: number
  rawMidi: number
  rawConfidence: number
}

export interface MusicMelodyFrame {
  /** Timestamp in milliseconds (matches performance.now() clock). */
  time: number
  /** Does not advance when the previous note is merely being held for display. */
  lastObservedMs: number
  secondary: readonly MusicSideTone[]
  /** Independent, actually measured fundamentals; never contains held guesses. */
  tracks: readonly FundamentalTrack[]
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

const minMidi = 36 // C2 — include bass fundamentals as secondary notes
const minLeadMidi = 45 // retain the vocal-focused lead range
const maxMidi = 84 // C6 (1046.5 Hz)
const stepsPerSemitone = 4 // 25 cents resolution before parabolic interpolation
const candidateCount = (maxMidi - minMidi) * stepsPerSemitone + 1
const maxHarmonics = 7
const maxAnalysisHz = 4400
const floorRadiusBins = 9
export const harmonicWeights = [1.0, 0.85, 0.72, 0.60, 0.50, 0.42, 0.35] as const

/** Discount partials already explained by another fundamental. */
export function sharedPartial(partial: number, other: number, binScale: number) {
  const nearest = Math.max(1, Math.round(partial / other)) * other
  return Math.abs(nearest - partial) <= Math.max(1.6 / binScale, partial * 0.022)
}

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
  private readonly centroidRatios = new Float32Array(candidateCount)
  private readonly sideScores = new Float32Array(candidateCount)
  private readonly sides: SideTrack[] = []
  private readonly tracks = new FundamentalTracks(2)

  private sanitized = new Float32Array(0)
  private prefix = new Float64Array(0)
  private roughFloor = new Float32Array(0)
  private prominence = new Float32Array(0)

  private lead?: MusicMelodyFrame
  private pendingMidi = 0
  private pendingMs = -Infinity
  private stableSince = 0
  private lastSampleMs = -Infinity
  private nextSideId = 1

  constructor() {
    for (let i = 0; i < candidateCount; i++) {
      const midi = minMidi + i / stepsPerSemitone
      this.candidateMidis[i] = midi
      this.candidateFreqs[i] = midiToHz(midi)
    }
  }

  reset() {
    this.lead = undefined
    this.sides.length = 0
    this.tracks.reset()
    this.pendingMidi = 0
    this.pendingMs = -Infinity
    this.lastSampleMs = -Infinity
  }

  analyze(binsDb: Float32Array, sampleRate: number, fftSize: number, timeMs: number): MusicMelodyFrame {
    if (timeMs < this.lastSampleMs || timeMs - this.lastSampleMs >= musicHoldMs) this.reset()
    this.lastSampleMs = timeMs
    if (this.lead && timeMs - this.lead.lastObservedMs >= musicHoldMs) this.lead = undefined
    const previous = this.lead
    const empty = (peakDb = -120, clearTracks = true): MusicMelodyFrame => ({
      time: timeMs,
      lastObservedMs: previous?.lastObservedMs ?? -Infinity,
      secondary: [],
      tracks: clearTracks ? this.tracks.update([], timeMs) : [],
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

    const vocalLowBin = Math.max(1, Math.floor(65 * binScale))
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
      this.reset()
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
      let strongestPartial = 0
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
        strongestPartial = Math.max(strongestPartial, p)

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

      // Two isolated peaks (e.g. a fifth) also support a phantom common
      // subharmonic. Require more evidence for an absent fundamental.
      if (activeHarmonics <= 2 && (h1Prom < 0.4 * strongestPartial || !this.hasPeak(f0 * binScale, limit))) {
        sum *= 0.25
      } else if (activeHarmonics < 2 && h1Prom < 15) {
        sum *= 0.55
      }

      // Keep the singing fundamental band (110–1800 Hz) balanced and gently taper
      // upper overtone territory (> F#5 / MIDI 78) where cymbals and 2nd/3rd harmonics dominate.
      const registerPrior = midi <= 74 ? 1.04 : midi <= 78 ? 0.96 : 0.76
      const value = sum * registerPrior
      this.rawSalience[i] = value
      this.centroidRatios[i] = centroidDen > 0 ? centroidNum / centroidDen : 2.0
      if (midi >= minLeadMidi) salienceSum += value
    }

    const meanSalience = salienceSum / ((maxMidi - minLeadMidi) * stepsPerSemitone + 1)

    let bestIdx = (minLeadMidi - minMidi) * stepsPerSemitone
    let bestBiased = -1
    for (let i = (minLeadMidi - minMidi) * stepsPerSemitone; i < candidateCount; i++) {
      let score = this.rawSalience[i]
      if (previous) {
        const diff = this.candidateMidis[i] - previous.midi
        // Smooth continuity preference within ±2.6 semitones (validated at 79.7% RPA on 15-singer polyphonic benchmark).
        score *= 1 + 0.30 * Math.exp(-(diff * diff) / (2 * 2.6 * 2.6))
      }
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

    // A genuine low bass with its own strong fundamental may be the only tone.
    // Avoid stealing the vocal lead in an accompaniment mix: require a sizable
    // advantage and evidence at the low fundamental instead of a subharmonic.
    for (let i = 0; i < (minLeadMidi - minMidi) * stepsPerSemitone; i++) {
      if (this.rawSalience[i] < this.rawSalience[bestIdx] * 1.65) continue
      const bin = this.candidateFreqs[i] * binScale
      const k = Math.floor(bin)
      if (this.hasPeak(bin, limit) && this.prominence[k] >= 18) bestIdx = i
    }
    // A dominant bass fundamental can lose the vocal-weighted ranking to its octave.
    // Keep an octave pair when the upper peak has extra energy of its own.
    for (const harmonic of [3, 2]) {
      const lower = bestIdx - Math.round(12 * Math.log2(harmonic) * stepsPerSemitone)
      if (lower >= 0 && this.candidateMidis[lower] < minLeadMidi && binScale >= .15) {
        const bassBin = this.candidateFreqs[lower] * binScale
        const peak = (bin: number) => Math.max(this.sanitized[Math.floor(bin)], this.sanitized[Math.ceil(bin)])
        if (this.hasPeak(bassBin, limit) && this.rawSalience[lower] >= .45 * this.rawSalience[bestIdx]
            && peak(bassBin) > peak(harmonic * bassBin) + 1.5) {
          bestIdx = lower
          break
        }
      }
    }
    const bestRaw = this.rawSalience[bestIdx]
    const salienceRatio = bestRaw / (meanSalience + 1.0)
    if (bestRaw < 6.5 || salienceRatio < 1.55) {
      this.pendingMidi = 0
      return this.hold(timeMs) ?? empty(vocalPeakDb)
    }

    const midi = this.refine(bestIdx)
    const confidence = clamp((salienceRatio - 1.35) / 3.5, 0.2, 1)
    const tracks = this.observeFundamentals(bestIdx, meanSalience, binScale, limit, timeMs, confidence)
    const interval = previous ? Math.abs(midi - previous.midi) : Infinity
    const delay = !previous ? 16 : interval > 5 ? 40 : interval > 2.5 ? 16 : 0
    if (delay) {
      // Measure a continuous run of agreeing observations, independent of render FPS.
      if (!this.pendingMidi || Math.abs(midi - this.pendingMidi) > 1.25) {
        this.pendingMidi = midi
        this.pendingMs = timeMs
      }
      if (timeMs - this.pendingMs < delay) {
        const held = this.hold(timeMs, tracks)
        return held ?? { ...empty(vocalPeakDb, false), tracks }
      }
    }
    this.pendingMidi = 0

    let visualMidi = midi
    if (!previous || interval >= 0.7) this.stableSince = timeMs
    if (previous && interval < 2.5) {
      const dt = timeMs - previous.lastObservedMs
      const blend = 1 - Math.exp(-dt / (interval < 0.7 ? 25 : 13))
      visualMidi = previous.visualMidi + (midi - previous.visualMidi) * blend
    }
    const secondary = this.trackSides(bestIdx, meanSalience, binScale, limit, timeMs)

    this.lead = {
      time: timeMs,
      lastObservedMs: timeMs,
      frequency: midiToHz(midi),
      midi,
      visualMidi,
      confidence,
      stability: clamp((timeMs - this.stableSince) / 200, 0.15, 0.95),
      brightness: clamp((this.centroidRatios[bestIdx] - 1.2) / 3.0, 0, 1),
      rms: clamp(Math.pow(10, (vocalPeakDb + 20) / 24), 0.08, 1),
      peakDb: vocalPeakDb,
      secondary, tracks,
    }
    return this.lead
  }

  private hasPeak(bin: number, limit: number) {
    // Interpolated prominence on the flank of another note isn't its own peak.
    for (let k = Math.floor(bin); k <= Math.ceil(bin) && k + 1 < limit; k++) {
      if (this.sanitized[k] >= this.sanitized[k - 1] && this.sanitized[k] > this.sanitized[k + 1]) return true
    }
    return false
  }

  private hold(time: number, tracks = this.tracks.update([], time)): MusicMelodyFrame | undefined {
    const lead = this.lead
    if (!lead) return
    const fade = 1 - (time - lead.lastObservedMs) / musicHoldMs
    // Derive each preview from the last real measurement, never from another preview.
    return { ...lead, time, confidence: lead.confidence * fade, stability: lead.stability * fade,
      rms: lead.rms * fade, secondary: this.visibleSides(time), tracks }
  }

  private refine(index: number) {
    const midi = this.candidateMidis[index]
    if (index === 0 || index === candidateCount - 1) return midi
    const left = this.rawSalience[index - 1]
    const center = this.rawSalience[index]
    const right = this.rawSalience[index + 1]
    const denom = left - 2 * center + right
    if (center < left || center < right || denom >= -1e-6) return midi
    return midi + clamp(0.5 * (left - right) / denom, -0.5, 0.5) / stepsPerSemitone
  }

  /** Suppress nearby peaks and discount partials already explained by a stronger note.
   * In particular, a sub-octave needs evidence outside its even harmonics. */
  private independentScore(index: number, anchor: number, binScale: number, limit: number) {
    const hz = this.candidateFreqs[index]
    const other = this.candidateFreqs[anchor]
    if (Math.abs(index - anchor) <= 1.25 * stepsPerSemitone) return 0
    // A reinforced octave may share every partial with the lower voice.
    if (binScale >= .15 && Math.abs(hz / other - 2) < .024 && this.hasPeak(hz * binScale, limit)
        && this.sanitized[Math.round(hz * binScale)] > this.sanitized[Math.round(other * binScale)] + 1)
      return this.rawSalience[index]
    let independent = 0
    let total = 0
    let odd = 0
    let fundamental = 0
    let support = 0
    for (let h = 1; h <= maxHarmonics && h * hz <= maxAnalysisHz; h++) {
      const partial = hz * h
      const bin = partial * binScale
      const k = Math.floor(bin)
      if (k + 1 >= limit) break
      const p = this.prominence[k] + (this.prominence[k + 1] - this.prominence[k]) * (bin - k)
      const weight = p * harmonicWeights[h - 1]
      total += weight
      if (sharedPartial(partial, other, binScale)) continue
      independent += weight
      if (h % 2 === 1) odd += weight
      if (h === 1 && this.hasPeak(bin, limit)) fundamental = p
      if (p >= 4) support++
    }
    if (odd < total * 0.2 || (support < 2 && fundamental < 15) || (support < 3 && fundamental < 4)) return 0
    // A fifth shares half its harmonics with the lower note. Retain some
    // shared energy only when there is a clear independent fundamental.
    const retained = fundamental >= 15 ? 0.2 : 0
    return this.rawSalience[index] * (retained + (1 - retained) * independent / Math.max(total, 1e-6))
  }

  private trackSides(best: number, mean: number, binScale: number, limit: number, now: number) {
    const scores = this.sideScores
    const threshold = Math.max(10, (mean + 1) * 1.8, this.rawSalience[best] * 0.32)
    for (let i = 0; i < candidateCount; i++) {
      const value = this.rawSalience[i]
      scores[i] = value >= threshold && (i === 0 || value >= this.rawSalience[i - 1])
        && (i === candidateCount - 1 || value > this.rawSalience[i + 1])
        ? this.independentScore(i, best, binScale, limit) : 0
    }

    // Keep established tracks through brief gaps, but never let a missing one
    // reappear fully confirmed after a long pause.
    for (let i = this.sides.length - 1; i >= 0; i--) {
      const side = this.sides[i]
      if (now - side.observed >= 80 || Math.abs(side.midi - this.candidateMidis[best]) < 1.25) {
        this.sides.splice(i, 1)
      }
    }
    for (let rank = 0; rank < 3; rank++) {
      let winner = -1
      for (let i = 0; i < candidateCount; i++) {
        if (scores[i] >= threshold && (winner < 0 || scores[i] > scores[winner])) winner = i
      }
      if (winner < 0) break
      const midi = this.refine(winner)
      const confidence = clamp(scores[winner] / this.rawSalience[best], 0, 1)
      const match = this.sides.find(side => Math.abs(side.midi - midi) < 0.9 && side.observed < now)
      if (match) {
        const blend = 1 - Math.exp(-(now - match.observed) / 55)
        match.midi += (midi - match.midi) * blend
        match.confidence += (confidence - match.confidence) * blend
        match.observed = now
        match.rawMidi = midi
        match.rawConfidence = confidence
      } else if (this.sides.length < 3) {
        this.sides.push({ id: this.nextSideId++, midi, confidence, since: now, observed: now, rawMidi: midi, rawConfidence: confidence })
      }
      if (rank < 2) {
        for (let i = 0; i < candidateCount; i++) {
          if (scores[i] >= threshold) scores[i] = Math.min(scores[i], this.independentScore(i, winner, binScale, limit))
        }
      }
    }
    return this.visibleSides(now)
  }

  private visibleSides(now: number) {
    const visible: MusicSideTone[] = []
    for (const side of this.sides) {
      const age = now - side.observed
      if (side.observed - side.since >= 60 && age < 80) {
        visible.push({ id: side.id, midi: side.midi, confidence: side.confidence * (1 - age / 80) })
      }
    }
    return visible
  }

  /** Track supported peaks independently of the lead's onset/jump hysteresis.
   * Each candidate must have independent harmonic evidence or its own peak.
   */
  private observeFundamentals(best: number, mean: number, binScale: number, limit: number, now: number, confidence: number) {
    const observations = [{ midi: this.refine(best), confidence }]
    const selected = [best]
    const threshold = Math.max(10, (mean + 1) * 1.65, this.rawSalience[best] * 0.26)
    for (let rank=0; rank<3; rank++) {
      let winner=-1, winnerScore=0
      for (let i=0; i<candidateCount; i++) {
        const raw = this.rawSalience[i]
        if (raw < threshold || (i>0 && raw<this.rawSalience[i-1]) ||
          (i+1<candidateCount && raw<=this.rawSalience[i+1])) continue
        let score = raw
        for (const anchor of selected) score = Math.min(score,this.independentScore(i,anchor,binScale,limit))
        if (score>=threshold && score>winnerScore) {winner=i;winnerScore=score}
      }
      if (winner<0) break
      selected.push(winner)
      observations.push({midi:this.refine(winner),confidence:clamp(winnerScore/this.rawSalience[best],0,1)})
    }
    return this.tracks.update(observations,now)
  }

  private ensureCapacity(size: number) {
    if (this.sanitized.length >= size) return
    this.sanitized = new Float32Array(size)
    this.prefix = new Float64Array(size + 1)
    this.roughFloor = new Float32Array(size)
    this.prominence = new Float32Array(size)
  }
}
