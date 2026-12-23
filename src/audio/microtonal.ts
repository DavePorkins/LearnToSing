import { formatNoteName, formatPitchClass, midiToHz } from './pitchMath'
import type { Notation } from './pitchMath'

export const tuningIds = ['12-edo', '24-edo', '31-edo', 'just-5', 'ribbon'] as const
export type TuningId = typeof tuningIds[number]
export const defaultTuning: TuningId = '12-edo'
export const defaultTuningRootMidi = 60

export interface MicrotonalStep {
  midi: number
  hz: number
  label: string
  isRoot: boolean
  isQuarter?: boolean
  centOffset?: number
}

export function normalizeTuning(value: unknown): TuningId {
  return tuningIds.find(tuning => tuning === value) ?? defaultTuning
}

const octaveSize = 12
const justOffsets = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8]
  .map(ratio => octaveSize * Math.log2(ratio))
const equalOffsets = (count: number) => Array.from({ length: count }, (_, i) => i * octaveSize / count)
const offsets = {
  '12-edo': equalOffsets(12),
  '24-edo': equalOffsets(24),
  '31-edo': equalOffsets(31),
  'just-5': justOffsets,
  ribbon: equalOffsets(12),
} satisfies Record<TuningId, readonly number[]>

const sharpPitchClasses = [1, 3, 6, 8, 10]
const octave = (midi: number) => Math.floor(midi / octaveSize)
const pitchClass = (midi: number) => midi - octave(midi) * octaveSize

function isQuarterTone(midi: number) {
  return midi % 1 !== 0
}

function stepLabel(midi: number, tuning: TuningId, notation: Notation, centOffset?: number) {
  if (tuning === '24-edo' && isQuarterTone(midi)) {
    const lower = Math.floor(midi)
    const afterSharp = sharpPitchClasses.includes(pitchClass(lower))
    const natural = formatPitchClass(afterSharp ? lower - 1 : lower, notation)
    return natural + (afterSharp ? '¾♯' : '¼♯') + (octave(lower) - 1)
  }
  const note = formatNoteName(midi, notation)
  const cents = Math.round(centOffset ?? 0)
  return cents === 0 ? note : `${note} ${cents > 0 ? '+' : '−'}${Math.abs(cents)} ct`
}

/** Inclusive bounds. Labels use international notation. Ribbon returns 12-EDO reference ticks. */
export function tuningStepsInRange(
  tuning: TuningId, minMidi: number, maxMidi: number, rootMidi = defaultTuningRootMidi,
): MicrotonalStep[] {
  const root = Number.isFinite(rootMidi) ? rootMidi : defaultTuningRootMidi
  const anchor = tuning === 'just-5' ? pitchClass(root) : 0
  const first = octave(minMidi - anchor)
  const last = octave(maxMidi - anchor)
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || minMidi > maxMidi) return []

  const steps: MicrotonalStep[] = []
  const degrees = offsets[tuning]
  const rootDegree = Math.round(pitchClass(root) * degrees.length / octaveSize) % degrees.length
  for (let period = first; period <= last; period++) {
    const base = period * octaveSize + anchor
    for (let degree = 0; degree < degrees.length; degree++) {
      const midi = base + degrees[degree]
      if (midi < minMidi || midi > maxMidi) continue
      const isRoot = degree === (tuning === 'just-5' ? 0 : rootDegree)
      const centOffset = tuning === '31-edo' || tuning === 'just-5' ? (midi - Math.round(midi)) * 100 : undefined
      steps.push({
        midi, hz: midiToHz(midi), label: stepLabel(midi, tuning, 'international', centOffset), isRoot,
        ...(tuning === '24-edo' && { isQuarter: isQuarterTone(midi) }),
        ...(centOffset !== undefined && { centOffset }),
      })
    }
  }
  return steps
}

/** Signed deviation from the nearest reference step. Midpoint ties select the lower pitch. */
export function nearestTuningStep(
  midi: number, tuning: TuningId, rootMidi?: number,
): { step: MicrotonalStep; cents: number } | undefined {
  let nearest: MicrotonalStep | undefined
  let distance = Infinity
  for (const step of tuningStepsInRange(tuning, midi - 1, midi + 1, rootMidi)) {
    const delta = Math.abs(midi - step.midi)
    if (delta < distance) {
      nearest = step
      distance = delta
    }
  }
  return nearest && { step: nearest, cents: (midi - nearest.midi) * 100 }
}

/** Format the nearest named tuning step, or the actual pitch relative to 12-EDO for ribbon. */
export function formatMicrotonalNote(midi: number, tuning: TuningId, notation: Notation, rootMidi?: number): string {
  if (!Number.isFinite(midi)) return ''
  if (tuning === '12-edo') return formatNoteName(midi, notation)
  if (tuning === 'ribbon') return stepLabel(midi, tuning, notation, (midi - Math.round(midi)) * 100)
  const match = nearestTuningStep(midi, tuning, rootMidi)
  return match ? stepLabel(match.step.midi, tuning, notation, match.step.centOffset) : ''
}

/** Return the C-to-C keyboard window, excluding the upper C boundary. */
export function microtonalOctaveKeys(tuning: TuningId, octave: number, rootMidi?: number): MicrotonalStep[] {
  const start = (octave + 1) * octaveSize
  const end = start + octaveSize
  return tuningStepsInRange(tuning, start, end, rootMidi).filter(step => step.midi < end)
}

/** One representative 24-EDO pitch set per maqam. The values are 50-cent steps from the tonic. */
export const maqamQuarterSteps = {
  bayati: [0, 3, 6, 10, 14, 16, 20, 24],
  rast: [0, 4, 7, 10, 14, 18, 21, 24],
  hijaz: [0, 2, 8, 10, 14, 16, 20, 24],
  saba: [0, 3, 6, 8, 14, 16, 20, 22],
} as const
export type MaqamId = keyof typeof maqamQuarterSteps

export function maqamScaleMidis(maqam: MaqamId, rootMidi: number): number[] {
  return maqamQuarterSteps[maqam].map(step => rootMidi + step / 2)
}
