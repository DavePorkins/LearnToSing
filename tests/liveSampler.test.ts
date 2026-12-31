import { describe, expect, it, vi } from 'vitest'
import { computeSampleGain, extractCrossfadedLoop, LiveSampler } from '../src/audio/liveSampler'
import { fakeContext } from './fakeContext'

function sineBuffer(seconds: number, sampleRate = 48000, amp = 0.25) {
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin(2 * Math.PI * 220 * i / sampleRate)
  return out
}

function samplerContext() {
  const base = fakeContext()
  const sources: Array<{ buffer: unknown; loop: boolean; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onended?: () => void }> = []
  const ctx = Object.assign(base.context, {
    createBuffer(_channels: number, length: number, sampleRate: number) {
      const data = new Float32Array(length)
      return { length, sampleRate, getChannelData: () => data }
    },
    createBufferSource() {
      const src = {
        buffer: undefined as unknown,
        loop: false,
        connect<T>(next: T) { return next },
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: undefined as (() => void) | undefined,
      }
      sources.push(src)
      return src
    },
  })
  return { ...base, context: ctx, sources }
}

describe('live retro-sampler math', () => {
  it('lifts quiet captures toward listening level without clipping loud peaks or boosting silence', () => {
    expect(computeSampleGain(new Float32Array(128))).toBe(1)
    expect(computeSampleGain(sineBuffer(0.1, 16000, 0.1))).toBeCloseTo(6.3, 2)
    expect(computeSampleGain(sineBuffer(0.1, 16000, 0.36))).toBeCloseTo(2.0, 2)
    expect(computeSampleGain(sineBuffer(0.1, 16000, 1.0))).toBeCloseTo(0.92, 2)
  })

  it('extracts a click-free crossfaded loop with smooth seam continuity', () => {
    const raw = new Float32Array(1000)
    for (let i = 0; i < 500; i++) raw[i] = 0.2
    for (let i = 500; i < 1000; i++) raw[i] = 0.8
    const looped = extractCrossfadedLoop(raw, 0, 1000, 100)
    expect(looped.length).toBe(900)
    // Seam blends from tail (0.8) smoothly into head (0.2)
    expect(looped[0]).toBeCloseTo(0.8, 3)
    expect(looped[99]).toBeCloseTo(0.2, 1)
  })
})

describe('LiveSampler playback, multi-touch scrub & multi-layer looping', () => {
  it('replays multiple retroactive timestamps simultaneously, scrubs cleanly, and pins/clears multiple loops', () => {
    const { context, sources } = samplerContext()
    const sampler = new LiveSampler(context)
    const pcm = sineBuffer(6, 16000, 0.2)
    sampler.loadTimeline(pcm, 16000, 10000)

    const replayA = sampler.playReplay(7500, 10000, 1)
    const replayB = sampler.playReplay(5500, 10000, 2)
    expect(replayA).toBeDefined()
    expect(replayB).toBeDefined()
    expect(sampler.replayCount).toBe(2)
    expect(sources).toHaveLength(2)
    expect(sampler.activeState(10500).replayTimesMs).toEqual([
      expect.closeTo(8000, 0),
      expect.closeTo(6000, 0),
    ])

    sampler.scrubAt(8200, -1, 10600, 3)
    expect(sources).toHaveLength(3)

    const loop1 = sampler.addLoop(7000, 8200, 10700)
    const loop2 = sampler.addLoop(8400, 8400, 10800) // single-point micro-freeze!
    expect(loop1).toBeDefined()
    expect(loop2).toBeDefined()
    expect(loop2!.durationMs).toBeLessThan(250)
    expect(sampler.loopCount).toBe(2)
    expect(sources[3].loop).toBe(true)
    expect(sources[4].loop).toBe(true)
    expect(sampler.activeState(11000).loops).toHaveLength(2)

    const resized = sampler.updateLoop(loop1!.id, 7200, 8000, 11100)
    expect(resized).toBeDefined()
    expect(sampler.loopCount).toBe(2)
    sampler.removeLoop(resized!.id)
    expect(sampler.loopCount).toBe(1)

    const bandLoop = sampler.addLoop(6000, 6800, 11200, { lowMidi: 60, highMidi: 72 })
    expect(bandLoop?.band).toEqual({ lowMidi: 60, highMidi: 72 })
    expect(sampler.activeState(11300).loops.some(l => l.band?.lowMidi === 60 && l.band?.highMidi === 72)).toBe(true)

    sampler.stopAll()
    expect(sampler.replayCount).toBe(0)
    expect(sampler.loopCount).toBe(0)
  })

  it('supports unlimited simultaneous Box-Select loops and temporary hold-loops (Slice & Brush) with clean clear-all', () => {
    const { context } = samplerContext()
    const sampler = new LiveSampler(context)
    sampler.loadTimeline(sineBuffer(10, 16000, 0.2), 16000, 20000)

    for (let i = 0; i < 12; i++) {
      const box = sampler.addLoop(11000 + i * 500, 11400 + i * 500, 20000, { lowMidi: 55 + i, highMidi: 59 + i })
      expect(box).toBeDefined()
    }
    expect(sampler.loopCount).toBe(12)
    expect(sampler.activeState(20100).loops).toHaveLength(12)

    const sliceHold = sampler.startHoldLoop(14000, 14420, 20150, 99)
    expect(sliceHold).toBeDefined()
    expect(sampler.activeState(20200).holdLoops).toHaveLength(1)
    expect(sampler.activeState(20200).holdLoops[0].band).toBeUndefined()

    const brushHold = sampler.startHoldLoop(15000, 15400, 20250, 100, { lowMidi: 62, highMidi: 66 })
    expect(brushHold?.band).toEqual({ lowMidi: 62, highMidi: 66 })
    expect(sampler.activeState(20300).holdLoops).toHaveLength(2)

    sampler.stopHoldLoop(99)
    expect(sampler.activeState(20350).holdLoops).toHaveLength(1)

    sampler.clearLoops()
    expect(sampler.loopCount).toBe(0)
    sampler.stopAll()
    expect(sampler.activeState(20400).holdLoops).toHaveLength(0)
  })
})
