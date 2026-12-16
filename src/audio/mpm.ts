export interface MpmOptions {
  minHz?: number
  maxHz?: number
  clarityThreshold?: number
  minRms?: number
}

export interface PitchEstimate {
  frequency: number
  clarity: number
  rms: number
  peak: number
}

export interface VoiceFeatures {
  brightness: number
  vocalFry: number
  stability: number
}

/** Perceptual proxies for live visuals from the same buffer used for pitch. */
export class VoiceTelemetry {
  private readonly binSize: number
  private readonly brightnessScale: number
  private previousFrequency = 0
  private steadiness = 0
  private fryFrames = 0
  private fryConfidence = 0

  constructor(private readonly sampleRate: number) {
    this.binSize = Math.max(1, Math.round(sampleRate * 0.002))
    this.brightnessScale = sampleRate / (2 * Math.PI * 1600)
  }

  update(samples: Float32Array, result: PitchEstimate & VoiceFeatures,
    pulseSamples = samples) {
    let sum = 0
    let energy = 0
    let differenceEnergy = 0
    let previous = samples[0] ?? 0
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]
      const difference = sample - previous
      sum += sample
      energy += sample * sample
      differenceEnergy += difference * difference
      previous = sample
    }
    const mean = sum / Math.max(1, samples.length)
    const acEnergy = Math.max(0, energy - sum * mean)
    const audible = acEnergy > samples.length * 0.0012 ** 2
    // The first difference emphasizes higher frequencies. Normalize by signal power
    // so increasing the microphone gain alone does not increase brightness.
    result.brightness = audible ? Math.min(1, this.brightnessScale * Math.sqrt(differenceEnergy / acEnergy)) : 0
    // A sparse low-rate pulse train can make MPM lock to a much higher partial.
    const pulseStrength = audible ? this.pulseStrength(pulseSamples) : 0
    if (pulseStrength > 0) {
      if (++this.fryFrames >= 5) this.fryConfidence += (pulseStrength - this.fryConfidence) * 0.55
    } else {
      this.fryFrames = 0
      this.fryConfidence = 0
    }
    result.vocalFry = this.fryConfidence

    if (result.vocalFry >= 0.55) result.frequency = 0
    if (result.frequency > 0) {
      const motion = Math.abs(1200 * Math.log2(result.frequency / this.previousFrequency))
      const steady = Math.max(0, 1 - motion / 30)
      this.steadiness += (steady - this.steadiness) * (steady < this.steadiness ? 0.5 : 0.22)
      this.previousFrequency = result.frequency
    } else {
      this.previousFrequency = 0
      this.steadiness = 0
    }
    result.stability = this.steadiness
  }

  reset() {
    this.previousFrequency = 0
    this.steadiness = 0
    this.fryFrames = 0
    this.fryConfidence = 0
  }

  private pulseStrength(samples: Float32Array) {
    let sum = 0
    let energy = 0
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]
      sum += sample
      energy += sample * sample
    }
    const mean = sum / samples.length
    const rms = Math.sqrt(Math.max(0, energy / samples.length - mean * mean))
    if (!(rms >= 0.003)) return 0

    const minPeriod = this.sampleRate / 65 - this.binSize
    const maxPeriod = this.sampleRate / 20 + this.binSize
    let older = 0
    let previous = 0
    let lastPeak = -Infinity
    let lastPeriod = 0
    let runStart = 0
    let intervals = 0
    let prominence = 0
    for (let start = 0; start + this.binSize <= samples.length; start += this.binSize) {
      let peak = 0
      for (let i = start; i < start + this.binSize; i++) peak = Math.max(peak, Math.abs(samples[i] - mean))
      // Require sparse, prominent pulses so low hum and room rumble score poorly.
      if (previous > 2.5 * rms && previous >= older && previous > peak) {
        const period = start - lastPeak
        if (period >= minPeriod && period <= maxPeriod) {
          if (!intervals || Math.abs(period - lastPeriod) > Math.max(period, lastPeriod) * 0.35 + this.binSize) {
            runStart = lastPeak
            intervals = 0
            prominence = 0
          }
          intervals++
          lastPeriod = period
          prominence += previous / rms
        } else {
          intervals = 0
        }
        lastPeak = start
      }
      older = previous
      previous = peak
    }
    // Overlapping hops can see the same burst repeatedly. Require a pulse train
    // spanning at least 60 ms whose last pulse is recent enough to be ongoing.
    if (intervals < 2 || lastPeak - runStart < this.sampleRate * 0.06 || samples.length - lastPeak > maxPeriod) return 0
    return Math.min(1, 0.7 + (prominence / intervals - 2.5) * 0.15)
  }
}

/** McLeod Pitch Method, with reusable workspace sized for the configured sample rate. */
export class MpmDetector {
  private readonly nsdf: Float64Array
  private readonly maxima: Int32Array
  private readonly maxLag: number
  private readonly minHz: number
  private readonly maxHz: number
  private readonly clarityThreshold: number
  private readonly minRms: number

  constructor(private readonly sampleRate: number, options: MpmOptions = {}) {
    const { minHz = 55, maxHz = 1200, clarityThreshold = 0.82, minRms = 0.0012 } = options
    if (!(minHz > 0 && maxHz >= minHz && maxHz <= sampleRate / 2)) {
      throw new RangeError('Invalid MPM frequency range')
    }
    this.minHz = minHz
    this.maxHz = maxHz
    this.maxLag = Math.ceil(sampleRate / minHz)
    this.clarityThreshold = clarityThreshold
    this.minRms = minRms
    this.nsdf = new Float64Array(this.maxLag + 2)
    this.maxima = new Int32Array(this.nsdf.length)
  }

