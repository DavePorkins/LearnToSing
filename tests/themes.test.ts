import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../src/storage/db'
import { resolveColorMode } from '../src/ui/themes'

describe('color mode', () => {
  it('defaults to Auto and uses the system preference across time boundaries', () => {
    expect(defaultSettings.colorMode).toBe('auto')
    expect(resolveColorMode('auto', true, false, 12)).toBe('dark')
    expect(resolveColorMode('auto', false, true, 23)).toBe('light')
  })

  it.each([[0, 'dark'], [6, 'dark'], [7, 'light'], [19, 'light'], [20, 'dark']] as const)(
    'falls back to the local hour %i if both preferences are absent',
    (hour, expected) => expect(resolveColorMode('auto', false, false, hour)).toBe(expected),
  )

  it('honors explicit choices', () => {
    expect(resolveColorMode('light', true, false, 23)).toBe('light')
    expect(resolveColorMode('dark', false, true, 12)).toBe('dark')
  })
})
