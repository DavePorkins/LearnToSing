type Samples = Float32Array | readonly Float32Array[]

/** Encode mono, signed 16-bit little-endian PCM. Accepts chunks without joining the float data. */
export function encodeWav(samples: Samples, sampleRate: number): Blob {
  const chunks = samples instanceof Float32Array ? [samples] : samples
  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const byteCount = sampleCount * 2
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || sampleRate > 0x7fffffff || byteCount > 0xffffffff - 36) {
    throw new RangeError('PCM exceeds WAV format limits')
  }

  const buffer = new ArrayBuffer(44 + byteCount)
  const view = new DataView(buffer)
  view.setUint32(0, 0x52494646) // RIFF
  view.setUint32(4, 36 + byteCount, true)
  view.setUint32(8, 0x57415645) // WAVE
  view.setUint32(12, 0x666d7420) // fmt
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x64617461) // data
  view.setUint32(40, byteCount, true)

  let offset = 44
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const bounded = Math.max(-1, Math.min(1, sample))
      view.setInt16(offset, Math.round(bounded * (bounded < 0 ? 32768 : 32767)), true)
      offset += 2
    }
  }
  return new Blob([buffer], { type: 'audio/wav' })
}
