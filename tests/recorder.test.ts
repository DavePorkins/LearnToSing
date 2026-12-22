import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRecording } from '../src/audio/recorder'
import { patchWebmDuration } from '../src/audio/webmDuration'

class TestRecorder {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/mp4'
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void
  emitTail = true
  emitStop = true

  start() { this.state = 'recording' }
  requestData = vi.fn()
  stop() {
    this.state = 'inactive'
    if (!this.emitStop) return
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(this.emitTail ? ['final audio'] : []) })
      this.onstop?.()
    })
  }
}

function setup(rejectBitrate = false) {
  const recorder = new TestRecorder()
  const create = vi.fn(function (_stream: MediaStream, options: MediaRecorderOptions) {
    if (rejectBitrate && options.audioBitsPerSecond) throw new TypeError('Unsupported bitrate option')
    return recorder
  })
  vi.stubGlobal('MediaRecorder', Object.assign(create, { isTypeSupported: TestRecorder.isTypeSupported }))
  const channel = new MessageChannel()
  const capture = startRecording({ stream: {} as MediaStream, port: channel.port1, sampleRate: 48000 })
  channel.port1.close()
  channel.port2.close()
  return { recorder, capture, create }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('recording finalization', () => {
  it('requests 192 kbps Opus and retries without the bitrate if rejected', async () => {
    const { capture, create } = setup(true)
    expect(create.mock.calls.map(([, options]) => options)).toEqual([
      { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 },
      { mimeType: 'audio/webm;codecs=opus' },
    ])
    capture.stop()
    await capture.finished
  })

  it('starts the incoming port itself when capturing lossless 16-bit PCM WAV', async () => {
    const create = vi.fn(() => new TestRecorder())
    vi.stubGlobal('MediaRecorder', Object.assign(create, { isTypeSupported: () => true }))
    const channel = new MessageChannel()
    const start = vi.spyOn(channel.port1, 'start')
    channel.port2.onmessage = ({ data }) => {
      if (data.type !== 'record-stop') return
      channel.port2.postMessage({ type: 'record-chunk', samples: new Float32Array([0.25, -0.25]), length: 2 })
      channel.port2.postMessage({ type: 'record-end' })
    }
    try {
      const capture = startRecording({ stream: {} as MediaStream, port: channel.port1, sampleRate: 48000 }, 'lossless')
      expect(start).toHaveBeenCalledOnce()
      capture.stop()
      const { blob } = await capture.finished
      expect(create).not.toHaveBeenCalled()
      expect(blob.type).toBe('audio/wav')
    } finally {
      channel.port1.close()
      channel.port2.close()
    }
  })

  it('patches a WebM assembled from multiple browser chunks before returning it', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(100).mockReturnValueOnce(46100)
    const { recorder, capture } = setup()
    recorder.mimeType = 'audio/webm;codecs=opus'
    recorder.ondataavailable?.({ data: new Blob([webmHeader.slice(0, 10)]) })
    recorder.ondataavailable?.({ data: new Blob([webmHeader.slice(10), cluster]) })
    recorder.emitTail = false
    capture.stop()
    const { blob, durationMs } = await capture.finished
    expect(durationMs).toBe(46000)
    expect(blob.type).toBe(recorder.mimeType)
    expect(new DataView(await blob.arrayBuffer()).getFloat64(26)).toBe(46000)
  })

  it('requests a flush and waits for the final chunk and stop event', async () => {
    const { recorder, capture } = setup()
    recorder.ondataavailable?.({ data: new Blob(['first ']) })
    capture.stop()
    capture.stop()
    const { blob } = await capture.finished
    expect(recorder.requestData).toHaveBeenCalledTimes(1)
    expect(blob.type).toBe('audio/mp4')
    expect(await blob.text()).toBe('first final audio')
  })

  it('reports an empty browser capture as an error', async () => {
    const { recorder, capture } = setup()
    recorder.emitTail = false
    capture.stop()
    await expect(capture.finished).rejects.toThrow('contains no audio')
  })

  it('settles when a browser never sends the stop event', async () => {
    vi.useFakeTimers()
    const { recorder, capture } = setup()
    recorder.emitStop = false
    capture.stop()
    const stopped = expect(capture.finished).rejects.toThrow('did not finish')
    await vi.advanceTimersByTimeAsync(2500)
    await stopped
  })

  it('encodes the last PCM chunk from browsers without a supported MediaRecorder', async () => {
    vi.stubGlobal('MediaRecorder', undefined)
    const channel = new MessageChannel()
    channel.port2.onmessage = ({ data }) => {
      if (data.type !== 'record-stop') return
      channel.port2.postMessage({ type: 'record-chunk', samples: new Float32Array([0.5, -0.5, 0]), length: 2 })
      channel.port2.postMessage({ type: 'record-end' })
    }
    try {
      const capture = startRecording({ stream: {} as MediaStream, port: channel.port1, sampleRate: 44100 })
      capture.stop()
      const { blob } = await capture.finished
      const wav = new DataView(await blob.arrayBuffer())
      expect(blob.type).toBe('audio/wav')
      expect(wav.getUint32(40, true)).toBe(4)
      expect(wav.getInt16(44, true)).toBe(16384)
      expect(wav.getInt16(46, true)).toBe(-16384)
    } finally {
      channel.port1.close()
      channel.port2.close()
    }
  })
})

const webmHeader = new Uint8Array([
  0x1a, 0x45, 0xdf, 0xa3, 0x80, // EBML
  0x18, 0x53, 0x80, 0x67, 0xff, // Unknown-sized Segment
  0x15, 0x49, 0xa9, 0x66, 0x88, // Info
  0x2a, 0xd7, 0xb1, 0x84, 0, 0x0f, 0x42, 0x40, // 1 ms timestamp scale
])
const cluster = new Uint8Array([0x1f, 0x43, 0xb6, 0x75, 0x83, 0xe7, 0x81, 0])

describe('WebM duration', () => {
  it.each([true, false])('fills missing Info duration with unknown segment size %s', async unknown => {
    const header = webmHeader.slice()
    if (!unknown) header[9] = 0x80 | (header.length - 10 + cluster.length)
    header[20] = 0x07 // 0.475712 ms timestamp scale
    const blob = new Blob([header, cluster], { type: 'audio/webm' })
    const patched = await patchWebmDuration(blob, 46000)
    const result = new Uint8Array(await patched.arrayBuffer())
    expect(result[9]).toBe(unknown ? 0xff : header[9] + 11)
    expect(result[14]).toBe(0x93)
    expect(result.slice(23, 26)).toEqual(new Uint8Array([0x44, 0x89, 0x88]))
    expect(new DataView(result.buffer).getFloat64(26) * 0.475712).toBeCloseTo(46000)
    expect(result.slice(-cluster.length)).toEqual(cluster)
    expect(await patchWebmDuration(patched, 2000)).toBe(patched)
  })

  it('repairs a zero-duration float32 without shifting existing data', async () => {
    const header = webmHeader.slice()
    header[14] += 7
    const field = new Uint8Array([0x44, 0x89, 0x84, 0, 0, 0, 0])
    const blob = new Blob([header, field, cluster], { type: 'audio/webm' })
    const patched = await patchWebmDuration(blob, 1000)
    expect(patched.size).toBe(blob.size)
    expect(new DataView(await patched.arrayBuffer()).getFloat32(26)).toBe(1000)
  })

  it('leaves unrecognizable or truncated input intact', async () => {
    for (const blob of [new Blob(['audio']), new Blob([webmHeader.slice(0, -1)])]) {
      expect(await patchWebmDuration(blob, 1000)).toBe(blob)
    }
  })
})
