import { describe, expect, it } from 'vitest'
import { FundamentalTracks } from '../src/audio/fundamentalTracks'
import { timeDrag } from '../src/ui/TimeZoom'

describe('confirmed polyphonic trajectories', () => {
  it('keeps pitch identity when loudness/lead rank swaps', () => {
    const tracker = new FundamentalTracks()
    const first = tracker.update([{midi:60,confidence:.85},{midi:64,confidence:.4}],0)
    const next = tracker.update([{midi:64.2,confidence:.9},{midi:60.1,confidence:.45}],20)
    expect(next.find(v => v.midi > 63)?.id).toBe(first[1].id)
    expect(next.find(v => v.midi < 62)?.id).toBe(first[0].id)
  })
  it('does not connect a missing, low-confidence or far-away pitch', () => {
    const tracker = new FundamentalTracks()
    const [a] = tracker.update([{midi:60,confidence:.9}],0)
    expect(tracker.update([{midi:60,confidence:.1}],20)).toEqual([])
    const [b] = tracker.update([{midi:60,confidence:.9}],40)
    expect(b.id).not.toBe(a.id)
    const [c] = tracker.update([{midi:67,confidence:.9}],60)
    expect(c.id).not.toBe(b.id)
    const [d] = tracker.update([{midi:67,confidence:.9}],160)
    expect(d.id).not.toBe(c.id)
  })
  it('smooths small uncertain measurements more gently than strong ones', () => {
    const tracker = new FundamentalTracks()
    tracker.update([{midi:60,confidence:.9}],0)
    const [low] = tracker.update([{midi:60.7,confidence:.25}],20)
    tracker.reset()
    tracker.update([{midi:60,confidence:.9}],0)
    const [high] = tracker.update([{midi:60.7,confidence:.95}],20)
    expect(low.visualMidi).toBeLessThan(high.visualMidi)
    expect(high.visualMidi).toBeLessThan(60.7)
  })
})
describe('direct time zoom', () => {
  it('pushes right to compress/zoom out to the bigger picture and pulls left to stretch/zoom in', () => {
    expect(timeDrag(3, -140)).toBeLessThan(2)
    expect(timeDrag(3, -500)).toBe(1)
    expect(timeDrag(3, 140)).toBeGreaterThan(3)
    expect(timeDrag(3, 1000)).toBe(120)
  })
})
