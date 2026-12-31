import { describe, expect, it, vi } from 'vitest'
import { audioFrameAt, audioFrameTimeMs, LivePcmRing } from '../src/audio/livePcm'
import { brushBand, clipCursor, heldSliceTime, sampleTimeAtX, sampleWindow } from '../src/ui/useLiveSampler'
import { historyViewport } from '../src/ui/spectrogram'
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
  it('matches the RMS of quiet and loud captures while capping peaks and preserving the noise floor', () => {
    expect(computeSampleGain(new Float32Array(128))).toBe(1)
    expect(computeSampleGain(sineBuffer(0.1, 16000, 0.0008))).toBe(1)
    const quiet = 0.05 * computeSampleGain(sineBuffer(0.1, 16000, 0.05))
    const loud = 0.8 * computeSampleGain(sineBuffer(0.1, 16000, 0.8))
    expect(quiet).toBeCloseTo(loud, 3)
    const transient = sineBuffer(0.1, 16000, 0.05)
    transient[250] = 1
    expect(computeSampleGain(transient, 0, transient.length, 1.6)).toBeCloseTo(0.85, 3)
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

  it('does not boost the loop seam when the head and tail match', () => {
    const raw = new Float32Array(1000).fill(0.5)
    expect(extractCrossfadedLoop(raw, 0, 1000, 150)).toEqual(new Float32Array(850).fill(0.5))
  })
})

