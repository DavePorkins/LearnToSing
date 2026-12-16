import { describe, expect, it } from 'vitest'
import { ContinuousPitchDetector, MpmDetector, SpikeProtector, VoiceTelemetry } from '../src/audio/mpm'
import { centsBetween, midiToHz } from '../src/audio/pitchMath'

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

it.each([2, 3, 4])('rejects three transient %ix harmonics but accepts a real held jump', harmonic => {
  const stability = new SpikeProtector()
  const a2 = 110
  const high = a2 * harmonic
  for (let i = 0; i < 3; i++) expect(stability.update(a2)).toBe(0)
  expect(stability.update(a2)).toBe(a2)
  for (let i = 0; i < 3; i++) expect(stability.update(high)).toBe(0)
  expect(stability.update(a2)).toBe(a2)
  for (let i = 0; i < 3; i++) expect(stability.update(high)).toBe(0)
  expect(stability.update(high)).toBe(high)
})

it('passes a continuous two-octave glide without lag after onset', () => {
  const stability = new SpikeProtector()
  for (let i = 0; i < 4; i++) stability.update(110)
  for (let semitones = 0.3; semitones <= 24; semitones += 0.3) {
    const frequency = midiToHz(45 + semitones)
    expect(stability.update(frequency)).toBe(frequency)
  }
})

it('tracks a continuous two-octave audio glide through MPM and the spike protector', () => {
  const rate = 16000
  const windowSize = rate * 0.064
  const hop = rate * 0.016
  const detector = new ContinuousPitchDetector(rate)
  const stability = new SpikeProtector()
  const result = { frequency: 0, clarity: 0, rms: 0, peak: 0 }
  const hz = (seconds: number) => 110 * 2 ** (2 * Math.max(0, seconds - 0.16))
  let phase = 0
  const samples = Float32Array.from({ length: rate * 1.16 }, (_, index) => {
    phase += 2 * Math.PI * hz(index / rate) / rate
    return 0.03 * Math.sin(phase) + 0.015 * Math.sin(phase * 2)
  })
  for (let end = windowSize; end <= samples.length; end += hop) {
    detector.detect(samples.subarray(end - windowSize, end), result, end / rate)
    const frequency = stability.update(result.frequency)
    if (end / rate > 0.16) expect(Math.abs(centsBetween(frequency, hz((end - windowSize / 2) / rate)))).toBeLessThan(35)
  }
})

it('rejects quiet pitched noise, a short chair-creak impulse and a brief pitched onset', () => {
  const rate = 16000
  const detector = new ContinuousPitchDetector(rate)
  const stability = new SpikeProtector()
  const out = { frequency: 0, clarity: 0, rms: 0, peak: 0 }
  const quiet = signal(rate, 220, [0.001])
  const creak = signal(rate, 368, [0.08, 0.24, 0.09], 0.007)
    .map((sample, i) => sample * Math.exp(-i / 80))
  const voiced = signal(rate, 220, [0.03, 0.01])
  detector.detect(quiet, out, 0)
  expect(out.frequency).toBe(0)
  detector.detect(creak, out, 0.016)
  expect(stability.update(out.frequency)).toBe(0)
  for (let i = 0; i < 3; i++) {
    detector.detect(voiced, out, 0.032 + i * 0.016)
    expect(stability.update(out.frequency)).toBe(0)
  }
  detector.detect(voiced, out, 0.080)
  expect(stability.update(out.frequency)).toBeCloseTo(220, 0)
})

it.each([65.406, 1396.913])('continuous pitch covers %f Hz at low volume', hz => {
  const detector = new ContinuousPitchDetector(16000)
  const result = { frequency: 0, rms: 0, peak: 0, clarity: 0 }
  detector.detect(signal(16000, hz, [0.0025, 0.0008]), result, 0)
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

describe('live voice telemetry', () => {
  const rate = 16000
  const pitch = new ContinuousPitchDetector(rate)
  const telemetry = new VoiceTelemetry(rate)
  const frame = { frequency: 0, clarity: 0, rms: 0, peak: 0, brightness: 0, vocalFry: 0, stability: 0 }

  function read(samples: Float32Array, time = 0) {
    pitch.detect(samples, frame, time)
    telemetry.update(samples, frame)
    return frame
  }

  it('responds to high partials and stays level-independent', () => {
    const dark = read(signal(rate, 220, [0.2, 0.01])).brightness
    const ringing = signal(rate, 220, [0.2, 0.1, 0.15, 0.18, 0.16, 0.15])
    const bright = read(ringing).brightness
    expect(dark).toBeGreaterThan(0)
    expect(bright).toBeGreaterThan(dark * 2)
    expect(bright).toBeLessThanOrEqual(1)
    expect(read(ringing.map(sample => sample * 0.2)).brightness).toBeCloseTo(bright, 5)
    expect(read(new Float32Array(ringing.length)).brightness).toBe(0)
  })

  it('scores sparse, irregular low pulses while rejecting silence, hum and a single impulse', () => {
    const pulses = [4, 25, 54].map(ms => ms * rate / 1000)
    const signalLength = Math.ceil(rate * 0.064)
    const fry = Float32Array.from({ length: signalLength }, (_, i) =>
      pulses.reduce((sum, center) => sum + 0.22 * Math.exp(-(((i - center) / 10) ** 2)), 0))
    expect(read(fry).frequency).toBe(0)
    expect(frame.vocalFry).toBeGreaterThan(0.65)
    expect(frame.vocalFry).toBeLessThanOrEqual(1)
    expect(read(signal(rate, 45, [0.2])).vocalFry).toBe(0)
    expect(read(signal(rate, 220, [0.2, 0.12])).vocalFry).toBe(0)
    expect(read(fry.map((sample, i) => i < rate * 0.012 ? sample : 0)).vocalFry).toBe(0)
    expect(read(new Float32Array(signalLength)).vocalFry).toBe(0)
  })

  it('builds stability for a held pitch, fades on glides, and resets on silence', () => {
    telemetry.reset()
    const steady = signal(rate, 220, [0.15])
    for (let i = 0; i < 16; i++) read(steady, i * 0.016)
    expect(frame.stability).toBeGreaterThan(0.9)
    for (let i = 1; i <= 4; i++) read(signal(rate, midiToHz(57 + i * 0.5), [0.15]), (16 + i) * 0.016)
    expect(frame.stability).toBeLessThan(0.1)
    expect(read(new Float32Array(steady.length), 0.34).stability).toBe(0)
  })
})
