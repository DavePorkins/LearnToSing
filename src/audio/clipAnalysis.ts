import { WindowedFft } from './fft'
import { harmonicWeights, sharedPartial } from './musicMelody'
import { hzToMidi, midiToHz } from './pitchMath'

export interface ClipNote {
  id: number
  startSec: number
  endSec: number
  midi: number
  confidence: number
  /** Estimated musical dynamics [0.25..1.0] for expressive A/B piano playback. */
  velocity?: number
  track: 'lead' | 'side'
}

export interface ClipKey {
  rootMidi: number
  kind: 'major' | 'minor'
  confidence: number
}

export interface ClipAnalysisResult {
  durationSec: number
  columns: number
  rows: number
  /** Column-major intensity bytes, from MIDI 132 (C10 ~16.7 kHz) down to 24 (C1). */
  spectrogram: Uint8Array
  /** Fractional MIDI estimates at each hop. A zero lead denotes silence. */
  frames: { midi: number; secondary: number[] }[]
  notes: ClipNote[]
  keys: ClipKey[]
  bpm?: { bpm: number; confidence: number }
}

export const clipHopSec = 0.02
export const clipLowMidi = 24
export const clipHighMidi = 132
export const clipRowsPerSemitone = 6
const rows = (clipHighMidi - clipLowMidi) * clipRowsPerSemitone + 1
const fftSize = 4096
const bassFftSize = 8192
const low = 36
const high = 84
const pitches = high - low + 1

export function reverseSamples(samples: Float32Array) {
  return samples.slice().reverse()
}

export function isClipNoteSounding(note: ClipNote, position: number, reverse: boolean) {
  return reverse ? position > note.startSec && position <= note.endSec
    : position >= note.startSec && position < note.endSec
}

/** Find a recurring pulse in significant local peaks of the onset envelope. */
function estimateClipBpm(flux: Float32Array): ClipAnalysisResult['bpm'] {
  if (flux.length < 150) return
  const peaks: number[] = []
  for (let i = 1; i < flux.length - 1; i++) {
    if (flux[i] >= flux[i - 1] && flux[i] > flux[i + 1]) peaks.push(i)
  }
  const strengths = peaks.map(i => flux[i]).sort((a, b) => a - b)
  const floor = Math.max(0.06, (strengths[Math.floor(strengths.length * 0.9)] ?? 0) * 0.22)
  const onsets = new Float32Array(flux.length)
  let count = 0
  let last = -Infinity
  for (const i of peaks) {
    if (flux[i] < floor) continue
    if (i - last <= 3) {
      if (flux[i] <= flux[last]) continue
      onsets[last] = 0
    } else count++
    onsets[i] = Math.sqrt(flux[i])
    last = i
  }
  if (count < 5) return

  const gradient = new Float32Array(158)
  for (let lag = 13; lag < gradient.length; lag++) {
    let xy = 0, xx = 0, yy = 0
    for (let i = lag; i < onsets.length; i++) {
      const current = onsets[i]
      const previous = onsets[i - lag]
      xy += current * previous
      xx += current * current
      yy += previous * previous
    }
    if (xx > 0 && yy > 0) gradient[lag] = xy / Math.sqrt(xx * yy)
  }
  const correlation = (lag: number) =>
    0.25 * gradient[lag - 1] + 0.5 * gradient[lag] + 0.25 * gradient[lag + 1]
  let best = 0, bestScore = 0
  for (let lag = 15; lag <= 50; lag++) {
    const bpm = 60 / (lag * clipHopSec)
    const score = (correlation(lag) + 0.32 * correlation(2 * lag) + 0.15 * correlation(3 * lag))
      * Math.exp(-0.45 * Math.log2(bpm / 115) ** 2)
    if (score > bestScore) {
      bestScore = score
      best = lag
    }
  }
  if (bestScore < 0.16) return
  const before = correlation(best - 1)
  const center = correlation(best)
  const after = correlation(best + 1)
  const slope = before - 2 * center + after
  const shift = slope < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * slope))) : 0
  return { bpm: Math.round(60 / ((best + shift) * clipHopSec)), confidence: Math.min(1, bestScore) }
}

// Krumhansl-Schmuckler profiles, correlated against duration-weighted chroma.
const profiles = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
}

