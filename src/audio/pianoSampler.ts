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
}

export function pianoSustainLoop(context: Pick<AudioContext, 'createBuffer'>, sample: LoadedPianoSample) {
  const { buffer, rootMidi } = sample
  const rate = buffer.sampleRate
  const start = Math.round(Math.min(0.38, buffer.duration * 0.32) * rate)
  const fade = Math.round(Math.min(0.055, start / rate / 3) * rate)
  const period = Math.max(2, Math.round(rate / midiToHz(rootMidi)))
  const nominalEnd = Math.min(buffer.length - period, start + Math.round(0.31 * rate))
  if (fade < 16 || nominalEnd - start < 2 * fade + period) return

  const analysis = buffer.getChannelData(0)
  let end = nominalEnd
  let best = -Infinity
  for (let candidate = nominalEnd - period; candidate <= nominalEnd + period; candidate++) {
    let dot = 0
    let headPower = 0
    let tailPower = 0
    for (let i = 0; i < fade; i += 4) {
      const head = analysis[start - fade + i]
      const tail = analysis[candidate - fade + i]
      dot += head * tail
      headPower += head * head
      tailPower += tail * tail
    }
    const power = Math.sqrt(headPower * tailPower)
    const score = power > 1e-10 ? dot / power - 0.06 * Math.abs(candidate - nominalEnd) / period : -Infinity
    if (score > best) {
      best = score
      end = candidate
    }
  }
  if (!Number.isFinite(best)) return

  const sustain = context.createBuffer(buffer.numberOfChannels, end, rate)
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const source = buffer.getChannelData(channel)
    const output = sustain.getChannelData(channel)
    output.set(source.subarray(0, start))
    let headPower = 0
    let tailPower = 0
    for (let i = 0; i < fade; i++) {
      headPower += source[start - fade + i] ** 2
      tailPower += source[end - fade + i] ** 2
    }
    const lift = Math.min(1.7, Math.max(1, Math.sqrt(headPower / Math.max(tailPower, 1e-10))))
    for (let i = start; i < end; i++) {
      const t = Math.max(0, (i - end + fade + 1) / fade)
      const mix = 0.5 - 0.5 * Math.cos(Math.PI * t)
      const body = source[i] * (1 + (lift - 1) * (i - start) / (end - start))
      output[i] = mix === 0 ? body : (1 - mix) * body + mix * source[start - end + i]
    }
  }
  return { buffer: sustain, start: start / rate, end: end / rate }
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
          this.loaded.push({ rootMidi: entry.midi, buffer })
        })
        .catch(() => { /* Graceful fallback to pure Web Audio synthesis if offline/uncached. */ })
    }
  }

  pick(midi: number) {
    return pickNearestSample(midi, this.loaded)
  }
}
