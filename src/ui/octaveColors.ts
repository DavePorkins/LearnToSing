import type { ResolvedMode } from './themes'

/**
 * Harmonious pastel octave palette shared between the Spectrogram note rail
 * and the Piano keyboard so you can see at a glance which octave you're in.
 */
const octaveHues = [
  { h: 258, sLight: 72, lLight: 93, sDark: 42, lDark: 24 }, // Oct 1: lavender-indigo
  { h: 224, sLight: 76, lLight: 92, sDark: 44, lDark: 24 }, // Oct 2: periwinkle-blue
  { h: 194, sLight: 74, lLight: 91, sDark: 44, lDark: 23 }, // Oct 3: misty sky-aqua
  { h: 156, sLight: 60, lLight: 91, sDark: 38, lDark: 23 }, // Oct 4: pastel mint-seafoam
  { h: 38,  sLight: 82, lLight: 92, sDark: 42, lDark: 24 }, // Oct 5: buttercream-peach
  { h: 344, sLight: 74, lLight: 93, sDark: 42, lDark: 24 }, // Oct 6: soft rose-blush
  { h: 294, sLight: 66, lLight: 93, sDark: 40, lDark: 24 }, // Oct 7: dreamy orchid-lilac
] as const

function octaveEntry(octave: number) {
  const clamped = Math.max(1, Math.min(7, Math.round(octave)))
  return octaveHues[clamped - 1]
}

/** Subtle CSS tint for white piano keys in a given octave. */
export function octaveKeyTint(octave: number, mode: ResolvedMode): string {
  const c = octaveEntry(octave)
  return mode === 'light'
    ? `hsl(${c.h} ${c.sLight}% ${c.lLight}%)`
    : `hsl(${c.h} ${c.sDark}% ${c.lDark}%)`
}

/** Slightly deeper pastel accent for the top strip of each octave / canvas bands. */
export function octaveBandTint(octave: number, mode: ResolvedMode): string {
  const c = octaveEntry(octave)
  return mode === 'light'
    ? `hsla(${c.h}, ${c.sLight}%, 74%, 0.20)`
    : `hsla(${c.h}, ${c.sDark + 12}%, 52%, 0.10)`
}

/** Right note-rail subtle color band linking each octave to the keyboard below. */
export function octaveRailTint(octave: number, mode: ResolvedMode): string {
  const c = octaveEntry(octave)
  return mode === 'light'
    ? `hsla(${c.h}, ${c.sLight}%, 76%, 0.34)`
    : `hsla(${c.h}, ${c.sDark + 14}%, 48%, 0.24)`
}