export function estimateClipKeys(notes: ClipNote[]): ClipKey[] {
  const chroma = new Float64Array(12)
  for (const note of notes) {
    chroma[note.midi % 12] += (note.endSec - note.startSec) * (note.track === 'lead' ? 1 : 0.5)
  }
  if (chroma.filter(value => value > 0).length < 3) return []
  const mean = chroma.reduce((a, b) => a + b) / 12
  const keys: ClipKey[] = []
  for (const kind of ['major', 'minor'] as const) {
    const profile = profiles[kind]
    const center = profile.reduce((a, b) => a + b) / 12
    for (let root = 0; root < 12; root++) {
      let dot = 0, xx = 0, yy = 0
      for (let i = 0; i < 12; i++) {
        const x = chroma[(root + i) % 12] - mean
        const y = profile[i] - center
        dot += x * y
        xx += x * x
        yy += y * y
      }
      if (xx > 1e-12 && dot > 0) keys.push({ rootMidi: root + 60, kind, confidence: dot / Math.sqrt(xx * yy) })
    }
  }
  return keys.sort((a, b) => b.confidence - a.confidence).slice(0, 3)
}

/** Peak-driven variant of live harmonic salience. Offline we can smooth each pitch
 * independently instead of biasing the winner towards the last live estimate. */
function scorePitches(bins: Float64Array, scale: number, scores: Float32Array, tuning: Float32Array, offset: number) {
  const last = Math.min(bins.length - 2, Math.ceil(1080 * scale))
  let peak = 0
  let energy = 0
  for (let k = 1; k <= last; k++) {
    peak = Math.max(peak, bins[k])
    energy += bins[k] * bins[k]
  }
  // Reject broadband frames without a prominent tonal peak.
  if (peak < 0.08 || peak * peak * last < energy * Math.min(last * 0.1, 10)) return
  for (let k = Math.max(1, Math.floor(63 * scale)); k <= last; k++) {
    const center = bins[k]
    if (center < peak * 0.09 || center < bins[k - 1] || center <= bins[k + 1]) continue
    // Log-parabolic interpolation resolves pitches between FFT bins.
    const left = Math.log(Math.max(1e-12, bins[k - 1] / center))
    const right = Math.log(Math.max(1e-12, bins[k + 1] / center))
    const bin = k + 0.5 * (left - right) / (left + right)
    const hz = bin / scale
    const pitch = hzToMidi(hz)
    const midi = Math.round(pitch)
    if (midi < low || midi > high) continue
    let salience = center
    for (let h = 2; h <= harmonicWeights.length; h++) {
      const partial = Math.round(bin * h)
      if (partial >= bins.length) break
      // Avoid promoting a quiet bass to lead solely because its octave
      // coincides with a much stronger melody note.
      salience += harmonicWeights[h - 1] * Math.min(center * 0.55, bins[partial])
    }
    // A strong lower fundamental already accounts for this overtone.
    for (let h = 2; h <= harmonicWeights.length && hz / h >= 63; h++) {
      const sub = Math.round(bin / h)
      if (bins[sub] > 0.95 * center && bins[sub] >= bins[sub - 1] && bins[sub] >= bins[sub + 1]
        && sharedPartial(hz, sub / scale, scale)) {
        salience *= 0.1
        break
      }
    }
    const index = offset + midi - low
    if (salience / peak > scores[index]) {
      scores[index] = salience / peak
      tuning[index] = pitch - midi
    }
  }
}

/** Correct local lead glitches before deriving note boundaries. Keep real
 * silence out of the median so attacks and longer rests stay in place. */
function smoothLead(frames: ClipAnalysisResult['frames']) {
  const values = new Float32Array(3)
  const median = new Float32Array(frames.length)
  for (let i = 0; i < frames.length; i++) {
    median[i] = frames[i].midi
    if (!median[i] || i < 1 || i + 1 >= frames.length) continue
    for (let j = 0; j < 3; j++) values[j] = frames[i + j - 1].midi
    values.sort()
    if (values[0]) median[i] = values[1]
  }
  for (let start = 0; start < frames.length;) {
    const midi = Math.round(median[start])
    let end = start + 1
    while (end < frames.length && Math.round(median[end]) === midi) end++
    const before = start > 0 ? Math.round(median[start - 1]) : 0
    const after = end < frames.length ? Math.round(median[end]) : 0
    const glitch = end - start <= (midi ? 2 : 4)
    const octave = Math.abs(midi - before) === 12 && end - start <= 8
    const repair = before && before === after && (glitch || octave)
    for (let i = start; i < end; i++) {
      const frame = frames[i]
      frame.midi = repair ? before + (median[i] - midi) : median[i]
      frame.secondary = frame.secondary.filter(side => Math.round(side) !== Math.round(frame.midi))
    }
    start = end
  }
}

const minLeadSec = 0.075
const minHops = Math.ceil(minLeadSec / clipHopSec)

