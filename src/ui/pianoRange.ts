export const minPianoOctave = 0
export const maxPianoOctave = 6

export function pianoOctave(midi: number) {
  return Math.floor(midi / 12) - 1
}

export function pianoNoteInOctave(midi: number, octave: number) {
  const bounded = Math.max(minPianoOctave, Math.min(maxPianoOctave, octave))
  return midi + (bounded - pianoOctave(midi)) * 12
}

export function keyboardBase(octave: number, octaveCount: number) {
  return Math.min(octave, maxPianoOctave + 1 - octaveCount)
}

export function revealPianoTarget(octave: number, octaveCount: number, midi: number) {
  const first = keyboardBase(octave, octaveCount)
  const target = pianoOctave(midi)
  if (target >= first && target < first + octaveCount) return octave
  return Math.max(minPianoOctave, Math.min(maxPianoOctave, target))
}
