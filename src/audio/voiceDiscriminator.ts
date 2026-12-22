import { MpmDetector } from './mpm'
import { centsBetween } from './pitchMath'
import type { PitchFrame, ReferenceTone } from './pitchProtocol'

const referenceTolerance = 8
const nearUnisonTolerance = 22
const minRms = 0.0012
const notchQ = 16

export function referenceFrequency(tone: ReferenceTone, at: number) {
  if (tone.glideEnd <= tone.at || at >= tone.glideEnd) return tone.targetHz
  const progress = Math.max(0, (at - tone.at) / (tone.glideEnd - tone.at))
  return tone.referenceHz * (tone.targetHz / tone.referenceHz) ** progress
}

/** Reuses its windows and pitch workspace throughout analysis. */
export class VoiceDiscriminator {
  private readonly filtered: Float32Array
  readonly filteredPitch: Float32Array
  private readonly window: Float32Array
  private readonly probeScale: number
  private readonly detector: MpmDetector
  private readonly residual = { frequency: 0, clarity: 0, rms: 0, peak: 0 }
  private readonly pitchHistory = new Float64Array(16)
  private cursor = 0
  private onset = 0
  private baselineRms = 0
  private baselineRatio = 0
  private referenceId = -1
  private referenceAt = -Infinity

