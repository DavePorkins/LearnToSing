export type Notation = 'international' | 'german'

const notes = {
  international: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'],
  german: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'B', 'H'],
} satisfies Record<Notation, string[]>

export const PITCH_TOLERANCE_CENTS = 25

export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440)
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12)
}

export function nearestMidiAndCents(hz: number) {
  const pitch = hzToMidi(hz)
  const midi = Math.round(pitch)
  return { midi, cents: (pitch - midi) * 100 }
}

/** Positive cents mean the first frequency is higher. */
export function centsBetween(hzA: number, hzB: number): number {
  return 1200 * (Math.log2(hzA) - Math.log2(hzB))
}

export function octaveEquivalentCents(sungHz: number, targetHz: number) {
  const difference = centsBetween(sungHz, targetHz)
  const octaveOffset = Math.round(difference / 1200) || 0
  const cents = difference - octaveOffset * 1200
  return { cents, octaveOffset, isOctaveMatch: Math.abs(cents) <= PITCH_TOLERANCE_CENTS }
}

export function formatNoteName(midi: number, notation: Notation): string {
  const note = Math.round(midi)
  const pitchClass = ((note % 12) + 12) % 12
  return notes[notation][pitchClass] + (Math.floor(note / 12) - 1)
}
