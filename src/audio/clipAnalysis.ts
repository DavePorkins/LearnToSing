import { WindowedFft } from './fft'
import { harmonicWeights, sharedPartial } from './musicMelody'
import { hzToMidi, midiToHz } from './pitchMath'

export interface ClipNote {
  id: number
  startSec: number
  endSec: number
  midi: number
  confidence: number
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
  /** Column-major intensity bytes, from MIDI 108 down to 24. */
  spectrogram: Uint8Array
  /** Fractional MIDI estimates at each hop. A zero lead denotes silence. */
  frames: { midi: number; secondary: number[] }[]
  notes: ClipNote[]
  keys: ClipKey[]
}

export const clipHopSec = 0.02
const rows = 169
const fftSize = 4096
const low = 36
const high = 84
const pitches = high - low + 1

export function reverseSamples(samples: Float32Array) {
  return samples.slice().reverse()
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

function segment(scores: Float32Array, tuning: Float32Array, audible: Uint8Array, duration: number) {
  // Symmetric low-pass, with no causal tracker delay at an onset or transition.
  for (let i = pitches; i < scores.length; i++) scores[i] += 0.35 * (scores[i - pitches] - scores[i])
  for (let i = scores.length - pitches - 1; i >= 0; i--) scores[i] += 0.35 * (scores[i + pitches] - scores[i])
  // At a crossfade a sustained accompaniment can briefly outrank both lead
  // pitches. Give a local boost to pitches dominant just before or after it.
  const rank = scores.slice()
  for (let i = 0; i < scores.length; i++) {
    const before = scores[i - 3 * pitches] ?? 0
    const after = scores[i + 3 * pitches] ?? 0
    rank[i] += 0.8 * Math.max(before, after)
  }
  const frames: ClipAnalysisResult['frames'] = []
  const notes: ClipNote[] = []
  const active = new Map<number, ClipNote>()
  let id = 0
  for (let col = 0; col < audible.length; col++) {
    if (!audible[col]) {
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
    const startSec = col * clipHopSec
    const endSec = Math.min(duration, (col + 1) * clipHopSec)
    for (const index of [first, second, third]) {
      if (index < 0 || scores[index] < 0.2 * scores[first]) continue
      const midi = index - offset + low
      const lead = index === first
      if (lead) frame.midi = midi + tuning[index]
      else frame.secondary.push(midi + tuning[index])
      const key = lead ? midi : -midi
      const confidence = Math.min(1, scores[index])
      const previous = active.get(key)
      if (previous && previous.endSec === startSec) {
        previous.endSec = endSec
        previous.confidence += (confidence - previous.confidence) * (endSec - startSec) / (endSec - previous.startSec)
      } else {
        const note: ClipNote = { id: id++, startSec, endSec, midi, confidence, track: lead ? 'lead' : 'side' }
        active.set(key, note)
        notes.push(note)
      }
    }
  }
  return { frames, notes: notes.filter(note => note.endSec - note.startSec >= 0.085) }
}

export function analyzeClipPcm(samples: Float32Array, sampleRate: number): ClipAnalysisResult {
  const durationSec = Number.isFinite(sampleRate) && sampleRate > 0 ? samples.length / sampleRate : 0
  const hop = sampleRate * clipHopSec
  const columns = durationSec ? Math.ceil(samples.length / hop) : 0
  const audible = new Uint8Array(columns)
  const spectrogram = new Uint8Array(rows * columns)
  const scores = new Float32Array(columns * pitches)
  const tuning = new Float32Array(scores.length)
  const fft = new WindowedFft(fftSize)
  const scale = fftSize / sampleRate
  const blackman = Float64Array.from({ length: fftSize }, (_, i) => {
    const angle = 2 * Math.PI * i / fftSize
    return 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle)
  })
  const bins = fft.magnitudes
  const positions = Float64Array.from({ length: rows }, (_, i) => midiToHz(108 - i / 2) * scale)
  for (let col = 0; col < columns; col++) {
    // Window tails and smoothing must not turn a short attack into a held
    // note, especially at lower rates where the FFT spans several hops.
    const start = Math.round(col * hop)
    const end = Math.min(samples.length, Math.round((col + 1) * hop))
    let energy = 0
    for (let i = start; i < end; i++) energy += samples[i] * samples[i]
    if (energy > (end - start) * 1e-8) audible[col] = 1
    const center = Math.round((col + 0.5) * hop)
    fft.transform(samples, center - fftSize / 2, blackman)
    if (audible[col]) scorePitches(bins, scale, scores, tuning, col * pitches)
    for (let row = 0; row < rows; row++) {
      const bin = positions[row]
      const k = Math.floor(bin)
      if (k + 1 >= bins.length) continue
      let level = bins[k] + (bins[k + 1] - bins[k]) * (bin - k)
      // Keep high harmonics that fall between the increasingly wide MIDI rows.
      for (let j = Math.ceil(bin * 0.98566); j <= bin * 1.01455 && j < bins.length; j++) level = Math.max(level, bins[j])
      const db = 20 * Math.log10(level / (fftSize * 0.42))
      spectrogram[col * rows + row] = Math.round(255 * Math.max(0, Math.min(1, (db + 82) / 64)) ** 0.85)
    }
  }
  const { frames, notes } = segment(scores, tuning, audible, durationSec)
  return { durationSec, columns, rows, spectrogram, frames, notes, keys: estimateClipKeys(notes) }
}
