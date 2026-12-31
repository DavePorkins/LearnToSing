import { describe, expect, it } from 'vitest'
import { diatonicChords, formatChordLabel, identifyChord } from '../src/audio/chords'

describe('chords and music theory helpers', () => {
  it('returns all seven diatonic degrees and labels diminished chords using the selected notation', () => {
    const cMajor = diatonicChords(60, 'major')
    expect(cMajor.map(c => c.roman)).toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'])
    expect(cMajor.map(c => formatChordLabel(c, 'international', 'en'))).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'B°'])
    expect(cMajor.map(c => c.pitchClasses)).toEqual([
      [0, 4, 7], [2, 5, 9], [4, 7, 11], [5, 9, 0], [7, 11, 2], [9, 0, 4], [11, 2, 5],
    ])

    const aMinor = diatonicChords(57, 'minor')
    expect(aMinor.map(c => c.roman)).toEqual(['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'])
    expect(aMinor.map(c => formatChordLabel(c, 'german', 'de'))).toEqual(['Am', 'H°', 'C', 'Dm', 'Em', 'F', 'G'])
    expect(diatonicChords(67, 'major')[6].pitchClasses).toEqual([6, 9, 0])
  })

  it('identifies live fifths, octaves, major/minor triads, and inversions with B/H notation', () => {
    expect(identifyChord([48, 55], 'international', 'de')?.name).toBe('C5 · Quinte')
    expect(identifyChord([48, 60], 'international', 'de')?.name).toBe('C · Oktave')
    expect(identifyChord([48, 52, 55], 'international', 'de')?.name).toBe('C-Dur')
    expect(identifyChord([52, 55, 60], 'international', 'de')?.name).toBe('C-Dur / E')
    expect(identifyChord([57, 60, 64], 'international', 'en')?.name).toBe('A minor')
    expect(identifyChord([59, 62, 66], 'german', 'de')?.name).toBe('H-Moll')
    expect(identifyChord([59, 62, 66], 'international', 'de')?.name).toBe('B-Moll')
  })
})
