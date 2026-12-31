import { startSpectrumPinch } from '../src/ui/spectrumPinch'
import { describe, expect, it } from 'vitest'
import { railPan, railPinch } from '../src/ui/usePitchRail'
import { SynthTrace } from '../src/ui/synthTrace'

describe('independent pitch rail', () => {
  const view = { min: 48, max: 72 }
  it('pans along the pitch axis without changing range width', () => {
    expect(railPan(view, 100, 400)).toEqual({min: 54, max: 78})
    expect(railPan(view, -100, 400)).toEqual({min: 42, max: 66})
    expect(railPan(view, -1000, 400)).toEqual({min: 24, max: 48})
  })
  it('pinches around its anchor without taking over playing fingers', () => {
    expect(railPinch(view, 80, 160, 0.5)).toEqual({min: 54, max: 66})
    expect(railPinch(view, 80, 160, 0)).toEqual({min: 48, max: 60})
    expect(railPinch(view, 80, 40, 0.5)).toEqual({min: 36, max: 84})
  })
})

describe('internal synth traces', () => {
  it('records each active synth separately with no mic signal and expires old points', () => {
    const trace = new SynthTrace()
    const active = new Map([
      [1, {traceId: 7, midi: 60.25, level: .6, synth: {}}],
      [2, {traceId: 8, midi: 64, level: .9, synth: {}}],
      [3, {traceId: 9, midi: 40, level: .8, synth: undefined}],
    ])
    trace.sample(100, active)
    expect(trace.since(0)).toEqual([
      { id: 7, time: 100, midi: 60.25, level: .6 },
      { id: 8, time: 100, midi: 64, level: .9 },
    ])
    active.delete(1)
    trace.sample(120, active)
    expect(trace.since(120)).toHaveLength(1)
    trace.sample(13000, new Map())
    expect(trace.since(0)).toHaveLength(0)
  })
})

describe('spectrogram pinch axis lock', () => {
  const first = { x: 70, y: 80 }

  it('absorbs small jitter and starts a horizontal pinch at the current scale', () => {
    const move = startSpectrumPinch(first, { x: 170, y: 150 })
    expect(move(first, { x: 175, y: 154 })).toBeUndefined()
    expect(move(first, { x: 180, y: 152 })).toMatchObject({ axis: 'time', factor: 1 })
    expect(move(first, { x: 207.5, y: 250 })).toMatchObject({ axis: 'time', factor: 0.8 })
  })

  it('keeps pitch locked through a later horizontal motion', () => {
    const move = startSpectrumPinch(first, { x: 170, y: 150 })
    expect(move(first, { x: 174, y: 160 })).toMatchObject({ axis: 'pitch', factor: 1, anchorY: 115 })
    expect(move(first, { x: 240, y: 144 })).toMatchObject({ axis: 'pitch', factor: 1.25, centerY: 112 })
  })

  it('keeps the ratio finite when the fingers cross and supports horizontal history pan', () => {
    const move = startSpectrumPinch(first, { x: 75, y: 140 })
    expect(move({ x: 80, y: 80 }, { x: 85, y: 140 })).toMatchObject({ axis: 'time', panX: 10, factor: 1 })
    expect(move({ x: 83, y: 80 }, { x: 83, y: 140 })).toMatchObject({ axis: 'time', factor: 1 })
  })
})
