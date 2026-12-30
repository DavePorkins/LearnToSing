import { describe, it, expect } from 'vitest'
import { padFilterProfile, padHarmonicLevels } from '../src/audio/padTimbre'
import { timbres } from '../src/audio/synth'
const rms = (values: number[]) => Math.sqrt(values.reduce((sum,v) => sum + v*v,0))
describe('continuous additive pad morph', () => {
  it.each(timbres)('keeps RMS steady while adding upper harmonics for %s', t => {
    const pure = padHarmonicLevels(60,0,t)
    expect(pure).toEqual([1,0,0,0,0,0])
    const full = padHarmonicLevels(60,1,t)
    expect(full[1] / full[0]).toBeGreaterThan(.35)
    expect(full[3]).toBeGreaterThan(.05)
    for (const x of [0,.25,.5,.75,1]) expect(rms(padHarmonicLevels(60,x,t))).toBeCloseTo(1)
  })
  it('gives organ, warmPiano, softPad and sine distinct spectra on the pad', () => {
    const organ = padHarmonicLevels(60, 1, 'organ')
    const piano = padHarmonicLevels(60, 1, 'warmPiano')
    const pad = padHarmonicLevels(60, 1, 'softPad')
    const sine = padHarmonicLevels(60, 1, 'sine')
    expect(organ[3]).toBeGreaterThan(piano[3] * 1.5)
    expect(pad[2]).toBeGreaterThan(pad[1])
    expect(sine[1]).toBeLessThan(piano[1] * 0.7)
  })
  it('adds audible harmonic cues to low bass without deleting its original fundamental', () => {
    const low = padHarmonicLevels(36,0,'sine')
    expect(low[0]).toBeGreaterThan(.9)
    expect(low[1]).toBeGreaterThan(.25)
    expect(low[2]).toBeGreaterThan(.2)
    expect(rms(low)).toBeCloseTo(1.16)
  })
  it('smoothly opens filter cutoff, shimmer warmth and motion bloom without nasal resonance', () => {
    const leftStill = padFilterProfile(60, 0, 0, 'warmPiano')
    const rightStill = padFilterProfile(60, 1, 0, 'warmPiano')
    const leftMoving = padFilterProfile(60, 0.25, 0.85, 'warmPiano')
    expect(leftStill.shimmerGain).toBe(0)
    expect(rightStill.shimmerGain).toBeGreaterThan(0.15)
    expect(rightStill.cutoff / leftStill.cutoff).toBeGreaterThan(5)
    expect(leftMoving.cutoff).toBeGreaterThan(leftStill.cutoff * 2)
    expect(rightStill.q).toBeLessThanOrEqual(1.2)
    expect(leftMoving.q).toBeLessThanOrEqual(1.2)
    expect(leftMoving.motionLift).toBeGreaterThan(1.1)
  })
})
