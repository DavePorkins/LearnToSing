import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/**
 * Pure, phase-locked harmonic spectra matching Piano/Pad/Organ/Sine keyboard instruments.
 * Zero artificial detuning or brassy upper-partial boost — clean, distinct, warm voices.
 */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .30, .10, .035, .012, .004],
  softPad: [1, .12, .18, .035, .022, .006],
  organ: [1, .52, .34, .24, .12, .06],
  sine: [1, .06, .018, .006, .002, .001],
}

// Exact integer harmonic ratios eliminate single-note beating ("Wummern").
export const padPartialMultipliers: Record<Timbre, readonly number[]> = {
  warmPiano: [1, 2, 3, 4, 5, 6],
  softPad: [1, 2, 3, 4, 5, 6],
  organ: [1, 2, 3, 4, 6, 8],
  sine: [1, 2, 3, 4, 5, 6],
}

export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0.5))
}

export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  const bass = timbre === 'sine' ? 0 : Math.max(0, Math.min(1, (57 - midi) / 21))
  const lowCue = [0, .18, .10, .03, .01, 0]
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** 1.05) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .14 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Smooth low-pass color tilt around the natural keyboard tone (no brassy buzz at right edge). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.45 : timbre === 'sine' ? 0.72 : timbre === 'softPad' ? 0.74 : 0.88
  const multiplier = (1.5 + 6.4 * (x ** 1.4) + 2.2 * m) * timbreScale
  const cutoff = Math.max(240, Math.min(8200, f0 * multiplier))
  const q = 0.52 + 0.08 * x + 0.08 * m
  const shimmerGain = 0
  const motionLift = 1 + 0.08 * m
  return { cutoff, q, shimmerGain, motionLift }
}
