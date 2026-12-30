import { describe, it, expect } from 'vitest'
import { padFilterProfile, padHarmonicLevels } from '../src/audio/padTimbre'
import { timbres } from '../src/audio/synth'
const rms = (values: number[]) => Math.sqrt(values.reduce((sum,v) => sum + v*v,0))
describe('continuous additive pad morph', () => {
  it.each(timbres)('keeps RMS steady while adding upper harmonics for %s', t => {
    const pure = padHarmonicLevels(60, 0, t)
    expect(pure).toEqual([1, 0, 0, 0, 0, 0])
    const full = padHarmonicLevels(60, 1, t)
    if (t === 'sine') expect(full[1] / full[0]).toBeLessThan(0.1)
    else expect(full[1] / full[0]).toBeGreaterThan(0.1)
    for (const x of [0, 0.25, 0.5, 0.75, 1]) expect(rms(padHarmonicLevels(60, x, t))).toBeCloseTo(1)
  })
  it('gives organ, warmPiano, softPad and sine distinct spectra on the pad', () => {
    const organ = padHarmonicLevels(60, 1, 'organ')
    const piano = padHarmonicLevels(60, 1, 'warmPiano')
    const pad = padHarmonicLevels(60, 1, 'softPad')
    const sine = padHarmonicLevels(60, 1, 'sine')
    expect(organ[3]).toBeGreaterThan(piano[3] * 3)
    expect(pad[2] / pad[1]).toBeGreaterThan(piano[2] / piano[1] * 2)
    expect(sine[1]).toBeLessThan(piano[1] * 0.3)
  })
  it('adds audible harmonic cues to low warmPiano bass while keeping sine pure', () => {
    const lowPiano = padHarmonicLevels(36, 0, 'warmPiano')
    expect(lowPiano[0]).toBeGreaterThan(0.9)
    expect(lowPiano[1]).toBeGreaterThan(0.15)
    expect(lowPiano[2]).toBeGreaterThan(0.08)
    expect(rms(lowPiano)).toBeCloseTo(1.14)
    expect(padHarmonicLevels(36, 0, 'sine')).toEqual([1, 0, 0, 0, 0, 0])
  })
  it('gently opens filter cutoff and motion lift around a clean neutral center without nasal resonance or shimmer beating', () => {
    const leftStill = padFilterProfile(60, 0, 0, 'warmPiano')
    const rightStill = padFilterProfile(60, 1, 0, 'warmPiano')
    const leftMoving = padFilterProfile(60, 0.25, 0.85, 'warmPiano')
    expect(leftStill.shimmerGain).toBe(0)
    expect(padFilterProfile(60, 1, 0, 'softPad').shimmerGain).toBe(0)
    expect(rightStill.cutoff / leftStill.cutoff).toBeGreaterThan(4)
    expect(leftMoving.cutoff).toBeGreaterThan(leftStill.cutoff * 1.8)
    expect(rightStill.q).toBeLessThanOrEqual(1.0)
    expect(leftMoving.q).toBeLessThanOrEqual(1.0)
    expect(leftMoving.motionLift).toBeGreaterThan(1.05)
  })
})
