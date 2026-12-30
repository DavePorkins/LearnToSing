import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/**
 * Pure, phase-locked harmonic spectra matching Piano/Pad/Organ/Sine keyboard instruments.
 * Zero artificial detuning or beating on single notes — real physical beating happens
 * only when you intentionally combine two notes.
 */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .42, .22, .09, .04, .018],
  softPad: [1, .32, .24, .10, .05, .022],
  organ: [1, .60, .42, .26, .14, .07],
  sine: [1, .20, .08, .03, .012, .005],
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
  const lowCue = [0, .24, .18, .09, .04, .02]
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** 0.95) * (1 + (1 - .5 * bass) * Math.min(i, 2) * 0.25) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .14 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Smooth low-pass color tilt around the natural keyboard tone (x = 0.5 = neutral). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.55 : timbre === 'sine' ? 0.85 : timbre === 'softPad' ? 0.88 : 1.1
  const multiplier = (1.8 + 7.2 * (x ** 1.35) + 2.4 * m) * timbreScale
  const cutoff = Math.max(260, Math.min(9500, f0 * multiplier))
  const q = 0.55 + 0.12 * x + 0.12 * m
  const shimmerGain = 0
  const motionLift = 1 + 0.08 * m
  return { cutoff, q, shimmerGain, motionLift }
}
