import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/**
 * Clean, warm harmonic spectra matching the Piano/Pad/Organ/Sine keyboard instruments.
 * At center (x = 0.5) the Synth Pad sounds like the keyboard instrument itself;
 * left softens toward pure velvet, right gently opens brightness — never harsh or nasal.
 */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .44, .24, .10, .045, .02],
  softPad: [1, .34, .24, .11, .055, .025],
  organ: [1, .62, .44, .28, .15, .08],
  sine: [1, .20, .08, .03, .012, .005],
}

export const padPartialMultipliers: Record<Timbre, readonly number[]> = {
  warmPiano: [1, 2.0014, 3.0042, 4.0085, 5.014, 6.021],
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
  // Gentle, musical morph: pure fundamental at x = 0, warm keyboard-like balance at x = 0.5,
  // clean open overtones at x = 1 without harsh buzz.
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** 0.95) * (1 + (1 - .5 * bass) * Math.min(i, 2) * 0.25) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .14 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Gentle, silky low-pass filter centered on the natural instrument sound (x = 0.5 = neutral). */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.55 : timbre === 'sine' ? 0.85 : timbre === 'softPad' ? 0.88 : 1.1
  // Smooth warm tilt: mellow felt on left (1.8x f0), natural keyboard in center (~4.5x f0), bright open on right (~9x f0).
  const multiplier = (1.8 + 7.2 * (x ** 1.35) + 2.4 * m) * timbreScale
  const cutoff = Math.max(260, Math.min(9500, f0 * multiplier))
  const q = 0.55 + 0.15 * x + 0.15 * m
  // Only softPad adds a whisper-soft +3.5 ct unison chorus warmth; Piano/Organ/Sine stay crystal-pure!
  const shimmerGain = timbre === 'softPad' ? 0.18 * (0.3 + 0.7 * x) : 0
  const motionLift = 1 + 0.09 * m
  return { cutoff, q, shimmerGain, motionLift }
}
