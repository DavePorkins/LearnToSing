import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/** Six sine partials, equalized by RMS. Left is pure velvet; right blooms into warm harmonic sheen. */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .64, .42, .22, .11, .055],
  softPad: [1, .52, .34, .20, .10, .050],
  organ: [1, .70, .52, .26, .14, .070],
  sine: [1, .50, .30, .16, .08, .040],
}

export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0))
}

export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  const bass = Math.max(0, Math.min(1, (57 - midi) / 21))
  const lowCue = [0, .28, .22, .13, .07, .04]
  // Left is a pure fundamental above the bass range; right blooms with warm,
  // clean overtones without harsh buzz or fake chord intervals.
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** 1.1) * (1 + (1 - .45 * bass) * Math.min(i, 3) * 0.35) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .16 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Smooth musical low-pass & warm octave-shimmer profile (never nasal or buzzy). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.2 : timbre === 'sine' ? 0.9 : timbre === 'softPad' ? 0.95 : 1.08
  const multiplier = (1.5 + 8.5 * (x ** 1.45) + 4.2 * m) * timbreScale
  const cutoff = Math.max(240, Math.min(9000, f0 * multiplier))
  // Gentle, silky filter slope (Q <= 1.15) — warm & vocal, never resonant/nasal trumpet.
  const q = 0.6 + 0.25 * x + 0.3 * m
  // Soft, clean sine octave shimmer (+2.5 ct chorus warmth) fades in gently on the right side.
  const shimmerBase = timbre === 'sine' ? 0.14 : timbre === 'softPad' ? 0.24 : 0.22
  const shimmerGain = shimmerBase * Math.max(0, (x - 0.2) / 0.8) ** 1.35 + 0.08 * m * (0.2 + 0.8 * x)
  // Subtle tactile presence lift when gliding across the pad.
  const motionLift = 1 + 0.16 * m
  return { cutoff, q, shimmerGain, motionLift }
}
