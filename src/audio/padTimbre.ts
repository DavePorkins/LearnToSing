import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/**
 * Pure, phase-locked harmonic spectra matching Piano/Pad/Organ/Sine keyboard instruments.
 * Trackpad and keyboard share the same clean musical voice — X only adds a gentle warmth/brightness tilt.
 */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .24, .065, .016, .005, .002],
  softPad: [1, .06, .14, .015, .008, .002],
  organ: [1, .50, .34, .25, .10, .05],
  sine: [1, 0, 0, 0, 0, 0],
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
  if (timbre === 'sine') return [1, 0, 0, 0, 0, 0]
  // Gentle warmth-to-clarity blend around the keyboard voice (never shrill or brassy).
  const tilt = 0.55 + 0.60 * x
  const bass = Math.max(0, Math.min(1, (54 - midi) / 18))
  const lowCue = [0, .18, .09, .02, 0, 0]
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * tilt + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .14 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Smooth low-pass color tilt around the natural keyboard tone (no nasal buzz or trumpet glare). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.55 : timbre === 'sine' ? 1.2 : timbre === 'softPad' ? 0.72 : 0.92
  const multiplier = (1.6 + 5.2 * (x ** 1.35) + 1.8 * m) * timbreScale
  const cutoff = Math.max(260, Math.min(7200, f0 * multiplier))
  const q = 0.52 + 0.06 * x + 0.06 * m
  const shimmerGain = 0
  const motionLift = 1 + 0.06 * m
  return { cutoff, q, shimmerGain, motionLift }
}
