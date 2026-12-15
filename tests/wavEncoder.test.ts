import { describe, expect, it } from 'vitest'
import { encodeWav } from '../src/audio/wavEncoder'

describe('mono PCM WAV', () => {
  it('writes a complete little-endian RIFF header and signed audio samples', async () => {
    const wav = encodeWav(new Float32Array([-2, -1, -0.5, 0, 0.5, 1, 2]), 48000)
    const buffer = await wav.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    const fourCC = (offset: number) => new TextDecoder().decode(bytes.subarray(offset, offset + 4))
    const data = new DataView(buffer)
    expect(wav.type).toBe('audio/wav')
    expect(wav.size).toBe(58)
    expect([0, 8, 12, 36].map(fourCC)).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
    expect(data.getUint32(4, true)).toBe(50)
    expect(data.getUint32(16, true)).toBe(16)
    expect(data.getUint16(20, true)).toBe(1)
    expect(data.getUint16(22, true)).toBe(1)
    expect(data.getUint32(24, true)).toBe(48000)
    expect(data.getUint32(28, true)).toBe(96000)
    expect(data.getUint16(32, true)).toBe(2)
    expect(data.getUint16(34, true)).toBe(16)
    expect(data.getUint32(40, true)).toBe(14)
    expect(Array.from({ length: 7 }, (_, i) => data.getInt16(44 + i * 2, true))).toEqual(
      [-32768, -32768, -16384, 0, 16384, 32767, 32767],
    )
  })

  it('preserves order across partial recording chunks and encodes empty PCM', async () => {
    const first = new Float32Array([0.25, 0.5, 0.75])
    const second = new Float32Array([-0.5, -0.75])
    const chunked = await encodeWav([first.subarray(1), second], 44100).arrayBuffer()
    const flat = await encodeWav(new Float32Array([0.5, 0.75, -0.5, -0.75]), 44100).arrayBuffer()
    expect(new Uint8Array(chunked)).toEqual(new Uint8Array(flat))
    expect(encodeWav([], 44100).size).toBe(44)
  })

  it('encodes a five-second snapshot at the original rate', () => {
    expect(encodeWav(new Float32Array(240000), 48000).size).toBe(480044)
  })

  it.each([0, -1, 44100.5, NaN, Infinity])('rejects invalid sample rate %f', rate => {
    expect(() => encodeWav([], rate)).toThrow(RangeError)
  })
})