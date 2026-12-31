import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/**
 * Smooth, non-scratchy harmonic spectra for the Synth Pad.
 * Zero motion filter-whipping ("record scratching") and zero in-phase buzz.
 */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .22, .055, .014, .004, 0],
  softPad: [0.74, 0.31, 0.23, .18, .07, .018],
  organ: [1, .44, .28, .18, .08, .03],
  sine: [1, 0, 0, 0, 0, 0],
  oud: [1, .51, .28, .21, .1, .05],
}

// Exact integer harmonic ratios eliminate single-note beating ("Wummern").
export const padPartialMultipliers: Record<Timbre, readonly number[]> = {
  warmPiano: [1, 2, 3, 4, 5, 6],
  softPad: [1, 2 ** (-3.5 / 1200), 2 ** (3.5 / 1200), 2, 3, 4],
  organ: [1, 2, 3, 4, 6, 8],
  sine: [1, 2, 3, 4, 5, 6],
  oud: [1, 2, 3, 4, 5, 6],
}

export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0.5))
}

export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  if (timbre === 'sine') return [1, 0, 0, 0, 0, 0]
  // Gentle warmth-to-clarity tilt across X without harsh brassiness.
  const tilt = 0.58 + 0.56 * x
  const bass = Math.max(0, Math.min(1, (54 - midi) / 18))
  const lowCue = [0, .18, .09, .02, 0, 0]
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * tilt + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .14 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Steady, silky low-pass timbre color across X (motion stays subtle so sliding never sounds like record scratching). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.55 : timbre === 'sine' ? 1.2 : timbre === 'softPad' ? 0.78 : 0.96
  const multiplier = (1.6 + 5.0 * (x ** 1.35) + 0.45 * m) * timbreScale
  const cutoff = Math.max(260, Math.min(7200, f0 * multiplier))
  const q = 0.52 + 0.05 * x
  const shimmerGain = 0
  const motionLift = 1 + 0.02 * m
  return { cutoff, q, shimmerGain, motionLift }
}
