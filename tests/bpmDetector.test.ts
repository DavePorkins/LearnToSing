import { describe, expect, it } from 'vitest'
import { bpmHopSec, estimateClipBpm, LiveBpmDetector } from '../src/audio/bpmDetector'

function pulseTrain(bpm: number, hopSec: number, options: { offbeats?: boolean; jitter?: boolean; seconds?: number } = {}) {
  const flux = new Float32Array(Math.round((options.seconds ?? 7.6) / hopSec))
  const beat = 60 / bpm
  for (let i = 0; i < flux.length; i++) flux[i] = 0.02 + 0.02 * Math.sin(i * 83.3)
  for (let i = 0, time = 0.21; time < flux.length * hopSec; i++, time += beat) {
    const offset = options.jitter ? 0.027 * Math.sin(i * 2.4) : 0
    const index = Math.round((time + offset) / hopSec)
    if (index >= flux.length) break
    flux[index] += 0.9 + 0.1 * Math.sin(i * 1.8)
    const offbeat = Math.round((time + beat / 2) / hopSec)
    if (options.offbeats && offbeat < flux.length) flux[offbeat] += 0.27
  }
  return flux
}

describe('shared flux tempo estimator', () => {
  it.each([76, 96, 124, 150])('locks onto a %i BPM pulse', bpm => {
    const result = estimateClipBpm(pulseTrain(bpm, bpmHopSec, { offbeats: true, jitter: true }), bpmHopSec)
    expect(result.locked).toBe(true)
    expect(result.confidence).toBeGreaterThan(0.5)
    expect(result.bpm).toBeCloseTo(bpm, -1)
  })

  it.each([50, 200])('supports %i BPM when the onset accents distinguish the octaves', bpm => {
    const hopSec = 0.01
    const flux = pulseTrain(bpm, hopSec, { seconds: 12 })
    if (bpm === 200) {
      // Gradual changes in accents favor matching consecutive fast beats.
      for (let i = 0, time = 0.21; time < 12; i++, time += 60 / bpm) {
        flux[Math.round(time / hopSec)] *= 0.72 + 0.28 * Math.sin(i * Math.PI / 2)
      }
    } else {
      for (let i = 0, time = 0.21; time < 12; i++, time += 60 / bpm) {
        flux[Math.round(time / hopSec)] *= i % 2 === 0 ? 1 : 0.6
      }
    }
    const result = estimateClipBpm(flux, hopSec)
    expect(result.locked).toBe(true)
    expect(result.bpm).toBeCloseTo(bpm, -1)
  })

  it('prefers the natural pulse for octave-equivalent onset patterns', () => {
    const flux = pulseTrain(180, bpmHopSec)
    expect(estimateClipBpm(flux, bpmHopSec).bpm).toBeCloseTo(90, -1)
  })

  it('handles a different clip hop size and accounts for quieter offbeats', () => {
    const hop = 0.011
    const result = estimateClipBpm(pulseTrain(133, hop, { offbeats: true, jitter: true }), hop)
    expect(result.locked).toBe(true)
    expect(result.bpm).toBeCloseTo(133, -1)
  })

  it('leaves silence, sparse hits and irregular noise unlocked', () => {
    const flux = new Float32Array(400)
    expect(estimateClipBpm(flux, bpmHopSec)).toEqual({ bpm: 0, confidence: 0, locked: false })
    flux[40] = flux[90] = 1
    expect(estimateClipBpm(flux, bpmHopSec).locked).toBe(false)
    let value = 987654321
    for (let i = 0; i < flux.length; i++) {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0
      flux[i] = value / 2 ** 32
    }
    expect(estimateClipBpm(flux, bpmHopSec).locked).toBe(false)
  })
})

describe('live FFT tempo detector', () => {
  it('locks from periodic spectra, unlocks in silence and reacquires a new tempo', () => {
    const detector = new LiveBpmDetector()
    const bins = new Float32Array(128)
    let frame = 0
    function feed(frames: number, beatFrames?: number) {
      let result: ReturnType<LiveBpmDetector['pushSpectrum']>
      for (let i = 0; i < frames; i++, frame++) {
        bins.fill(beatFrames && i % beatFrames === 2 ? -30 : -95)
        result = detector.pushSpectrum(bins, frame * 20 + 1, 48000) ?? result
      }
      return result
    }
    expect(feed(120, 25)).toBeUndefined()
    const estimate = feed(280, 25)
    expect(estimate?.locked).toBe(true)
    expect(estimate?.bpm).toBeCloseTo(120, 0)
    expect(feed(155)?.locked).toBe(false)
    const changed = feed(420, 20)
    expect(changed?.locked).toBe(true)
    expect(changed?.bpm).toBeCloseTo(150, 0)
    detector.reset()
    expect(feed(60, 25)).toBeUndefined()
  })

  it('updates while audio continues and drops the lock on a long sampling gap', () => {
    const detector = new LiveBpmDetector()
    const bins = new Float32Array(128)
    function feed(start: number, milliseconds: number, bpm: number) {
      let result: ReturnType<LiveBpmDetector['pushSpectrum']>
      for (let time = 0; time < milliseconds; time += 1000 / 30) {
        // A 30 Hz display skips some 20 ms slots. The attack and decay stay in the shared FFT history.
        const phase = time % (60_000 / bpm)
        const level = Math.max(-95, -25 - phase * 0.85)
        bins.fill(-95)
        bins.fill(level, 1, 25)
        result = detector.pushSpectrum(bins, start + time, 48000) ?? result
      }
      return result
    }

    const first = feed(0, 8000, 100)
    expect(first?.locked).toBe(true)
    expect(first?.bpm).toBeCloseTo(100, -1)
    const changed = feed(8000, 8500, 132)
    expect(changed?.locked).toBe(true)
    expect(changed?.bpm).toBeCloseTo(132, -1)
    expect(detector.pushSpectrum(bins, 18_000, 48000)?.locked).toBe(false)
  })
})
