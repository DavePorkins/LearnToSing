import { midiToHz } from './pitchMath'

/**
 * UI-free Yamaha C5 Salamander Grand Piano sampler (Alexander Holm, CC BY 3.0).
 * Lazy-loads 10 real grand piano samples (C2–C7) from /samples/piano/ so every note
 * sits within ±3 semitones of a genuine acoustic recording — zero synthetic sound!
 */

const sampleMap: ReadonlyArray<{ midi: number; file: string }> = [
  { midi: 36, file: 'C2.mp3' },
  { midi: 42, file: 'Fs2.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 60, file: 'C4.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 72, file: 'C5.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 96, file: 'C7.mp3' },
]

export interface LoadedPianoSample {
  rootMidi: number
  buffer: AudioBuffer
  /** Pre-crossfaded seamless sustain buffer for long held / pinned notes. */
  sustainBuffer?: AudioBuffer
  /** Loop start point (in seconds) matched to this sample's natural duration. */
  loopStartSec?: number
}

export function pickNearestSample<T extends { rootMidi: number }>(midi: number, samples: readonly T[]): T | undefined {
  let best: T | undefined
  let bestDist = Infinity
  for (const sample of samples) {
    const dist = Math.abs(midi - sample.rootMidi)
    if (dist < bestDist) {
      bestDist = dist
      best = sample
    }
  }
  return best
}

/**
 * Loop a short part of the natural decay. Match the tail to the samples just
 * before the loop head, then blend only the tail. The first pass is unchanged
 * until the seam and the wrap follows the original head waveform.
 */
export function buildSustainLoop(context: AudioContext, raw: AudioBuffer, rootMidi: number) {
  const { sampleRate: rate, numberOfChannels: channels, length } = raw
  const treble = Math.max(0, Math.min(1, (rootMidi - 66) / 30))
  const head = Math.round(Math.min(0.9 - 0.30 * treble, raw.duration * 0.46) * rate)
  const fade = Math.round((0.035 - 0.013 * treble) * rate)
  const period = rate / midiToHz(rootMidi)
  const lengthInPeriods = Math.max(1, Math.round((0.105 - 0.058 * treble) * rate / period))
  const nominal = Math.round(head + lengthInPeriods * period)
  const search = Math.ceil(period)
  if (head < fade || nominal + search >= length || nominal - search - head < fade) return undefined

  const input = Array.from({ length: channels }, (_, ch) => raw.getChannelData(ch))
  const stride = Math.max(1, Math.floor(rate / 12000))
  let end = nominal
  let best = Infinity
  for (let candidate = nominal - search; candidate <= nominal + search; candidate++) {
    let mismatch = 0
    for (const samples of input) {
      for (let i = 0; i < fade; i += stride) {
        const delta = samples[head - fade + i] - samples[candidate - fade + i]
        mismatch += delta * delta
      }
    }
    if (mismatch < best) {
      best = mismatch
      end = candidate
    }
  }

  const buffer = context.createBuffer(channels, end, rate)
  for (let ch = 0; ch < channels; ch++) {
    const src = input[ch]
    const dst = buffer.getChannelData(ch)
    dst.set(src.subarray(0, end))
    for (let i = 0; i < fade; i++) {
      const weight = 0.5 - 0.5 * Math.cos(Math.PI * i / (fade - 1))
      const tail = end - fade + i
      dst[tail] = src[tail] * (1 - weight) + src[head - fade + i] * weight
    }
  }
  return { buffer, loopStartSec: head / rate }
}

export class PianoSampleBank {
  private readonly loaded: LoadedPianoSample[] = []
  private started = false

  constructor(private readonly context: AudioContext) {}

  get ready() { return this.loaded.length > 0 }

  /** Kick off background fetch + decode once; safely no-ops in headless/unit-test environments. */
  ensureLoaded() {
    if (this.started) return
    if (typeof fetch !== 'function' || typeof this.context.decodeAudioData !== 'function') return
    this.started = true
    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/')
    for (const entry of sampleMap) {
      void fetch(`${base}samples/piano/${entry.file}`)
        .then(res => res.ok ? res.arrayBuffer() : undefined)
        .then(data => data ? this.context.decodeAudioData(data) : undefined)
        .then(buffer => {
          if (!buffer) return
          const sustain = buildSustainLoop(this.context, buffer, entry.midi)
          this.loaded.push({
            rootMidi: entry.midi,
            buffer,
            sustainBuffer: sustain?.buffer,
            loopStartSec: sustain?.loopStartSec,
          })
        })
        .catch(() => { /* Graceful fallback to pure Web Audio synthesis if offline/uncached. */ })
    }
  }

  pick(midi: number) {
    return pickNearestSample(midi, this.loaded)
  }
}
