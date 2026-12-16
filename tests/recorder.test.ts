import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRecording } from '../src/audio/recorder'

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

function setup() {
  const recorder = new TestRecorder()
  vi.stubGlobal('MediaRecorder', Object.assign(function () { return recorder }, { isTypeSupported: TestRecorder.isTypeSupported }))
  const channel = new MessageChannel()
  const capture = startRecording({ stream: {} as MediaStream, port: channel.port1, sampleRate: 48000 })
  channel.port1.close()
  channel.port2.close()
  return { recorder, capture }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('recording finalization', () => {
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
    channel.port1.start()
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
