import { describe, expect, it } from 'vitest'
import {
  centsBetween, formatNoteName, hzToMidi, isNoteInScale, midiToHz, nearestMidiAndCents, octaveEquivalentCents, scaleNotesInRange,
} from '../src/audio/pitchMath'

describe('equal-tempered pitch', () => {
  it.each([[220, 57], [440, 69], [880, 81], [261.625565, 60], [82.406889, 40]])(
    'converts %f Hz and MIDI %i in both directions', (frequency, midi) => {
      expect(hzToMidi(frequency)).toBeCloseTo(midi, 5)
      expect(midiToHz(midi)).toBeCloseTo(frequency, 5)
    },
  )

  it('handles fractional MIDI and reports signed cents around the nearest note', () => {
    expect(nearestMidiAndCents(midiToHz(69.23)).midi).toBe(69)
    expect(nearestMidiAndCents(midiToHz(69.23)).cents).toBeCloseTo(23, 8)
    expect(nearestMidiAndCents(midiToHz(68.78)).cents).toBeCloseTo(-22, 8)
    expect(nearestMidiAndCents(midiToHz(69.58)).midi).toBe(70)
    expect(centsBetween(880, 440)).toBeCloseTo(1200)
    expect(centsBetween(440, 880)).toBeCloseTo(-1200)
  })

  it('reports the signed octave difference and residual tuning error', () => {
    expect(octaveEquivalentCents(220, 440)).toEqual({ cents: 0, octaveOffset: -1, isOctaveMatch: true })
    expect(octaveEquivalentCents(880, 440)).toEqual({ cents: 0, octaveOffset: 1, isOctaveMatch: true })
    expect(octaveEquivalentCents(440, 440)).toEqual({ cents: 0, octaveOffset: 0, isOctaveMatch: true })
    const high = octaveEquivalentCents(midiToHz(93.19), 440)
    expect(high.cents).toBeCloseTo(19)
    expect(high.octaveOffset).toBe(2)
    expect(high.isOctaveMatch).toBe(true)
    const flat = octaveEquivalentCents(midiToHz(56.72), 440)
    expect(flat.cents).toBeCloseTo(-28)
    expect(flat.octaveOffset).toBe(-1)
    expect(flat.isOctaveMatch).toBe(false)
    expect(octaveEquivalentCents(midiToHz(76), 440).isOctaveMatch).toBe(false)
  })

  it('formats the chromatic scale and switches octave at C', () => {
    expect(Array.from({ length: 12 }, (_, key) => formatNoteName(60 + key, 'international'))).toEqual(
      ['C4', 'C♯4', 'D4', 'D♯4', 'E4', 'F4', 'F♯4', 'G4', 'G♯4', 'A4', 'B♭4', 'B4'],
    )
    expect([61, 70, 71].map(midi => formatNoteName(midi, 'german'))).toEqual(['C♯4', 'B4', 'H4'])
    expect(formatNoteName(72, 'german')).toBe('C5')
    expect(formatNoteName(0, 'international')).toBe('C-1')
    expect(formatNoteName(-1, 'german')).toBe('H-2')
    expect(formatNoteName(59.3, 'international')).toBe('B3')
  })

  it('transposes each scale to every pitch class and includes degrees below the root', () => {
    for (let root = 60; root < 72; root++) {
      expect(scaleNotesInRange(root, root + 12, root, 'major').map(midi => midi - root))
        .toEqual([0, 2, 4, 5, 7, 9, 11, 12])
      expect(scaleNotesInRange(root, root + 12, root, 'minor').map(midi => midi - root))
        .toEqual([0, 2, 3, 5, 7, 8, 10, 12])
      expect(scaleNotesInRange(root - 12, root, root, 'pentatonic').map(midi => midi - root + 12))
        .toEqual([0, 2, 4, 7, 9, 12])
      expect(isNoteInScale(root - 1, root, 'major')).toBe(true)
      expect(isNoteInScale(root - 1, root, 'pentatonic')).toBe(false)
    }
    expect(scaleNotesInRange(40, 42, 61, 'off')).toEqual([40, 41, 42])
  })
})