// Only split a continuous lead when both sides can survive the duration filter.
// A pronounced dip can be shorter than the FFT window, while a sharp attack
// with little preceding decay needs corroboration from positive spectral flux.
function reattack(col: number, midi: number, frames: ClipAnalysisResult['frames'],
  rms: Float32Array, flux: Float32Array, duration: number) {
  if (duration - col * clipHopSec + 1e-9 < minLeadSec || rms[col] <= rms[col - 1] * 1.25) return false
  for (let i = 1; i < minHops; i++) {
    if (Math.round(frames[col + i]?.midi) !== midi) return false
  }
  if (!rms[col - 1]) return true
  const before = Math.max(rms[col - 4], rms[col - 3], rms[col - 2])
  const valley = Math.min(rms[col - 2], rms[col - 1])
  const dip = valley < 0.55 * Math.min(before, rms[col])
  return dip || (flux[col] > 0.32 && rms[col] > rms[col - 1] * 1.5)
}

function segment(scores: Float32Array, tuning: Float32Array, rms: Float32Array, flux: Float32Array, duration: number) {
  // Symmetric low-pass, with no causal tracker delay at an onset or transition.
  for (let i = pitches; i < scores.length; i++) scores[i] += 0.22 * (scores[i - pitches] - scores[i])
  for (let i = scores.length - pitches - 1; i >= 0; i--) scores[i] += 0.22 * (scores[i + pitches] - scores[i])
  // At a crossfade a sustained accompaniment can briefly outrank both lead
  // pitches. Give a local boost to pitches dominant just before or after it.
  const rank = scores.slice()
  for (let i = 0; i < scores.length; i++) {
    const before = scores[i - 3 * pitches] ?? 0
    const after = scores[i + 3 * pitches] ?? 0
    rank[i] += 0.8 * Math.max(before, after)
  }
  const frames: ClipAnalysisResult['frames'] = []
  for (let col = 0; col < rms.length; col++) {
    if (!rms[col]) {
      frames.push({ midi: 0, secondary: [] })
      continue
    }
    const offset = col * pitches
    let first = -1, second = -1, third = -1
    for (let i = offset; i < offset + pitches; i++) {
      if (scores[i] < 0.16) continue
      if (first < 0 || rank[i] > rank[first]) {
        third = second
        second = first
        first = i
      } else if (second < 0 || rank[i] > rank[second]) {
        third = second
        second = i
      } else if (third < 0 || rank[i] > rank[third]) third = i
    }
    const frame = { midi: 0, secondary: [] as number[] }
    frames.push(frame)
    for (const index of [first, second, third]) {
      if (index < 0 || scores[index] < 0.2 * scores[first]) continue
      const midi = index - offset + low
      const lead = index === first
      if (lead) frame.midi = midi + tuning[index]
      else frame.secondary.push(midi + tuning[index])
    }
  }

  smoothLead(frames)
  const notes: ClipNote[] = []
  const active = new Map<number, ClipNote>()
  for (let col = 0; col < frames.length; col++) {
    const frame = frames[col]
    const startSec = col * clipHopSec
    const endSec = Math.min(duration, (col + 1) * clipHopSec)
    for (const pitch of [frame.midi, ...frame.secondary]) {
      if (!pitch) continue
      const lead = pitch === frame.midi
      const midi = Math.round(pitch)
      const key = lead ? midi : -midi
      const confidence = Math.min(1, scores[col * pitches + midi - low])
      const previous = active.get(key)
      const contiguous = previous?.endSec === startSec
      const split = contiguous && lead && startSec - previous.startSec >= minLeadSec
        && reattack(col, midi, frames, rms, flux, duration)
      if (contiguous && !split) {
        previous.endSec = endSec
        previous.confidence += (confidence - previous.confidence) * (endSec - startSec) / (endSec - previous.startSec)
      } else {
        const note: ClipNote = { id: notes.length, startSec, endSec, midi, confidence, track: lead ? 'lead' : 'side' }
        active.set(key, note)
        notes.push(note)
      }
    }
  }
  const held = notes.filter(note => {
    const seconds = note.endSec - note.startSec + 1e-9
    return note.track === 'lead' ? seconds >= minLeadSec : seconds >= 0.2 && note.confidence >= 0.35
  })
  return { frames, notes: held }
}

