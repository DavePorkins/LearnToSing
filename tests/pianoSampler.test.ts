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

  it('computes valid adaptive sustain loop windows for both short high notes (C6/C7) and long bass notes', () => {
    for (const durationSec of [1.05, 1.7, 3.0, 5.2]) {
      const win = computeSustainLoopWindow(durationSec)
      expect(win).toBeDefined()
      expect(win!.loopStartSec + win!.loopLenSec + win!.fadeSec).toBeLessThan(durationSec)
      expect(win!.loopLenSec).toBeGreaterThanOrEqual(0.22)
    }
    expect(computeSustainLoopWindow(0.4)).toBeUndefined()
  })

  it('keeps dead-center piano notes pure and smoothly ramps elastic bend + warm drive near semitone boundaries', () => {
    expect(pianoTensionForOffset(0)).toEqual({ detuneCents: 0, driveMix: 0 })
    expect(pianoTensionForOffset(0.1)).toEqual({ detuneCents: 0, driveMix: 0 })
    const mid = pianoTensionForOffset(0.37)
    const edge = pianoTensionForOffset(0.62)
    expect(mid.detuneCents).toBeGreaterThan(0)
    expect(mid.detuneCents).toBeLessThan(edge.detuneCents)
    expect(edge.detuneCents).toBeCloseTo(14, 5)
    expect(edge.driveMix).toBeCloseTo(0.24, 5)
    expect(pianoTensionForOffset(-0.62).detuneCents).toBeCloseTo(-14, 5)
  })
})
