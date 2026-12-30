import { describe, it, expect } from 'vitest'
import { padHarmonicLevels } from '../src/audio/padTimbre'
import { timbres } from '../src/audio/synth'
const rms = (values: number[]) => Math.sqrt(values.reduce((sum,v) => sum + v*v,0))
describe('continuous additive pad morph', () => {
  it.each(timbres)('keeps RMS steady while adding upper harmonics for %s', t => {
    const pure = padHarmonicLevels(60,0,t)
    expect(pure).toEqual([1,0,0,0,0,0])
    const full = padHarmonicLevels(60,1,t)
    expect(full[1] / full[0]).toBeGreaterThan(.5)
    expect(full[3]).toBeGreaterThan(.05)
    for (const x of [0,.25,.5,.75,1]) expect(rms(padHarmonicLevels(60,x,t))).toBeCloseTo(1)
  })
  it('adds audible harmonic cues to low bass without deleting its original fundamental', () => {
    const low = padHarmonicLevels(36,0,'sine')
    expect(low[0]).toBeGreaterThan(.9)
    expect(low[1]).toBeGreaterThan(.25)
    expect(low[2]).toBeGreaterThan(.2)
    expect(rms(low)).toBeCloseTo(1.16)
  })
})
