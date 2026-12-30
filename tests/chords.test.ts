import { describe, expect, it } from 'vitest'
import { diatonicChords, formatChordLabel, identifyChord } from '../src/audio/chords'

describe('chords and music theory helpers', () => {
  it('returns I, IV, V, vi for C major and i, iv, v, III for A minor', () => {
    const cMajor = diatonicChords(60, 'major')
    expect(cMajor.map(c => c.roman)).toEqual(['I', 'IV', 'V', 'vi'])
    expect(cMajor.map(c => formatChordLabel(c, 'international', 'de'))).toEqual(['C-Dur', 'F-Dur', 'G-Dur', 'A-Moll'])
    expect(cMajor[0].pitchClasses).toEqual([0, 4, 7])
    expect(cMajor[1].pitchClasses).toEqual([5, 9, 0])
    expect(cMajor[2].pitchClasses).toEqual([7, 11, 2])
    expect(cMajor[3].pitchClasses).toEqual([9, 0, 4])

    const aMinor = diatonicChords(57, 'minor')
    expect(aMinor.map(c => c.roman)).toEqual(['i', 'iv', 'v', 'III'])
    expect(aMinor.map(c => formatChordLabel(c, 'german', 'de'))).toEqual(['A-Moll', 'D-Moll', 'E-Moll', 'C-Dur'])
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
