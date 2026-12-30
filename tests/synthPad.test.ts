import { describe, expect, it } from 'vitest'
import { padPoint, padMixLevel } from '../src/ui/useSynthPad'

describe('synth pad mapping', () => {
  const plot = { left: 10, tip: 310, top: 20, bottom: 620 }
  const pitch = { min: 48, max: 72 }
  it('maps up to higher fractional pitches and right to louder notes', () => {
    expect(padPoint(160, 320, plot, pitch)).toMatchObject({ midi: 60, level: 0.74 })
    expect(padPoint(235, 308, plot, pitch).midi).toBeCloseTo(60.48)
    expect(padPoint(235, 320, plot, pitch).level).toBeGreaterThan(0.74)
  })
  it('clamps a captured finger outside the playing area', () => {
    expect(padPoint(-100, 800, plot, pitch)).toMatchObject({ midi: 48, level: 0.48 })
    expect(padPoint(500, -100, plot, pitch)).toMatchObject({ midi: 72, level: 1 })
  })
  it('leaves solo notes unchanged but reduces simultaneous voice gain to retain chord headroom', () => {
    expect(padMixLevel(1, 1)).toBe(1)
    expect(padMixLevel(1, 4)).toBe(.5)
    expect(padMixLevel(.48, 4)).toBe(.24)
    expect(padMixLevel(1, 8)).toBeLessThan(.36)
  })

})
