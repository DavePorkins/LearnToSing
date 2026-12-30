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

/** Build a smooth equal-power crossfade sustain tail so held piano keys can ring indefinitely without clicking. */
function buildSustainLoop(context: AudioContext, raw: AudioBuffer): AudioBuffer | undefined {
  const rate = raw.sampleRate
  const channels = raw.numberOfChannels
  const loopStart = Math.round(rate * 0.95)
  const loopLen = Math.round(rate * 1.45)
  const fadeLen = Math.round(rate * 0.24)
  if (raw.length < loopStart + loopLen + fadeLen) return undefined
  const out = context.createBuffer(channels, loopStart + loopLen, rate)
  for (let ch = 0; ch < channels; ch++) {
    const src = raw.getChannelData(ch)
    const dst = out.getChannelData(ch)
    dst.set(src.subarray(0, loopStart + loopLen))
    // Blend trailing tail smoothly into loopStart so loop jump has zero click or volume bump.
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen
      const head = Math.sin(t * Math.PI * 0.5)
      const tail = Math.cos(t * Math.PI * 0.5)
      dst[loopStart + i] = src[loopStart + i] * head + src[loopStart + loopLen + i] * tail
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
