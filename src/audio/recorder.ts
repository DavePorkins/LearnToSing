import type { RecordingInput } from './audioEngine'
import type { PcmSnapshot, PitchCommand, PitchMessage } from './pitchProtocol'
import { encodeWav } from './wavEncoder'

export interface RecordedAudio {
  blob: Blob
  durationMs: number
}

export interface ActiveRecording {
  finished: Promise<RecordedAudio>
  stop(interrupted?: boolean): void
}

const mimeTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']

export function startRecording(input: RecordingInput): ActiveRecording {
  if (typeof MediaRecorder !== 'undefined') {
    for (const mimeType of mimeTypes) {
      try {
        if (MediaRecorder.isTypeSupported(mimeType)) return recordMedia(new MediaRecorder(input.stream, { mimeType }))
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
  recorder.start(1000)
  const finished = new Promise<RecordedAudio>((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
    recorder.onerror = () => reject(new Error('MediaRecorder failed'))
    recorder.onstop = () => {
      if (!chunks.length) {
        reject(new Error('Recording contains no audio'))
        return
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type })
      resolve({ blob, durationMs: Math.round((ended || performance.now()) - started) })
    }
  })
  return {
    finished,
    stop() {
      if (recorder.state === 'inactive') return
      ended = performance.now()
      recorder.stop()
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
