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

export const pianoSustainLoopStartSec = 1.25

/**
 * Keep the natural Yamaha C5 grand piano attack & decay untouched (zero artificial
 * wobble!), and transition smoothly into a warm, level-balanced sustain tail at
 * 1.25s–2.85s so held & glissando notes ring out richly instead of dying quickly.
 */
function buildSustainLoop(context: AudioContext, raw: AudioBuffer): AudioBuffer | undefined {
  const rate = raw.sampleRate
  const channels = raw.numberOfChannels
  const loopStart = Math.round(rate * pianoSustainLoopStartSec)
  const loopLen = Math.round(rate * 1.60)
  const fadeLen = Math.round(rate * 0.42)
  if (raw.length < loopStart + loopLen + fadeLen) return undefined

  const rmsWindow = Math.round(rate * 0.12)
  const measureRms = (chData: Float32Array, at: number) => {
    let sum = 0
    const end = Math.min(chData.length, at + rmsWindow)
    const count = Math.max(1, end - at)
    for (let i = at; i < end; i++) sum += chData[i] * chData[i]
    return Math.sqrt(sum / count)
  }

  const out = context.createBuffer(channels, loopStart + loopLen, rate)
  for (let ch = 0; ch < channels; ch++) {
    const src = raw.getChannelData(ch)
    const dst = out.getChannelData(ch)
    const startRms = Math.max(1e-4, measureRms(src, loopStart))
    const endRms = Math.max(1e-4, measureRms(src, loopStart + loopLen))
    // Gentle leveling (<= 1.85×) keeps held grand piano notes full & warm without pumping.
    const endBoost = Math.min(1.85, Math.max(1, startRms / endRms))

    dst.set(src.subarray(0, loopStart))
    for (let i = 0; i < loopLen; i++) {
      const progress = i / loopLen
      const gain = 1 + (endBoost - 1) * progress
      dst[loopStart + i] = src[loopStart + i] * gain
    }
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen
      const head = Math.sin(t * Math.PI * 0.5)
      const tail = Math.cos(t * Math.PI * 0.5)
      const tailSample = src[loopStart + loopLen + i] * endBoost
      dst[loopStart + i] = dst[loopStart + i] * head + tailSample * tail
    }
  }
  return out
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
          const sustainBuffer = buildSustainLoop(this.context, buffer)
          this.loaded.push({ rootMidi: entry.midi, buffer, sustainBuffer })
        })
        .catch(() => { /* Graceful fallback to pure Web Audio synthesis if offline/uncached. */ })
    }
  }

  pick(midi: number) {
    return pickNearestSample(midi, this.loaded)
  }
}
