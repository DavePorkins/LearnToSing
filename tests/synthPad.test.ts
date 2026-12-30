import { describe, expect, it } from 'vitest'
import { magneticSnapMidi, padPoint, padMixLevel } from '../src/ui/useSynthPad'

describe('synth pad mapping', () => {
  const plot = { left: 10, tip: 310, top: 20, bottom: 620 }
  const pitch = { min: 48, max: 72 }
  it('maps up to higher fractional pitches and right to richer harmonic texture', () => {
    expect(padPoint(160, 320, plot, pitch)).toMatchObject({ midi: 60, level: 0.9, morph: 0.5 })
    expect(padPoint(235, 308, plot, pitch).midi).toBeCloseTo(60.48)
    expect(padPoint(235, 320, plot, pitch).morph).toBeGreaterThan(0.5)
  })
  it('gently pulls nearby touches toward exact semitones while preserving fine micro-Hz tuning when zoomed in', () => {
    expect(Math.abs(magneticSnapMidi(60.05, 36) - 60)).toBeLessThan(0.015)
    expect(magneticSnapMidi(60.45, 36)).toBe(60.45)
    expect(magneticSnapMidi(60.06, 4)).toBe(60.06)
  })
  it('clamps a captured finger outside the playing area', () => {
    expect(padPoint(-100, 800, plot, pitch)).toMatchObject({ midi: 48, level: 0.9, morph: 0 })
    expect(padPoint(500, -100, plot, pitch)).toMatchObject({ midi: 72, level: 0.9, morph: 1 })
  })
  it('leaves solo notes unchanged but reduces simultaneous voice gain to retain chord headroom', () => {
    expect(padMixLevel(1, 1)).toBe(1)
    expect(padMixLevel(1, 4)).toBe(.5)
    expect(padMixLevel(.48, 4)).toBe(.24)
    expect(padMixLevel(1, 8)).toBeLessThan(.36)
  })

})
