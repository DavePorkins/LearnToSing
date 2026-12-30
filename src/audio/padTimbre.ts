import type { Timbre } from './synth'
/** Six sine partials, equalized by RMS. A modest bass harmonic cue helps tiny speakers. */
const rich: Record<Timbre, readonly number[]> = {
  warmPiano: [1, .40, .25, .085, .042, .022],
  softPad: [1, .31, .19, .13, .060, .030],
  organ: [1, .38, .36, .12, .080, .035],
  sine: [1, .27, .16, .08, .045, .023],
}
export function normalizeMorph(morph: number) {
  return Math.max(0, Math.min(1, Number.isFinite(morph) ? morph : 0))
}
export function padHarmonicLevels(midi: number, morph: number, timbre: Timbre): number[] {
  const x = normalizeMorph(morph)
  const bass = Math.max(0, Math.min(1, (57 - midi) / 21))
  const lowCue = [0, .26, .21, .13, .07, .04]
  // Left is a pure fundamental above the bass range; right is a rounded
  // fundamental-rich timbre, not a second note or an automatic chord.
  const partials = rich[timbre].map((amp, i) => i === 0 ? 1 : amp * x * (1 + (1 - .55 * bass) * Math.min(i, 3)) + lowCue[i] * bass)
  const rms = Math.sqrt(partials.reduce((sum, amp) => sum + amp * amp, 0))
  const registerBoost = 1 + .16*bass
  return partials.map(amp => amp * registerBoost / rms)
}
