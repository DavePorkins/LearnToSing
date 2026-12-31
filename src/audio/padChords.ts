import type { DiatonicChord } from './chords'

export function toggleDegree(current: readonly number[], index: number) {
  return current.includes(index) ? current.filter(i => i !== index) : [...current, index].sort((a,b) => a-b)
}

// Nearest selected root, repeated every octave. Hysteresis prevents chatter on boundaries.
export function padTriad(midi: number, choices: readonly DiatonicChord[], previous?: number) {
  let root = 0
  let best = Infinity
  let match: DiatonicChord | undefined
  for (const chord of choices) {
    const candidate = chord.rootPc + 12 * Math.round((midi - chord.rootPc) / 12)
    const distance = Math.abs(midi - candidate) - (candidate === previous ? .28 : 0)
    if (distance < best) {
      root = candidate
      match = chord
      best = distance
    }
  }
  if (!match) return []
  const pc = match.rootPc
  return match.pitchClasses.map(note => root + (note - pc + 12) % 12)
}
