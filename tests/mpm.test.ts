import { describe, expect, it } from 'vitest'
import { ContinuousPitchDetector, MpmDetector, OctaveStability } from '../src/audio/mpm'
import { centsBetween } from '../src/audio/pitchMath'

function signal(rate: number, frequency: number, partials: number[], noise = 0, dc = 0) {
  let seed = 0x8954
  return Float32Array.from({ length: Math.ceil(rate * 0.064) }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const harmonic = partials.reduce((sum, amplitude, n) =>
      sum + amplitude * Math.sin(2 * Math.PI * frequency * (n + 1) * i / rate + n * 0.35), 0)
    return harmonic + (seed / 0xffffffff * 2 - 1) * noise + dc
  })
}

describe.each([12000, 48000])('MPM at %i samples/second', rate => {
  const detector = new MpmDetector(rate)

  it.each([82, 220, 440, 523])('tracks a %i Hz sine', hz => {
    const { frequency, clarity, rms, peak } = detector.detect(signal(rate, hz, [0.35]))
    expect(Math.abs(centsBetween(frequency, hz))).toBeLessThan(3)
    expect(clarity).toBeGreaterThan(0.99)
    expect(rms).toBeCloseTo(0.35 / Math.SQRT2, 2)
    expect(peak).toBeCloseTo(0.35, 3)
  })

  it.each([82, 220, 440, 523])('finds the fundamental of a %i Hz tone with a stronger second harmonic', hz => {
    const { frequency, clarity } = detector.detect(signal(rate, hz, [0.14, 0.37, 0.12, 0.07, 0.04]))
    expect(Math.abs(centsBetween(frequency, hz))).toBeLessThan(3)
    expect(clarity).toBeGreaterThan(0.95)
  })

  it.each([82, 220, 440, 523])('tracks a quiet %i Hz hum with light noise and DC offset', hz => {
    const { frequency, clarity, rms } = detector.detect(signal(rate, hz, [0.003, 0.0012, 0.0007], 0.0003, 0.0004))
    expect(Math.abs(centsBetween(frequency, hz))).toBeLessThan(8)
    expect(clarity).toBeGreaterThan(0.93)
    expect(rms).toBeLessThan(0.004)
  })

  it('clears the reusable output on silence, DC and unpitched noise', () => {
    const out = { frequency: 1, clarity: 1, rms: 1, peak: 1 }
    detector.detect(signal(rate, 220, [0.3]), out)
    expect(out.frequency).toBeGreaterThan(0)
    expect(detector.detect(new Float32Array(rate / 10), out)).toBe(out)
    expect(out).toEqual({ frequency: 0, clarity: 0, rms: 0, peak: 0 })
    expect(detector.detect(signal(rate, 0, [], 0, 0.05)).frequency).toBe(0)
    expect(detector.detect(signal(rate, 0, [], 0.1)).frequency).toBe(0)
    expect(detector.detect(new Float32Array(0))).toEqual({ frequency: 0, clarity: 0, rms: 0, peak: 0 })
  })

  it('supports a custom range and clarity requirement', () => {
    const custom = new MpmDetector(rate, { minHz: 150, maxHz: 600, clarityThreshold: 0.99 })
    expect(custom.detect(signal(rate, 82, [0.35])).frequency).toBe(0)
    expect(custom.detect(signal(rate, 800, [0.35])).frequency).toBe(0)
    expect(custom.detect(signal(rate, 220, [0.35], 0.1)).frequency).toBe(0)
    expect(custom.detect(signal(rate, 523, [0.35])).frequency).toBeCloseTo(523, 0)
  })

  it.each([55, 1200])('includes the default boundary of %i Hz', hz => {
    expect(detector.detect(signal(rate, hz, [0.35])).frequency).toBeCloseTo(hz, 0)
  })
})

it('rejects invalid detector frequency ranges', () => {
  expect(() => new MpmDetector(12000, { minHz: 0 })).toThrow(RangeError)
  expect(() => new MpmDetector(12000, { maxHz: 7000 })).toThrow(RangeError)
})

it('ignores a brief octave jump, accepts a sustained change, and resets in silence', () => {
  const stability = new OctaveStability()
  expect([220, 440, 221, 440, 440, 440, 0, 220].map(hz => stability.update(hz))).toEqual(
    [220, 220, 221, 221, 221, 440, 0, 220],
  )
})

it.each([65.406, 1396.913])('continuous pitch covers %f Hz at low volume', hz => {
  const detector = new ContinuousPitchDetector(16000)
  const result = { frequency: 0, rms: 0, peak: 0, clarity: 0 }
  detector.detect(signal(16000, hz, [0.0003, 0.0001]), result, 0)
  expect(Math.abs(centsBetween(result.frequency, hz))).toBeLessThan(5)
})

it('holds the lower clarity threshold only within the dropout window', () => {
  const rate = 16000
  const detector = new ContinuousPitchDetector(rate)
  const result = { frequency: 0, rms: 0, peak: 0, clarity: 0 }
  const noisyHum = signal(rate, 220, [0.3], 0.25)
  detector.detect(noisyHum, result, 0)
  expect(result.frequency).toBe(0)
  detector.detect(signal(rate, 220, [0.3]), result, 0.02)
  detector.detect(noisyHum, result, 0.10)
  expect(Math.abs(centsBetween(result.frequency, 220))).toBeLessThan(50)
  detector.detect(noisyHum, result, 0.25)
  expect(result.frequency).toBe(0)
})
