import { describe, expect, it, vi } from 'vitest'
import { ClipPlayer } from '../src/audio/clipPlayer'

function setup() {
  const channels = [Float32Array.of(1, 2, 3, 4), Float32Array.of(5, 6, 7, 8)]
  function buffer(data: Float32Array[]) {
    return { duration: 4, numberOfChannels: 2, sampleRate: 1, length: 4, getChannelData: (i: number) => data[i] }
  }
  const context = {
    currentTime: 0,
    createBuffer: vi.fn(() => buffer(channels.map(channel => new Float32Array(channel.length)))),
    createBufferSource: vi.fn(() => ({
      playbackRate: { value: 1 }, loopStart: 0, loopEnd: 0, loop: false,
      buffer: buffer(channels), onended: () => {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(),
    })),
  }
  const player = new ClipPlayer(context as unknown as AudioContext, buffer(channels) as AudioBuffer)
  return { player, context, source: () => context.createBufferSource.mock.results.at(-1)!.value }
}

describe('clip playback in original time coordinates', () => {
  it('switches direction at the playhead, preserving both channels and reusing the reverse buffer', () => {
    const { player, context, source } = setup()
    player.play(1, { speed: 0.5, reverse: false })
    const forward = source()
    context.currentTime = 1
    expect(player.position).toBe(1.5)
    player.play(player.position, { speed: 0.75, reverse: true })
    expect(forward.stop).toHaveBeenCalledOnce()
    expect(forward.disconnect).toHaveBeenCalledOnce()
    expect(source().start).toHaveBeenCalledWith(1, 2.5)
    expect([...source().buffer.getChannelData(1)]).toEqual([8, 7, 6, 5])
    expect([...forward.buffer.getChannelData(1)]).toEqual([5, 6, 7, 8])
    context.currentTime = 2
    expect(player.pause()).toBe(0.75)
    context.currentTime = 5
    expect(player.position).toBe(0.75)
    player.play(0, { speed: 1, reverse: true })
    expect(context.createBuffer).toHaveBeenCalledOnce()
    expect(player.position).toBe(4)
    const last = source()
    player.dispose()
    expect(last.stop).toHaveBeenCalledOnce()
    expect(last.disconnect).toHaveBeenCalledOnce()
    expect(player.playing).toBe(false)
  })

  it.each([false, true])('wraps the clock with the native A/B loop (reverse = %s)', reverse => {
    const { player, context, source } = setup()
    player.play(0, { speed: 0.5, reverse, a: 0.5, b: 2 })
    expect(source()).toMatchObject({ loop: true, loopStart: reverse ? 2 : 0.5, loopEnd: reverse ? 3.5 : 2 })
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
})