  constructor(private readonly sampleRate: number, analysisLength: number, pitchLength: number) {
    this.filtered = new Float32Array(analysisLength)
    this.filteredPitch = this.filtered.subarray(analysisLength - pitchLength)
    this.detector = new MpmDetector(sampleRate, { minHz: 64, maxHz: 1450, clarityThreshold: 0.78, minRms })
    this.window = new Float32Array(pitchLength)
    let sum = 0
    for (let i = 0; i < pitchLength; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (pitchLength - 1))
      sum += this.window[i]
    }
    this.probeScale = 2 / (sum * sum)
    this.pitchHistory.fill(NaN)
  }

  reset() {
    this.referenceId = -1
    this.referenceAt = -Infinity
    this.cursor = 0
    this.pitchHistory.fill(NaN)
    this.onset = this.baselineRms = this.baselineRatio = 0
  }

  /** Classify the raw/AEC pitch. Returns true only for recovery of a distinct pitch. */
  analyze(samples: Float32Array, pitch: Float32Array, frame: PitchFrame, tone: ReferenceTone,
    referenceHz: number, availableSamples: number, otherTones: readonly ReferenceTone[]) {
    if (tone.id !== this.referenceId || tone.at !== this.referenceAt) {
      this.reset()
      this.referenceId = tone.id
      this.referenceAt = tone.at
    }
    const time = frame.timestamp
    const offset = frame.frequency > 0 ? centsBetween(frame.frequency, referenceHz) : Infinity
    const matches = Math.abs(offset) <= referenceTolerance
    const gliding = time - 0.064 < tone.glideEnd && tone.glideEnd > tone.at
    const glideStartHz = referenceFrequency(tone, time - 0.064)
    const glideEndHz = referenceFrequency(tone, time)
    const glideLow = Math.min(glideStartHz, glideEndHz) * 0.995
    const glideHigh = Math.max(glideStartHz, glideEndHz) * 1.005
    const followsGlide = gliding && frame.frequency >= glideLow && frame.frequency <= glideHigh

    const frequency = matches ? frame.frequency : referenceHz
    const fundamental = this.goertzel(pitch, frequency)
    const overtones = this.goertzel(pitch, frequency * 2) + this.goertzel(pitch, frequency * 3)
      + this.goertzel(pitch, frequency * 4)
    const ratio = overtones / Math.max(1e-10, fundamental)
    const spread = this.spread(offset)

    if (matches && !gliding && (!this.baselineRms || time - this.onset <= 0.224)) {
      if (!this.baselineRms) this.onset = time
      this.baselineRms = Math.max(this.baselineRms, frame.rms)
      this.baselineRatio = Math.max(this.baselineRatio, ratio)
    }
    const stepUp = this.baselineRms > 0 && frame.rms > Math.max(this.baselineRms * 1.22, this.baselineRms + minRms)
    const richer = ratio > Math.max(0.018, this.baselineRatio + 0.014, this.baselineRatio * 1.35)
      && overtones > minRms * minRms
    // At unison the notch would remove both fundamentals. Keep the unfiltered
    // pitch whenever the mic signal plausibly contains a voice, even a steady one.
    // A gain change alone can be caused by moving the loudspeaker.
    if (matches && !gliding && (richer || (stepUp && spread >= 1.5))) return false
    // Near unison, require both harmonic evidence and a level above the speaker baseline.
    if (!gliding && Math.abs(offset) <= nearUnisonTolerance && richer
      && frame.rms > Math.max(this.baselineRms * 1.08, minRms * 3)) return false

    // A mixed window can yield a subharmonic or no MPM candidate at all. Look
    // for the reference's energy as well as a direct fundamental match.
    const highPartials = referenceHz < 65 && overtones >= 0.6 * frame.rms * frame.rms
    const hasEcho = fundamental > minRms * minRms && fundamental >= 0.18 * frame.rms * frame.rms
    if (!matches && !followsGlide && !hasEcho && !highPartials) return false

    // Decide whether the original pitch is consistent with the playback before
    // probing for a different note. A missing notch residual is not voice evidence.
    frame.isLikelyReference = matches || followsGlide || frame.frequency <= 0
      || this.matchesReference(frame.frequency, tone, referenceHz, time, otherTones)
    if (followsGlide) return false

    this.notch(samples, availableSamples, referenceHz)
    this.detector.detect(this.filteredPitch, this.residual)
    const residualHz = this.residual.frequency
    if (residualHz > 0 && this.residual.rms >= minRms && this.residual.clarity >= 0.78
      // The notch rings slightly detuned at level steps. Near-unison voice
      // evidence was already checked above on the unfiltered waveform.
      && Math.abs(centsBetween(residualHz, referenceHz)) > nearUnisonTolerance
      && !(gliding && residualHz >= glideLow && residualHz <= glideHigh)
      && !this.matchesReference(residualHz, tone, referenceHz, time, otherTones)) {
      frame.frequency = residualHz
      frame.clarity = this.residual.clarity
      frame.isLikelyReference = false
      return true
    }

    return false
  }

  private spread(offset: number) {
    // Missing/off-note frames age out old evidence just like in-range frames.
    this.pitchHistory[this.cursor] = Math.abs(offset) <= 35 ? offset : NaN
    this.cursor = (this.cursor + 1) % this.pitchHistory.length
    let low = Infinity
    let high = -Infinity
    let displaced = 0
    for (let i = 0; i < this.pitchHistory.length; i++) {
      const cents = this.pitchHistory[i]
      if (!Number.isFinite(cents)) continue
      low = Math.min(low, cents)
      high = Math.max(high, cents)
      if (Math.abs(cents) >= 1) displaced++
    }
    // A gain step perturbs MPM only while it crosses the 64 ms window.
    return displaced >= 5 ? high - low : 0
  }

  private matchesReference(hz: number, selected: ReferenceTone, referenceHz: number, time: number,
    tones: readonly ReferenceTone[]) {
    // Residual overtones, including the fourth partial, can outlast the first
    // three harmonics after filtering.
    if (this.isReferencePartial(hz, referenceHz)) return true
    for (let i = 0; i < tones.length; i++) {
      const tone = tones[i]
      if (tone !== selected && tone.at <= time && time < tone.stopAt + 0.064
        && this.isReferencePartial(hz, referenceFrequency(tone, time - 0.032))) return true
    }
    return false
  }

  private isReferencePartial(hz: number, referenceHz: number) {
    const multiple = Math.round(hz / referenceHz)
    return multiple >= 1 && multiple <= 4
      && Math.abs(centsBetween(hz, referenceHz * multiple)) <= referenceTolerance
  }

  private goertzel(samples: Float32Array, frequency: number) {
    if (frequency >= this.sampleRate * 0.5) return 0
    const coefficient = 2 * Math.cos(2 * Math.PI * frequency / this.sampleRate)
    let previous = 0
    let older = 0
    for (let i = 0; i < samples.length; i++) {
      const next = samples[i] * this.window[i] + coefficient * previous - older
      older = previous
      previous = next
    }
    return Math.max(0, previous * previous + older * older - coefficient * previous * older) * this.probeScale
  }

  private notch(samples: Float32Array, availableSamples: number, frequency: number) {
    // Prime the filters on the preceding 96 ms before measuring the 64 ms tail.
    const start = samples.length - availableSamples
    for (let i = start; i < samples.length; i++) this.filtered[i] = samples[i]
    for (let harmonic = 1; harmonic <= 3 && harmonic * frequency < this.sampleRate / 2; harmonic++) {
      const angle = 2 * Math.PI * harmonic * frequency / this.sampleRate
      const alpha = Math.sin(angle) / (2 * notchQ)
      const b0 = 1 / (1 + alpha)
      const b1 = -2 * Math.cos(angle) * b0
      const a2 = (1 - alpha) * b0
      let delay1 = 0
      let delay2 = 0
      for (let i = start; i < samples.length; i++) {
        const input = this.filtered[i]
        const output = b0 * input + delay1
        delay1 = b1 * (input - output) + delay2
        delay2 = b0 * input - a2 * output
        this.filtered[i] = output
      }
    }
  }
}
