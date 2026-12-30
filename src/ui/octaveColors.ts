import type { Palette } from '../storage/db'
import type { ResolvedMode } from './themes'

/**
 * Curated theme-cohesive pastel octave color families (octaves 1..7) for each palette.
 * Smoothly interpolated note-by-note so the right pitch rail and Piano keyboard share
 * one continuous, harmonious pastel gradient that always vibes with the active theme.
 */
interface Hsl { h: number; s: number; l: number }

const lightStops: Record<Palette, readonly Hsl[]> = {
  // Berry: indigo-plum → lavender → orchid → berry-rose → blush-peach → warm apricot → lilac
  berry: [
    { h: 266, s: 70, l: 88 },
    { h: 288, s: 72, l: 89 },
    { h: 316, s: 74, l: 89 },
    { h: 342, s: 78, l: 89 },
    { h: 12,  s: 82, l: 89 },
    { h: 34,  s: 84, l: 88 },
    { h: 298, s: 72, l: 89 },
  ],
  // Sky: twilight-indigo → periwinkle → cerulean → sky-aqua → seafoam → soft lavender → orchid
  sky: [
    { h: 244, s: 74, l: 88 },
    { h: 222, s: 80, l: 88 },
    { h: 202, s: 82, l: 87 },
    { h: 184, s: 72, l: 87 },
    { h: 162, s: 64, l: 87 },
    { h: 258, s: 72, l: 89 },
    { h: 282, s: 68, l: 89 },
  ],
  // Peach: rosewood-blush → coral-peach → apricot → honey-cream → sunlit-sage → warm rose → dusty lilac
  peach: [
    { h: 348, s: 72, l: 89 },
    { h: 14,  s: 84, l: 88 },
    { h: 30,  s: 88, l: 87 },
    { h: 46,  s: 86, l: 87 },
    { h: 126, s: 52, l: 88 },
    { h: 332, s: 70, l: 89 },
    { h: 22,  s: 78, l: 88 },
  ],
  // Mint: misty-cobalt → teal-sky → seafoam → fresh mint → soft lime-dew → aqua-mist → periwinkle
  mint: [
    { h: 206, s: 72, l: 88 },
    { h: 186, s: 72, l: 87 },
    { h: 166, s: 68, l: 86 },
    { h: 144, s: 62, l: 87 },
    { h: 98,  s: 58, l: 88 },
    { h: 196, s: 74, l: 88 },
    { h: 228, s: 68, l: 89 },
  ],
}

const darkStops: Record<Palette, readonly Hsl[]> = {
  // Berry Dark: deep plum → velvet amethyst → muted berry → dusty rose → warm fig → amber-plum → orchid
  berry: [
    { h: 268, s: 44, l: 25 },
    { h: 290, s: 46, l: 26 },
    { h: 318, s: 48, l: 26 },
    { h: 342, s: 50, l: 26 },
    { h: 10,  s: 46, l: 25 },
    { h: 30,  s: 44, l: 24 },
    { h: 298, s: 46, l: 26 },
  ],
  // Sky Dark: midnight indigo → royal navy → deep cerulean → twilight teal → pine-aqua → violet-blue → dusk orchid
  sky: [
    { h: 244, s: 46, l: 25 },
    { h: 222, s: 52, l: 25 },
    { h: 202, s: 54, l: 24 },
    { h: 184, s: 48, l: 23 },
    { h: 164, s: 42, l: 23 },
    { h: 258, s: 44, l: 25 },
    { h: 280, s: 42, l: 25 },
  ],
  // Peach Dark: deep terracotta → spiced coral → warm amber → golden ochre → olive-sage → rosewood → plum-clay
  peach: [
    { h: 350, s: 42, l: 25 },
    { h: 14,  s: 50, l: 25 },
    { h: 28,  s: 52, l: 24 },
    { h: 42,  s: 48, l: 24 },
    { h: 120, s: 32, l: 23 },
    { h: 332, s: 42, l: 25 },
    { h: 20,  s: 46, l: 24 },
  ],
  // Mint Dark: deep slate-blue → ocean teal → jade → emerald-moss → warm sage → mist-teal → dusk indigo
  mint: [
    { h: 206, s: 46, l: 24 },
    { h: 186, s: 48, l: 23 },
    { h: 166, s: 46, l: 23 },
    { h: 146, s: 42, l: 23 },
    { h: 106, s: 34, l: 23 },
    { h: 196, s: 46, l: 24 },
    { h: 226, s: 42, l: 25 },
  ],
}

function lerpHue(a: number, b: number, t: number) {
  let diff = ((b - a + 540) % 360) - 180
  if (diff < -180) diff += 360
  return (a + diff * t + 360) % 360
}

function sampleHsl(octaveFloat: number, palette: Palette, mode: ResolvedMode): Hsl {
  const stops = mode === 'light' ? lightStops[palette] : darkStops[palette]
  const clamped = Math.max(0, Math.min(stops.length - 1, octaveFloat - 1))
  const lo = Math.floor(clamped)
  const hi = Math.min(stops.length - 1, lo + 1)
  const t = clamped - lo
  const a = stops[lo]
  const b = stops[hi]
  return {
    h: lerpHue(a.h, b.h, t),
    s: a.s + (b.s - a.s) * t,
    l: a.l + (b.l - a.l) * t,
  }
}

/** Smooth continuous CSS key tint for any MIDI note on the Piano keyboard. */
export function midiKeyTint(midi: number, palette: Palette, mode: ResolvedMode): string {
  const c = sampleHsl(midi / 12 - 1, palette, mode)
  return `hsl(${c.h.toFixed(1)} ${c.s.toFixed(0)}% ${c.l.toFixed(0)}%)`
}

/** Slightly richer accent tint for the top edge of white keys. */
export function midiKeyTopTint(midi: number, palette: Palette, mode: ResolvedMode): string {
  const c = sampleHsl(midi / 12 - 1, palette, mode)
  const l = mode === 'light' ? Math.max(76, c.l - 6) : Math.min(36, c.l + 6)
  return `hsl(${c.h.toFixed(1)} ${Math.min(92, c.s + 6).toFixed(0)}% ${l.toFixed(0)}%)`
}

/** Smooth vertical canvas gradient linking the Spectrogram & right note rail to the Piano. */
export function buildOctaveGradient(
  context: CanvasRenderingContext2D,
  yTop: number,
  yBottom: number,
  minMidi: number,
  maxMidi: number,
  palette: Palette,
  mode: ResolvedMode,
  surface: 'canvas' | 'rail',
): CanvasGradient {
  const grad = context.createLinearGradient(0, yTop, 0, yBottom)
  const steps = 16
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps // 0 = top (maxMidi), 1 = bottom (minMidi)
    const midi = maxMidi - frac * (maxMidi - minMidi)
    const c = sampleHsl(midi / 12 - 1, palette, mode)
    if (surface === 'rail') {
      const alpha = mode === 'light' ? 0.50 : 0.44
      const l = mode === 'light' ? Math.max(74, c.l - 8) : Math.min(44, c.l + 14)
      grad.addColorStop(frac, `hsla(${c.h.toFixed(1)}, ${Math.min(90, c.s + 8).toFixed(0)}%, ${l.toFixed(0)}%, ${alpha})`)
    } else {
      const alpha = mode === 'light' ? 0.22 : 0.14
      const l = mode === 'light' ? Math.max(76, c.l - 6) : Math.min(42, c.l + 12)
      grad.addColorStop(frac, `hsla(${c.h.toFixed(1)}, ${c.s.toFixed(0)}%, ${l.toFixed(0)}%, ${alpha})`)
    }
  }
  return grad
}
