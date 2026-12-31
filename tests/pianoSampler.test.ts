import { describe, expect, it } from 'vitest'
import { computeSustainLoopWindow, pickNearestSample } from '../src/audio/pianoSampler'
import { pianoTensionForOffset } from '../src/audio/synth'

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

  it('computes valid adaptive sustain loop windows starting in the singing body for short high notes and long bass notes', () => {
    for (const durationSec of [1.05, 1.7, 3.0, 5.2]) {
      const win = computeSustainLoopWindow(durationSec)
      expect(win).toBeDefined()
      expect(win!.loopStartSec).toBeLessThanOrEqual(0.62)
      expect(win!.loopStartSec + win!.loopLenSec + win!.fadeSec).toBeLessThan(durationSec)
      expect(win!.loopLenSec).toBeGreaterThanOrEqual(0.22)
    }
    expect(computeSustainLoopWindow(0.4)).toBeUndefined()
  })

  it('keeps dead-center piano notes pure and ramps expressive guitar bend + warm overdrive near key boundaries', () => {
    expect(pianoTensionForOffset(0)).toEqual({ detuneCents: 0, driveMix: 0, dryGain: 1 })
    expect(pianoTensionForOffset(0.07)).toEqual({ detuneCents: 0, driveMix: 0, dryGain: 1 })
    const mid = pianoTensionForOffset(0.38)
    const edge = pianoTensionForOffset(0.68)
    expect(mid.detuneCents).toBeGreaterThan(10)
    expect(mid.detuneCents).toBeLessThan(edge.detuneCents)
    expect(edge.detuneCents).toBeCloseTo(44, 5)
    expect(edge.driveMix).toBeCloseTo(0.92, 5)
    expect(edge.dryGain).toBeCloseTo(0.68, 5)
    expect(pianoTensionForOffset(-0.68).detuneCents).toBeCloseTo(-44, 5)
  })
})
