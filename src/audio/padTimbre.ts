import { midiToHz } from './pitchMath'
import type { Timbre } from './synth'

/** Six sine partials, equalized by RMS. Left is pure velvet; right blooms with rich harmonic body. */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .68, .48, .28, .17, .11],
  softPad: [1, .56, .38, .26, .16, .10],
  organ: [1, .76, .62, .34, .22, .14],
  sine: [1, .52, .34, .20, .12, .07],
}

export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0))
}

export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  const bass = Math.max(0, Math.min(1, (57 - midi) / 21))
  const lowCue = [0, .28, .22, .13, .07, .04]
  // Left is a pure fundamental above the bass range; right is a dramatically brighter,
  // resonant harmonic timbre without introducing fake chord intervals.
  const partials = rich[timbre].map((amp, i) => i === 0
    ? 1
    : amp * (x ** 1.15) * (1 + (1 - .45 * bass) * Math.min(i, 3) * 0.45) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .16 * bass
  return partials.map(amp => amp * registerBoost / rms)
}

/** Resonant low-pass filter target for expressive left-to-right morph + finger motion bloom. */
export function padFilterProfile(midi: number, morph: number, motion = 0, timbre: Timbre = 'warmPiano') {
  const x = normalizeMorph(morph)
  const m = normalizeMorph(motion)
  const f0 = midiToHz(midi)
  const timbreScale = timbre === 'organ' ? 1.25 : timbre === 'sine' ? 0.85 : timbre === 'softPad' ? 0.95 : 1.1
  const multiplier = (1.6 + 11.5 * (x ** 1.55) + 6.0 * m) * timbreScale
  const cutoff = Math.max(260, Math.min(10500, f0 * multiplier))
  const q = 0.65 + 2.9 * Math.sin(Math.min(1, x * 1.15) * Math.PI * 0.72) + 2.1 * m
  // Rich sawtooth companion fades in smoothly across the pad width & during expressive glides.
  const sawBase = timbre === 'sine' ? 0.24 : timbre === 'softPad' ? 0.34 : 0.44
  const sawGain = sawBase * Math.max(0, (x - 0.12) / 0.88) ** 1.3 + 0.14 * m * (0.25 + 0.75 * x)
  // Subtle dynamic bow/breath presence lift when sliding.
  const motionLift = 1 + 0.24 * m
  return { cutoff, q, sawGain, motionLift }
}
