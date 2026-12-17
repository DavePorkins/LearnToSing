import { describe, expect, it } from 'vitest'
import { locale } from '../src/i18n'
import { defaultSettings } from '../src/storage/db'
import { themes, themeSpectrum } from '../src/ui/themes'

describe('locale and musical notation', () => {
  it('defaults to German UI with international note names', () => {
    const language = locale(defaultSettings.language, defaultSettings.notation)
    expect(language.t.studio).toBe('Studio')
    expect(language.note(70)).toBe('B♭4')
    expect(language.note(71)).toBe('B4')
  })

  it.each(['de', 'en'] as const)('uses the notation chosen independently of %s copy', language => {
    const intl = locale(language, 'international')
    const german = locale(language, 'german')
    expect(intl.t.progress).toBe(german.t.progress)
    expect([69, 70, 71, 72].map(intl.note)).toEqual(['A4', 'B♭4', 'B4', 'C5'])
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

  it('defaults to Berry Dark and provides matching light and dark tokens for every localized palette', () => {
    expect(defaultSettings).toMatchObject({ palette: 'berry', colorMode: 'dark', timbre: 'warmPiano' })
    const de = locale('de', 'german').t
    const en = locale('en', 'international').t
    expect(de.tapMic).toBe('Tippen zum Starten')
    expect(en.tapMic).toBe('Tap to start mic')
    expect(de.progress).toBe('Routine')
    expect(en.progress).toBe('Routine')
    expect([de.app, en.app]).toEqual(['Learn2Sing', 'Learn2Sing'])
    expect(Object.keys(en.palettes)).toEqual(Object.keys(themes))
    expect(Object.keys(de.trainerModes)).toEqual(Object.keys(en.trainerModes))
    expect(de.warmupItems).toHaveLength(5)
    expect(en.warmupItems).toHaveLength(5)
    expect(Object.keys(de.filters)).toEqual(['off', 'speaker', 'aec', 'nlms'])
    for (const { light, dark } of Object.values(themes)) {
      expect(Object.keys(dark)).toEqual(Object.keys(light))
      expect(dark.bg).not.toBe(light.bg)
    }
    const berry = themes.berry.light
    expect(themeSpectrum('berry', 'light').match(/radial-gradient/g)).toHaveLength(3)
    for (const token of ['panel', 'trace', 'highlight', 'lilac'] as const) {
      expect(themeSpectrum('berry', 'light')).toContain(berry[token])
    }
  })
})
