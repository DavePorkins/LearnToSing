import { describe, expect, it } from 'vitest'
import { pickNearestSample } from '../src/audio/pianoSampler'

describe('Yamaha C5 Salamander piano sampler selection', () => {
  const bank = [36, 42, 48, 54, 60, 66, 72, 78, 84, 96].map(rootMidi => ({ rootMidi }))

  it('picks the closest recorded piano sample within 3 semitones across C2–C7', () => {
    expect(pickNearestSample(60, bank)?.rootMidi).toBe(60)
    expect(pickNearestSample(62.4, bank)?.rootMidi).toBe(60)
    expect(pickNearestSample(63.6, bank)?.rootMidi).toBe(66)
    expect(pickNearestSample(49, bank)?.rootMidi).toBe(48)
    expect(pickNearestSample(28, bank)?.rootMidi).toBe(36)
    expect(pickNearestSample(100, bank)?.rootMidi).toBe(96)
  })

  it('returns undefined when no samples have loaded yet', () => {
    expect(pickNearestSample(60, [])).toBeUndefined()
  })

})