export function analyzeClipPcm(samples: Float32Array, sampleRate: number): ClipAnalysisResult {
  const durationSec = Number.isFinite(sampleRate) && sampleRate > 0 ? samples.length / sampleRate : 0
  const hop = sampleRate * clipHopSec
  const columns = durationSec ? Math.ceil(samples.length / hop) : 0
  const rms = new Float32Array(columns)
  const flux = new Float32Array(columns)
  const onsetFlux = new Float32Array(columns)
  const spectrogram = new Uint8Array(rows * columns)
  const scores = new Float32Array(columns * pitches)
  const tuning = new Float32Array(scores.length)
  const fft = new WindowedFft(fftSize)
  const bassFft = new WindowedFft(bassFftSize)
  const scale = fftSize / sampleRate
  const bassScale = bassFftSize / sampleRate
  const blackman = Float64Array.from({ length: fftSize }, (_, i) => {
    const angle = 2 * Math.PI * i / fftSize
    return 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle)
  })
  const bassWindow = Float64Array.from({ length: bassFftSize }, (_, i) => {
    const angle = 2 * Math.PI * i / bassFftSize
    return 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle)
  })
  const bins = fft.magnitudes
  const bassBins = bassFft.magnitudes
  const previous = new Float32Array(columns ? Math.min(bins.length, Math.ceil(5000 * scale)) : 0)
  const rowFreqs = Float64Array.from({ length: rows }, (_, i) => midiToHz(clipHighMidi - i / clipRowsPerSemitone))
  const positions = Float64Array.from({ length: rows }, (_, i) => rowFreqs[i] * scale)
  const bassPositions = Float64Array.from({ length: rows }, (_, i) => rowFreqs[i] * bassScale)
  const sampleMag = (mag: Float64Array, bin: number) => {
    const k = Math.floor(bin)
    if (k + 1 >= mag.length) return 0
    const frac = bin - k
    const y0 = mag[Math.max(0, k - 1)]
    const y1 = mag[k]
    const y2 = mag[k + 1]
    const y3 = mag[Math.min(mag.length - 1, k + 2)]
    const f2 = frac * frac
    const f3 = f2 * frac
    const interp = 0.5 * (
      (2 * y1)
      + (-y0 + y2) * frac
      + (2 * y0 - 5 * y1 + 4 * y2 - y3) * f2
      + (-y0 + 3 * y1 - 3 * y2 + y3) * f3
    )
    let level = Math.max(Math.min(y1, y2), Math.min(Math.max(y1, y2), interp))
    // Keep narrow upper harmonics that fall between quarter-tone rows.
    const lo = Math.max(0, Math.ceil(bin * 0.9928))
    const hi = Math.min(mag.length - 1, Math.floor(bin * 1.0072))
    for (let j = lo; j <= hi; j++) if (mag[j] > level) level = mag[j]
    return level
  }
  let peakFlux = 0
  for (let col = 0; col < columns; col++) {
    // Window tails and smoothing must not turn a short attack into a held
    // note, especially at lower rates where the FFT spans several hops.
    const start = Math.round(col * hop)
    const end = Math.min(samples.length, Math.round((col + 1) * hop))
    let energy = 0
    for (let i = start; i < end; i++) energy += samples[i] * samples[i]
    if (energy > (end - start) * 1e-8) rms[col] = Math.sqrt(energy / (end - start))
    const center = Math.round((col + 0.5) * hop)
    fft.transform(samples, center - fftSize / 2, blackman)
    bassFft.transform(samples, center - bassFftSize / 2, bassWindow)
    if (rms[col]) scorePitches(bins, scale, scores, tuning, col * pitches)
    let rise = 0, power = 0
    for (let k = 1; k < previous.length; k++) {
      const delta = Math.max(0, bins[k] - previous[k])
      rise += delta * delta
      power += bins[k] * bins[k]
      previous[k] = bins[k]
    }
    if (power) flux[col] = Math.sqrt(rise / power)
    // Weight attacks by absolute spectral change so quiet tails and gaps do
    // not dominate the beat estimate when their relative change is high.
    onsetFlux[col] = Math.sqrt(rise)
    peakFlux = Math.max(peakFlux, onsetFlux[col])
    for (let row = 0; row < rows; row++) {
      const hz = rowFreqs[row]
      let norm: number
      if (hz <= 480) {
        norm = sampleMag(bassBins, bassPositions[row]) / (bassFftSize * 0.42)
      } else if (hz >= 720) {
        norm = sampleMag(bins, positions[row]) / (fftSize * 0.42)
      } else {
        // Smooth pseudo-CQT blend between 8192-pt bass precision and 4096-pt upper transient sharpness.
        const t = (hz - 480) / 240
        const lowNorm = sampleMag(bassBins, bassPositions[row]) / (bassFftSize * 0.42)
        const highNorm = sampleMag(bins, positions[row]) / (fftSize * 0.42)
        norm = lowNorm * (1 - t) + highNorm * t
      }
      const db = norm > 0 ? 20 * Math.log10(norm) : -120
      // Match Live Spectrogram scaling (-86..-22 dBFS, gamma 0.78) so live and recorded views look crisp & identical.
      spectrogram[col * rows + row] = Math.round(255 * Math.max(0, Math.min(1, (db + 86) / 64)) ** 0.78)
    }
  }
  const { frames, notes } = segment(scores, tuning, rms, flux, durationSec)
  if (peakFlux) for (let i = 0; i < columns; i++) onsetFlux[i] /= peakFlux
  const bpm = estimateClipBpm(onsetFlux)
  return { durationSec, columns, rows, spectrogram, frames, notes, keys: estimateClipKeys(notes), bpm }
}
