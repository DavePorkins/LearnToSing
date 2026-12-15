import { describe, expect, it } from 'vitest'
import { locale } from '../src/i18n'
import { defaultSettings } from '../src/storage/db'

describe('locale and musical notation', () => {
  it('defaults to German UI with international note names', () => {
    const language = locale(defaultSettings.language, defaultSettings.notation)
    expect(language.t.home).toBe('Resonanz-Finder')
    expect(language.note(70)).toBe('Bb4')
    expect(language.note(71)).toBe('B4')
  })

  it.each(['de', 'en'] as const)('uses the notation chosen independently of %s copy', language => {
    const intl = locale(language, 'international')
    const german = locale(language, 'german')
    expect(intl.t.home).toBe(german.t.home)
    expect([69, 70, 71, 72].map(intl.note)).toEqual(['A4', 'Bb4', 'B4', 'C5'])
    expect([69, 70, 71, 72].map(german.note)).toEqual(['A4', 'B4', 'H4', 'C5'])
  })

  it('localizes cents, octave direction, and number formatting', () => {
    const de = locale('de', 'german')
    const en = locale('en', 'international')
    expect(de.t.octaveMatch(-1)).toBe('−1 Oktave · Treffer!')
    expect(en.t.octaveMatch(2)).toBe('+2 octaves · Match!')
    expect(de.t.cents(-12)).toBe('−12 ct')
    expect(en.t.cents(12)).toBe('+12 ct')
    expect(de.number(261.6, 1)).toBe('261,6')
    expect(en.number(261.6, 1)).toBe('261.6')
  })
})