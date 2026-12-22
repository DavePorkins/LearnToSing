import type { RecordingInput } from './audioEngine'
import type { RecordingQuality } from './micOptions'
import type { PcmSnapshot, PitchCommand, PitchMessage } from './pitchProtocol'
import { encodeWav } from './wavEncoder'
import { patchWebmDuration } from './webmDuration'

export interface RecordedAudio {
  blob: Blob
  durationMs: number
}

export interface ActiveRecording {
  finished: Promise<RecordedAudio>
  stop(interrupted?: boolean): void
}

const mimeTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
const audioBitsPerSecond = 192000

function createRecorder(stream: MediaStream, mimeType: string) {
  try {
    return new MediaRecorder(stream, { mimeType, audioBitsPerSecond })
  } catch {
    return new MediaRecorder(stream, { mimeType })
  }
}

export function startRecording(input: RecordingInput, quality: RecordingQuality = 'high'): ActiveRecording {
  if (quality === 'lossless') return recordPcm(input)
  if (typeof MediaRecorder !== 'undefined') {
    for (const mimeType of mimeTypes) {
      try {
        if (MediaRecorder.isTypeSupported(mimeType)) return recordMedia(createRecorder(input.stream, mimeType))
      } catch {
        // A browser can advertise a codec it cannot initialize with this stream.
      }
    }
  }
  return recordPcm(input)
}

function recordMedia(recorder: MediaRecorder): ActiveRecording {
  const started = performance.now()
  const chunks: Blob[] = []
  let ended = 0
  let settled = false
  let settle: (error?: Error) => void
  let stopTimeout: ReturnType<typeof setTimeout> | undefined
  const finished = new Promise<RecordedAudio>((resolve, reject) => {
    settle = error => {
      if (settled) return
      settled = true
      clearTimeout(stopTimeout)
      recorder.ondataavailable = recorder.onerror = recorder.onstop = null
      if (error || !chunks.length) {
        reject(error ?? new Error('Recording contains no audio'))
        return
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type })
      const durationMs = Math.round((ended || performance.now()) - started)
      if (blob.type.startsWith('audio/webm')) {
        void patchWebmDuration(blob, durationMs).then(
          patched => resolve({ blob: patched, durationMs }), () => resolve({ blob, durationMs }),
        )
      } else {
        resolve({ blob, durationMs })
      }
    }
    recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
    recorder.onerror = () => settle(new Error('MediaRecorder failed'))
    recorder.onstop = () => settle()
  })
  recorder.start(1000)
  return {
    finished,
    stop() {
      if (settled || stopTimeout !== undefined) return
      ended = performance.now()
      stopTimeout = setTimeout(() => settle(new Error('Recording did not finish')), 2500)
      if (recorder.state === 'inactive') return
      try {
        recorder.requestData()
      } catch {
        // stop still requests the final data on browsers without requestData.
      }
      try {
        recorder.stop()
      } catch {
        settle(new Error('Recording could not stop'))
      }
    },
  }
}

function recordPcm({ port, sampleRate }: RecordingInput): ActiveRecording {
  const chunks: Float32Array[] = []
  let sampleCount = 0
  let stopTimeout: ReturnType<typeof setTimeout> | undefined
  let finish: () => void
  const finished = new Promise<RecordedAudio>((resolve, reject) => {
    const receive = ({ data }: MessageEvent<PitchMessage>) => {
      if (data.type === 'record-chunk') {
        chunks.push(data.samples.subarray(0, data.length))
        sampleCount += data.length
      }
      if (data.type === 'record-end') finish()
    }
    finish = () => {
      clearTimeout(stopTimeout)
      port.removeEventListener('message', receive)
      if (!sampleCount) {
        reject(new Error('Recording contains no audio'))
        return
      }
      try {
        resolve({ blob: encodeWav(chunks, sampleRate), durationMs: Math.round(sampleCount * 1000 / sampleRate) })
      } catch (error) {
        reject(error)
      }
    }
    port.addEventListener('message', receive)
    port.start()
    port.postMessage({ type: 'record-start' } satisfies PitchCommand)
  })
  return {
    finished,
    stop(interrupted = false) {
      if (stopTimeout) return
      port.postMessage({ type: 'record-stop' } satisfies PitchCommand)
      stopTimeout = setTimeout(() => finish(), interrupted ? 250 : 1500)
    },
  }
}

export function recordSnapshot({ samples, sampleRate }: PcmSnapshot): RecordedAudio {
  return { blob: encodeWav(samples, sampleRate), durationMs: Math.round(samples.length * 1000 / sampleRate) }
}