  detect(samples: Float32Array, result: PitchEstimate = { frequency: 0, clarity: 0, rms: 0, peak: 0 }): PitchEstimate {
    let sum = 0
    let energy = 0
    let peak = 0
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]
      sum += sample
      energy += sample * sample
      peak = Math.max(peak, Math.abs(sample))
    }
    const mean = samples.length ? sum / samples.length : 0
    const signalRms = Math.sqrt(Math.max(0, energy / samples.length - mean * mean))
    result.frequency = 0
    result.clarity = 0
    result.rms = samples.length ? Math.sqrt(energy / samples.length) : 0
    result.peak = peak
    const lastLag = Math.min(this.maxLag + 1, Math.floor(samples.length / 2))
    if (signalRms < this.minRms || lastLag <= 2) return result

    const nsdf = this.nsdf
    nsdf[0] = 1
    for (let lag = 1; lag <= lastLag; lag++) {
      let product = 0
      let squares = 0
      for (let i = 0; i < samples.length - lag; i++) {
        const a = samples[i] - mean
        const b = samples[i + lag] - mean
        product += a * b
        squares += a * a + b * b
      }
      nsdf[lag] = squares > 0 ? 2 * product / squares : 0
    }

    // Keep one key maximum per positive lobe, skipping the initial lobe around lag zero.
    let count = 0
    let strongest = 0
    let maximum = 0
    let i = 1
    while (i < lastLag && nsdf[i] > 0) i++
    for (; i <= lastLag; i++) {
      if (nsdf[i] > 0) {
        if (maximum === 0 || nsdf[i] > nsdf[maximum]) maximum = i
      }
      if (maximum && (nsdf[i] <= 0 || i === lastLag)) {
        if (maximum > 1 && maximum < lastLag) {
          this.maxima[count++] = maximum
          strongest = Math.max(strongest, nsdf[maximum])
        }
        maximum = 0
      }
    }

    result.clarity = strongest
    const cutoff = Math.max(this.clarityThreshold, strongest * 0.93)
    for (let k = 0; k < count; k++) {
      const lag = this.maxima[k]
      const middle = nsdf[lag]
      if (middle < cutoff) continue
      const slope = (nsdf[lag + 1] - nsdf[lag - 1]) / 2
      const curvature = nsdf[lag - 1] - 2 * middle + nsdf[lag + 1]
      const offset = curvature === 0 ? 0 : -slope / curvature
      result.clarity = Math.min(1, middle + slope * offset / 2)
      const frequency = this.sampleRate / (lag + offset)
      // Small interpolation error at either boundary is expected. Reject a
      // periodic signal above the range instead of reporting one of its subharmonics.
      if (frequency >= this.minHz * 0.997 && frequency <= this.maxHz * 1.003) {
        result.frequency = Math.max(this.minHz, Math.min(this.maxHz, frequency))
      }
      break
    }
    return result
  }
}

/** Use a lower clarity threshold only after a voiced onset. Visual bridging happens separately. */
export class ContinuousPitchDetector {
  private readonly onset: MpmDetector
  private readonly sustain: MpmDetector
  private lastVoicedAt = -Infinity

  constructor(sampleRate: number) {
    const range = { minHz: 64, maxHz: 1450 }
    this.onset = new MpmDetector(sampleRate, { ...range, clarityThreshold: 0.76 })
    this.sustain = new MpmDetector(sampleRate, { ...range, clarityThreshold: 0.58 })
  }

  detect(samples: Float32Array, result: PitchEstimate, time: number) {
    const detector = time - this.lastVoicedAt < 0.14 ? this.sustain : this.onset
    detector.detect(samples, result)
    if (result.frequency > 0) this.lastVoicedAt = time
  }

  reset() { this.lastVoicedAt = -Infinity }
}

/** Confirm onsets and abrupt jumps, with a longer check for extreme jumps. */
export class SpikeProtector {
  private accepted = 0
  private candidate = 0
  private candidateFrames = 0
  private silentFrames = 0

  update(frequency: number): number {
    if (!(frequency > 0)) {
      this.candidateFrames = 0
      if (++this.silentFrames >= 4) this.accepted = 0
      return 0
    }
    this.silentFrames = 0
    const change = Math.abs(12 * Math.log2(frequency / this.accepted))
    if (change >= 2 - 1e-9) {
      const extreme = this.accepted > 0 && change > 14
      const step = Math.abs(12 * Math.log2(frequency / this.candidate))
      if (this.candidateFrames && step < (extreme ? 0.6 : 1.5)) this.candidateFrames++
      else {
        this.candidate = frequency
        this.candidateFrames = 1
      }
      // Emit an unvoiced frame so scoring and range stats never credit an unconfirmed pitch.
      if (this.candidateFrames < (extreme ? 6 : 4)) return 0
    }
    this.candidateFrames = 0
    return this.accepted = frequency
  }

  reset() {
    this.accepted = 0
    this.candidate = 0
    this.candidateFrames = 0
    this.silentFrames = 0
  }
}