describe('absolute live PCM frames', () => {
  it('follows the same column as live audio advances and stays put in history', () => {
    const bounds = { left: 0, tip: 300, top: 0, bottom: 400, durationMs: 3000, viewEndMs: 70000, live: true }
    expect(heldSliceTime(270, 0, bounds)).toBe(69700)
    expect(heldSliceTime(270, 69700, { ...bounds, viewEndMs: 70900 })).toBe(70600)
    expect(heldSliceTime(270, 69700, { ...bounds, viewEndMs: 70900, live: false })).toBe(69700)
    expect(heldSliceTime(300, 0, bounds)).toBe(69952)
  })
  it('reads across the storage wrap and rejects requests for overwritten or future frames', () => {
    const ring = new LivePcmRing(8)
    const frame = 300 * 48000
    ring.append(Float32Array.of(0.125, 0.25, 0.375, 0.5, 0.625, 0.75), frame)
    ring.append(Float32Array.of(-0.25, -0.5, -0.75, -1), frame + 6)
    const part = ring.snapshot(frame + 5, frame + 9)
    expect(part.endFrame).toBe(frame + 9)
    expect(part.samples[0]).toBeCloseTo(0.75, 4)
    expect([...part.samples.slice(1)]).toEqual([-0.25, -0.5, -0.75])
    expect(ring.snapshot(frame, frame + 2).samples.length).toBe(0)
    expect(ring.snapshot(frame + 10, frame + 20).samples.length).toBe(0)
  })

  it('represents a gap in audio quanta without sliding old frames to the new timestamp', () => {
    const ring = new LivePcmRing(8)
    ring.append(Float32Array.of(-0.25, -0.5), 100)
    ring.append(Float32Array.of(-0.75, -1), 104)
    expect([...ring.snapshot(100, 106).samples]).toEqual([-0.25, -0.5, 0, 0, -0.75, -1])
  })

  it.each([undefined, 230000])('joins a live or scrolled canvas coordinate to the same PCM interval (end %s)', frozen => {
    const edge = 330000
    const durationMs = 120000
    const viewEndMs = historyViewport(edge, 5000, durationMs, frozen).end
    const touched = sampleTimeAtX(150, { left: 0, tip: 300, top: 0, bottom: 400, durationMs, viewEndMs, live: frozen === undefined })
    expect(touched).toBe((frozen ?? edge) - 60000)

    const clock = { audioTime: 320, performanceMs: edge, sampleRate: 16000 }
    const startFrame = audioFrameAt(clock, touched - 50)
    const endFrame = audioFrameAt(clock, touched + 80)
    const ring = new LivePcmRing(4096)
    ring.append(new Float32Array(800).fill(-0.25), startFrame)
    ring.append(new Float32Array(1280).fill(-0.75), startFrame + 800)
    const snap = ring.snapshot(startFrame, endFrame)
    const { context, sources } = samplerContext()
    const sampler = new LiveSampler(context)
    sampler.loadTimeline(snap.samples, clock.sampleRate, audioFrameTimeMs(clock, snap.endFrame))
    const preview = sampler.playReplay(touched, edge + 500, 7, 0.04)
    const output = sources[0].buffer as AudioBuffer
    expect(preview?.startMs).toBe(touched)
    expect(output.getChannelData(0)).toEqual(new Float32Array(640).fill(-0.75))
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

    sampler.scrubAt(8200, -1, 3)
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

  it('schedules steady overlapping grains and aligns their phase around a sustained tone', () => {
    const { context, sources, time } = samplerContext()
    const sampler = new LiveSampler(context)
    sampler.loadTimeline(sineBuffer(1), 48000, 1000)
    sampler.scrubAt(500, 1, 7)
    time.currentTime = 0.004
    expect(sampler.scrubAt(500, 1, 7)).toBeUndefined()
    time.currentTime = 0.014
    sampler.scrubAt(500, 1, 7)
    time.currentTime = 0.037
    sampler.scrubAt(500, 1, 7)
    expect(sources.map(node => node.start.mock.calls[0][0])).toEqual([0, 0.024, 0.048])
    const grain = (index: number) => (sources[index].buffer as AudioBuffer).getChannelData(0)
    const getRms = (offset: number, mix: boolean) => {
      let sum = 0
      for (let i = offset; i < offset + 160; i++) {
        const sample = grain(0)[i + 1152] + (mix ? grain(1)[i] : 0)
        sum += sample * sample
      }
      return Math.sqrt(sum / 160)
    }
    expect(getRms(480, true)).toBeGreaterThan(0.16)
    expect(getRms(480, true)).toBeGreaterThan(getRms(480, false) * 1.7)
    sampler.stopScrub(7)
    sources.forEach(node => node.onended?.())
    expect(sampler.scrubAt(500, 1, 7)).toBe(true)
  })

  it.each([undefined, { lowMidi: 58, highMidi: 62 }])('plays newly recorded PCM and holds the touched passage (%s)', band => {
    const { context, nodes, sources } = samplerContext()
    const sampler = new LiveSampler(context)
    const rate = 16000
    const touched = 90000
    // A cached older tone ends 180 ms before the touch. It must not be replayed as a fallback.
    sampler.loadTimeline(new Float32Array(4800).fill(-0.125), rate, touched - 180)
    expect(sampler.playReplay(touched - 55, touched, 9, 1.65, band)).toBeUndefined()
    expect(sampler.startHoldLoop(touched - 55, touched + 235, touched, 9, band, touched)).toBeUndefined()
    expect(sources.length).toBe(0)

    sampler.loadTimeline(new Float32Array(1600).fill(-0.375), rate, touched + 5)
    expect(sampler.playReplay(touched - 55, touched + 5, 9, 1.65, band)?.startMs).toBe(touched - 55)
    expect((sources[0].buffer as AudioBuffer).getChannelData(0)[0]).toBe(-0.375)

    const refreshed = new Float32Array(6400).fill(-0.375)
    refreshed.fill(-0.625, 1600)
    sampler.loadTimeline(refreshed, rate, touched + 270)
    const loop = sampler.startHoldLoop(touched - 55, touched + 235, touched + 222, 9, band, touched)
    expect(loop?.startMs).toBe(touched - 55)
    expect(loop?.band).toEqual(band)
    expect(sources[1].loop).toBe(true)
    expect((sources[1].buffer as AudioBuffer).getChannelData(0)).toContain(-0.625)
    expect(sources[1].start).toHaveBeenCalledWith(0, 0.06)
    expect(sampler.activeState(touched + 222).holdLoops[0].playheadMs).toBe(touched + 5)
    const filters = nodes.createBiquadFilter.mock.results.map(result => result.value)
    if (band) {
      expect(filters).toHaveLength(8)
      expect(filters.map(node => node.Q.value)).toEqual([
        -5.33, 2.32, -5.33, 2.32, -5.33, 2.32, -5.33, 2.32,
      ].map(db => expect.closeTo(db, 2)))
    } else expect(filters).toHaveLength(0)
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

it('uses the same bounded time range for box preview and reverse-direction commit', () => {
  expect(sampleWindow(1800, 450)).toEqual(sampleWindow(450, 1800))
  expect(sampleWindow(17000, 2000)).toEqual({startMs: 2000, endMs: 14000})
})

it('advances into later clip notes while held and stops at the end', () => {
  expect(clipCursor(250, 920, 3000)).toBe(1170)
  expect(clipCursor(2950, 150, 3000)).toBe(3000)
})

describe('free brush', () => {
  it('tracks fractional motion and keeps both cutoffs on screen at any zoom', () => {
    const view = { min: 60, max: 72 }
    expect(brushBand(65.125, 4, view)).toEqual({ lowMidi: 63.125, highMidi: 67.125 })
    expect(brushBand(65.25, 4, view).lowMidi).toBe(63.25)
    expect(brushBand(60, 4, view)).toEqual({ lowMidi: 60, highMidi: 64 })
    expect(brushBand(72, 24, view)).toEqual({ lowMidi: 60, highMidi: 72 })
  })
  it.each([2, 8, 24])('sets both filter pairs to the displayed %i semitones', width => {
    const { context, nodes } = samplerContext()
    const sampler = new LiveSampler(context)
    sampler.loadTimeline(sineBuffer(1), 48000, 1000)
    const band = brushBand(57, width, { min: 24, max: 132 })
    expect(sampler.scrubAt(500, 1, 1, band)).toBe(true)
    const hz = nodes.createBiquadFilter.mock.results.map(r => r.value.frequency.value)
    expect(hz).toHaveLength(4)
    expect(hz[0]).toBeCloseTo(220 * 2 ** (-width / 24))
    expect(hz[3]).toBeCloseTo(220 * 2 ** (width / 24))
  })
})
