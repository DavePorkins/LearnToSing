import { formatPitchClass } from './pitchMath'
import type { Notation } from './pitchMath'

export type KeyMode = 'major' | 'minor'

export interface DiatonicChord {
  roman: string
  role: 'tonic' | 'subdominant' | 'dominant' | 'relative'
  rootPc: number
  quality: 'major' | 'minor'
  pitchClasses: readonly [number, number, number]
  colorSlot: 0 | 1 | 2 | 3
}

export interface IdentifiedChord {
  name: string
  bassPc: number
  rootPc: number
  pitchClasses: readonly number[]
}

const pc = (midi: number) => ((Math.round(midi) % 12) + 12) % 12

const chordTemplates: readonly {
  intervals: readonly number[]
  de: string
  en: string
  rank: number
}[] = [
  { intervals: [0, 4, 7], de: '-Dur', en: ' major', rank: 10 },
  { intervals: [0, 3, 7], de: '-Moll', en: ' minor', rank: 10 },
  { intervals: [0, 4, 7, 11], de: 'maj7', en: 'maj7', rank: 8 },
  { intervals: [0, 3, 7, 10], de: 'm7', en: 'm7', rank: 8 },
  { intervals: [0, 4, 7, 10], de: '7', en: '7', rank: 8 },
  { intervals: [0, 2, 7], de: 'sus2', en: 'sus2', rank: 7 },
  { intervals: [0, 5, 7], de: 'sus4', en: 'sus4', rank: 7 },
  { intervals: [0, 3, 6], de: '° (verm.)', en: 'dim', rank: 6 },
  { intervals: [0, 4, 8], de: '+ (überm.)', en: 'aug', rank: 6 },
]

const intervalNames: Record<number, { de: string; en: string }> = {
  0: { de: 'Oktave', en: 'Octave' },
  1: { de: 'Kl. Sekunde', en: 'Minor 2nd' },
  2: { de: 'Gr. Sekunde', en: 'Major 2nd' },
  3: { de: 'Kl. Terz', en: 'Minor 3rd' },
  4: { de: 'Gr. Terz', en: 'Major 3rd' },
  5: { de: 'Quarte', en: '4th' },
  6: { de: 'Tritonus', en: 'Tritone' },
  7: { de: '5 · Quinte', en: '5 · 5th' },
  8: { de: 'Kl. Sexte', en: 'Minor 6th' },
  9: { de: 'Gr. Sexte', en: 'Major 6th' },
  10: { de: 'Kl. Septime', en: 'Minor 7th' },
  11: { de: 'Gr. Septime', en: 'Major 7th' },
}

/** Return the 3 primary chords (I, IV, V) plus the relative parallel (vi / III) for a key. */
export function diatonicChords(rootMidi: number, mode: KeyMode): DiatonicChord[] {
  const r = pc(rootMidi)
  const triad = (root: number, minor: boolean): readonly [number, number, number] => [
    root % 12, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12,
  ]
  if (mode === 'major') {
    return [
      { roman: 'I', role: 'tonic', rootPc: r, quality: 'major', pitchClasses: triad(r, false), colorSlot: 0 },
      { roman: 'IV', role: 'subdominant', rootPc: (r + 5) % 12, quality: 'major', pitchClasses: triad(r + 5, false), colorSlot: 1 },
      { roman: 'V', role: 'dominant', rootPc: (r + 7) % 12, quality: 'major', pitchClasses: triad(r + 7, false), colorSlot: 2 },
      { roman: 'vi', role: 'relative', rootPc: (r + 9) % 12, quality: 'minor', pitchClasses: triad(r + 9, true), colorSlot: 3 },
    ]
  }
  return [
    { roman: 'i', role: 'tonic', rootPc: r, quality: 'minor', pitchClasses: triad(r, true), colorSlot: 0 },
    { roman: 'iv', role: 'subdominant', rootPc: (r + 5) % 12, quality: 'minor', pitchClasses: triad(r + 5, true), colorSlot: 1 },
    { roman: 'v', role: 'dominant', rootPc: (r + 7) % 12, quality: 'minor', pitchClasses: triad(r + 7, true), colorSlot: 2 },
    { roman: 'III', role: 'relative', rootPc: (r + 3) % 12, quality: 'major', pitchClasses: triad(r + 3, false), colorSlot: 3 },
  ]
}

export function formatChordLabel(chord: Pick<DiatonicChord, 'rootPc' | 'quality'>, notation: Notation, language: 'de' | 'en') {
  const root = formatPitchClass(60 + chord.rootPc, notation)
  if (language === 'de') return root + (chord.quality === 'major' ? '-Dur' : '-Moll')
  return root + (chord.quality === 'major' ? '' : 'm')
}

/** Identify a live interval (2 notes) or chord (3+ notes), including inversions. */
export function identifyChord(midis: readonly number[], notation: Notation, language: 'de' | 'en'): IdentifiedChord | undefined {
  if (midis.length < 2) return undefined
  const sorted = [...midis].map(m => Math.round(m)).sort((a, b) => a - b)
  const bassPc = pc(sorted[0])
  const uniquePcs = Array.from(new Set(sorted.map(pc)))

  if (uniquePcs.length === 1) {
    const rootName = formatPitchClass(60 + bassPc, notation)
    return { name: `${rootName} · ${intervalNames[0][language]}`, bassPc, rootPc: bassPc, pitchClasses: uniquePcs }
  }
  if (uniquePcs.length === 2) {
    const semi = ((sorted[sorted.length - 1] - sorted[0]) % 12 + 12) % 12
    const rootName = formatPitchClass(60 + bassPc, notation)
    const label = intervalNames[semi]?.[language]
    if (!label) return undefined
    const name = semi === 7 ? `${rootName}${label}` : `${rootName} + ${formatPitchClass(60 + pc(sorted[sorted.length - 1]), notation)} · ${label}`
    return { name, bassPc, rootPc: bassPc, pitchClasses: uniquePcs }
  }

  const pcSet = new Set(uniquePcs)
  let best: { rootPc: number; suffix: string; score: number } | undefined
  for (const candidateRoot of uniquePcs) {
    for (const tpl of chordTemplates) {
      if (tpl.intervals.length !== uniquePcs.length) continue
      const matches = tpl.intervals.every(semi => pcSet.has((candidateRoot + semi) % 12))
      if (!matches) continue
      // Strongly prefer root position when bass matches the candidate root.
      const score = tpl.rank + (candidateRoot === bassPc ? 4 : 0)
      if (!best || score > best.score) {
        best = { rootPc: candidateRoot, suffix: tpl[language], score }
      }
    }
  }
  if (!best) return undefined
  const rootName = formatPitchClass(60 + best.rootPc, notation)
  const slash = best.rootPc !== bassPc ? ` / ${formatPitchClass(60 + bassPc, notation)}` : ''
  return { name: `${rootName}${best.suffix}${slash}`, bassPc, rootPc: best.rootPc, pitchClasses: uniquePcs }
}
