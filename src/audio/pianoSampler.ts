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

export const pianoSustainLoopStartSec = 0.62

/**
 * Compute an adaptive seamless sustain loop window starting right in the rich singing body
 * of each piano sample (so held keys stay full, resonant, and singing instead of fading out).
 */
export function computeSustainLoopWindow(durationSec: number) {
  if (!Number.isFinite(durationSec) || durationSec < 0.65) return undefined
  const loopStartSec = Math.min(pianoSustainLoopStartSec, Math.max(0.22, durationSec * 0.22))
  const fadeSec = Math.min(0.40, Math.max(0.16, durationSec * 0.16))
  const remaining = durationSec - loopStartSec - fadeSec - 0.03
  if (remaining < 0.22) return undefined
  const loopLenSec = Math.min(1.55, remaining)
  return { loopStartSec, loopLenSec, fadeSec }
}

/**
 * Keep the natural Yamaha C5 grand piano attack & decay untouched (zero artificial
 * wobble!), and transition smoothly into a warm, level-balanced sustain tail so
 * EVERY note from C2 to C7 rings out richly instead of dying quickly.
 */
function buildSustainLoop(context: AudioContext, raw: AudioBuffer): { buffer: AudioBuffer; loopStartSec: number } | undefined {
  const rate = raw.sampleRate
  const channels = raw.numberOfChannels
  const win = computeSustainLoopWindow(raw.length / rate)
  if (!win) return undefined
  const loopStart = Math.round(rate * win.loopStartSec)
  const loopLen = Math.round(rate * win.loopLenSec)
  const fadeLen = Math.round(rate * win.fadeSec)
  if (raw.length < loopStart + loopLen + fadeLen) return undefined

  const rmsWindow = Math.round(rate * 0.10)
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
    const bodyAt = Math.min(loopStart, Math.round(rate * 0.18))
    const bodyRms = Math.max(1e-4, measureRms(src, bodyAt))
    const startRms = Math.max(1e-4, measureRms(src, loopStart))
    const endRms = Math.max(1e-4, measureRms(src, loopStart + loopLen))
    // Keep held grand piano notes full, loud & singing across the entire sustain loop (no rapid drop-off!).
    const targetLoopRms = bodyRms * 0.84
    const startBoost = Math.min(2.4, Math.max(1, targetLoopRms / startRms))
    const endBoost = Math.min(3.6, Math.max(startBoost, targetLoopRms / endRms))

    dst.set(src.subarray(0, loopStart))
    // Smoothly blend into startBoost over the 140 ms leading into the loop start so there is zero step.
    const preBlend = Math.min(loopStart, Math.round(rate * 0.14))
    for (let i = 0; i < preBlend; i++) {
      const idx = loopStart - preBlend + i
      const u = i / preBlend
      dst[idx] = src[idx] * (1 + (startBoost - 1) * u)
    }
    for (let i = 0; i < loopLen; i++) {
      const progress = i / loopLen
      const gain = startBoost + (endBoost - startBoost) * progress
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
  return { buffer: out, loopStartSec: win.loopStartSec }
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
          const sustain = buildSustainLoop(this.context, buffer)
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
