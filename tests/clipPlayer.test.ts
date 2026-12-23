import { describe, expect, it, vi } from 'vitest'
import { ClipPlayer, setLoopPoint } from '../src/audio/clipPlayer'
import { crossfadeLoop, stretchPcm } from '../src/audio/clipStretch'
import { MpmDetector } from '../src/audio/mpm'
import { centsBetween } from '../src/audio/pitchMath'

const rate = 48000
const tone = (length: number, hz = 440) =>
  Float32Array.from({ length }, (_, i) => 0.6 * Math.sin(i * 2 * Math.PI * hz / rate))

function setup(channels = [tone(4 * rate), tone(4 * rate, 220)]) {
  function buffer(data: Float32Array[]) {
    return { duration: data[0].length / rate, numberOfChannels: data.length, sampleRate: rate,
      length: data[0].length, getChannelData: (i: number) => data[i] }
  }
  const context = {
    currentTime: 0,
    createBuffer: vi.fn((count: number, length: number) =>
      buffer(Array.from({ length: count }, () => new Float32Array(length)))),
    createGain: vi.fn(() => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      connect: vi.fn(), disconnect: vi.fn(),
    })),
    createBufferSource: vi.fn(() => ({
      playbackRate: { value: 1 }, loop: false,
      buffer: buffer(channels), onended: () => {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(),
    })),
  }
  const player = new ClipPlayer(context as unknown as AudioContext, buffer(channels) as AudioBuffer)
  return { player, context, source: () => context.createBufferSource.mock.results.at(-1)!.value }
}

describe('pitch-stable slow playback', () => {
  it.each([0.5, 0.75])('preserves 440 Hz, duration and the playhead at %s× in both directions', speed => {
    const { player, context, source } = setup([tone(rate)])
    const detector = new MpmDetector(rate)
    for (const reverse of [false, true]) {
      player.play(reverse ? 1 : 0, { speed, reverse })
      const pcm = source().buffer.getChannelData(0)
      expect(pcm.length).toBe(Math.round(rate / speed))
      expect(source().playbackRate.value).toBe(1)
      for (let offset = 0; offset + 3072 < pcm.length; offset += 4800) {
        const { frequency } = detector.detect(pcm.subarray(offset, offset + 3072))
        expect(Math.abs(centsBetween(frequency, 440))).toBeLessThan(20)
      }
      context.currentTime += 0.5
      expect(player.position).toBeCloseTo(reverse ? 1 - speed * 0.5 : speed * 0.5)
    }
    player.play(0.25, { speed, reverse: false })
    expect(context.createBuffer).toHaveBeenCalledTimes(2)
  })

  it('handles empty and very short inputs', () => {
    expect(stretchPcm(new Float32Array(), rate, 0.5)).toHaveLength(0)
    expect(stretchPcm(Float32Array.of(1), rate, 0.5)).toEqual(Float32Array.of(1, 1))
  })
})

describe('clip playback in original time coordinates', () => {
  it('fades between directions at the playhead, preserving both channels and reusing the reverse buffer', () => {
    const { player, context, source } = setup()
    player.play(1, { speed: 1, reverse: false })
    const forward = source()
    const envelope = context.createGain.mock.results[0].value
    expect(envelope.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 0.008)
    context.currentTime = 0.5
    expect(player.position).toBe(1.5)
    player.play(player.position, { speed: 1, reverse: true })
    expect(envelope.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 0.508)
    expect(forward.stop).toHaveBeenCalledWith(0.508)
    expect(forward.disconnect).not.toHaveBeenCalled()
    forward.onended()
    expect(forward.disconnect).toHaveBeenCalledOnce()
    expect(envelope.disconnect).toHaveBeenCalledOnce()
    expect(source().start).toHaveBeenCalledWith(0.5, 2.5)
    expect(source().buffer.getChannelData(1)[0]).toBe(forward.buffer.getChannelData(1).at(-1))
    context.currentTime = 1.25
    expect(player.pause()).toBe(0.75)
    context.currentTime = 5
    expect(player.position).toBe(0.75)
    player.play(0, { speed: 1, reverse: true })
    expect(context.createBuffer).toHaveBeenCalledOnce()
    expect(player.position).toBe(4)
    const last = source()
    player.dispose()
    expect(last.stop).toHaveBeenCalledOnce()
    last.onended()
    expect(last.disconnect).toHaveBeenCalledOnce()
    expect(player.playing).toBe(false)
  })

  it.each([false, true])('wraps the clock with the native A/B loop (reverse = %s)', reverse => {
    const { player, context, source } = setup()
    player.play(0, { speed: 0.5, reverse, a: 0.5, b: 2 })
    expect(source().loop).toBe(true)
    expect(source().buffer.duration).toBe(3)
    expect(player.position).toBe(reverse ? 2 : 0.5)
    context.currentTime = 7
    expect(player.position).toBe(reverse ? 1.5 : 1)
  })

  it('disconnects on natural end and starts again from the opposite boundary', () => {
    const { player, source } = setup()
    player.play(0, { speed: 1, reverse: false })
    source().onended()
    expect(player.playing).toBe(false)
    expect(player.position).toBe(4)
    expect(source().disconnect).toHaveBeenCalledOnce()
    player.play(player.position, { speed: 1, reverse: false })
    expect(player.position).toBe(0)
  })

  it.each([0.3, 0.08])('crossfades a %s s loop without a step at the seam or shortening the period', duration => {
    const input = tone(Math.round(duration * rate), 434)
    const original = input.slice()
    const loop = crossfadeLoop(input, rate)
    expect(Math.abs(input[0] - input[input.length - 1])).toBeGreaterThan(0.2)
    expect(loop.length).toBe(input.length)
    let step = 0
    for (let i = 0; i < loop.length; i++) step = Math.max(step, Math.abs(loop[i] - loop[(i + 1) % loop.length]))
    expect(step).toBeLessThan(0.06)
    expect(input).toEqual(original)
  })

  it('sets either loop point first, preserving the other and sorting crossed points', () => {
    const options = { speed: 1, reverse: false }
    expect(setLoopPoint(options, 'b', 3)).toEqual({ a: 0, b: 3 })
    expect(setLoopPoint({ ...options, b: 3 }, 'a', 1)).toEqual({ a: 1, b: 3 })
    expect(setLoopPoint({ ...options, b: 3 }, 'a', 4)).toEqual({ a: 3, b: 4 })
    expect(setLoopPoint({ ...options, a: 3 }, 'b', 1)).toEqual({ a: 1, b: 3 })
  })
})
