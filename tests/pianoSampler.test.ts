import { describe, expect, it } from 'vitest'
import { buildSustainLoop, pickNearestSample } from '../src/audio/pianoSampler'
import { midiToHz } from '../src/audio/pitchMath'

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

  it.each([36, 60, 96])('preserves the attack and avoids a swell or step at the loop seam for MIDI %s', midi => {
    const sampleRate = 24000
    const length = sampleRate * 2
    const hz = midiToHz(midi)
    function buffer(channelCount: number, frames: number, rate: number) {
      const channels = Array.from({ length: channelCount }, () => new Float32Array(frames))
      return { duration: frames / rate, length: frames, numberOfChannels: channelCount, sampleRate: rate,
        getChannelData: (channel: number) => channels[channel] } as AudioBuffer
    }
    const raw = buffer(2, length, sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const input = raw.getChannelData(ch)
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate
        const phase = 2 * Math.PI * hz * t + ch * 0.3
        input[i] = Math.exp(-1.35 * t) * (0.65 * Math.sin(phase) + 0.24 * Math.sin(2 * phase))
      }
    }
    const context = { createBuffer: buffer } as unknown as AudioContext
    const loop = buildSustainLoop(context, raw, midi)!
    const head = Math.round(loop.loopStartSec * sampleRate)
    const rms = (values: Float32Array) => Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length)

    for (let ch = 0; ch < 2; ch++) {
      const input = raw.getChannelData(ch)
      const pcm = loop.buffer.getChannelData(ch)
      expect(pcm.subarray(0, head)).toEqual(input.subarray(0, head))
      expect(pcm.at(-1)).toBe(input[head - 1])
      const window = Math.round(0.025 * sampleRate)
      const ratio = rms(pcm.subarray(head, head + window)) / rms(pcm.subarray(-window))
      expect(ratio).toBeGreaterThan(0.9)
      expect(ratio).toBeLessThan(1.13)
    }
  })
})
