import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/** Distinct 6-partial harmonic spectra per instrument so Piano, Pad, Organ & Sine truly sound different on the Synth Pad. */
const rich: Record<Timbre, readonly number[]> = {
  // Warm piano: strong 2nd & 3rd partials, balanced decay up to 6th.
  warmPiano: [1, .68, .44, .22, .12, .06],
  // Soft string/choir pad: velvety mellow odd-warm body, gentle upper sheen.
  softPad: [1, .36, .48, .18, .22, .09],
  // Drawbar organ (paired with multipliers [1, 2, 3, 4, 6, 8]): bold cathedral/Hammond registration.
  organ: [1, .82, .68, .54, .34, .22],
  // Pure crystalline tuning-fork / glass bell.
  sine: [1, .28, .14, .06, .03, .015],
}

export const padPartialMultipliers: Record<Timbre, readonly number[]> = {
  warmPiano: [1, 2.0014, 3.0042, 4.0085, 5.014, 6.021],
  softPad: [1, 2, 3, 4, 5, 6],
  organ: [1, 2, 3, 4, 6, 8],
  sine: [1, 2, 3, 4, 5, 6],
}

export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0))
}

export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  const bass = Math.max(0, Math.min(1, (57 - midi) / 21))
  const lowCue = [0, .28, .22, .13, .07, .04]
  // Left stays pure at x=0 (smooth transition from pure fundamental to each instrument's signature voice).
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** (timbre === 'organ' ? 0.72 : 1.05)) * (1 + (1 - .45 * bass) * Math.min(i, 3) * 0.35) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .16 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Smooth musical low-pass & instrument-tailored companion profile (never nasal or buzzy). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.65 : timbre === 'sine' ? 0.72 : timbre === 'softPad' ? 0.82 : 1.15
  const multiplier = (1.5 + 8.5 * (x ** 1.35) + 4.2 * m) * timbreScale
  const cutoff = Math.max(240, Math.min(11000, f0 * multiplier))
  const q = 0.6 + (timbre === 'softPad' ? 0.35 : 0.2) * x + 0.25 * m
  // Companion oscillator character: SoftPad = lush detuned unison chorus (+5 ct), Organ = crisp 2' upper octave,
  // Piano = warm octave bloom, Sine = pure minimal shimmer.
  const shimmerBase = timbre === 'softPad' ? 0.42 : timbre === 'organ' ? 0.30 : timbre === 'warmPiano' ? 0.22 : 0.08
  const shimmerGain = shimmerBase * Math.max(0, (x - (timbre === 'softPad' ? 0.05 : 0.18)) / (timbre === 'softPad' ? 0.95 : 0.82)) ** 1.2
    + 0.08 * m * (0.2 + 0.8 * x)
  const motionLift = 1 + 0.16 * m
  return { cutoff, q, shimmerGain, motionLift }
}
