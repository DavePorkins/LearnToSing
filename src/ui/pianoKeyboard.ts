import type { Language } from '../i18n'

// Each octave is indexed by semitone, from C through B.
const lower = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM']
const upper = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU']
const twoOctaves = [...lower, ...upper]

export function pianoKeyboardOffset(code: string, octaveCount: number) {
  const offset = (octaveCount === 2 ? twoOctaves : lower).indexOf(code)
  return offset < 0 ? undefined : offset
}

export function pianoKeyboardLabel(offset: number, language: Language) {
  const code = twoOctaves[offset]
  if (!code) return undefined
  if (language === 'de' && code === 'KeyZ') return 'Y'
  if (language === 'de' && code === 'KeyY') return 'Z'
  return code.replace(/^(Key|Digit)/, '')
}
