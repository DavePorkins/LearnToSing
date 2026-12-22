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

export const vocalFryThreshold = 0.55

/** Perceptual proxies for live visuals from the same buffer used for pitch. */
export class VoiceTelemetry {
  private readonly binSize: number
  private readonly brightnessScale: number
  private readonly envCapacity: number
  private env: Float32Array
  private peaks: Int32Array
  private previousFrequency = 0
  private steadiness = 0
  private fryFrames = 0
  private creakFrames = 0
  private fryConfidence = 0

  constructor(private readonly sampleRate: number) {
    this.binSize = Math.max(1, Math.round(sampleRate * 0.002))
    this.brightnessScale = sampleRate / (2 * Math.PI * 1600)
    // Pre-allocate for up to 250 ms of 2 ms envelope bins so process() stays allocation-free.
    this.envCapacity = Math.max(128, Math.ceil((sampleRate * 0.25) / this.binSize))
    this.env = new Float32Array(this.envCapacity)
    this.peaks = new Int32Array(this.envCapacity)
  }

  update(samples: Float32Array, result: PitchEstimate & VoiceFeatures,
    pulseSamples = samples, candidateHz = result.frequency) {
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
    // At C2 the 2 ms envelope bins can mistake each modal cycle for a fry pulse.
    // Look at the waveform before spike confirmation, even when the displayed F0 is zero.
    const lowModal = candidateHz >= 64 && candidateHz <= 76 && result.clarity >= 0.9
      && this.hasModalOscillation(samples, mean, candidateHz)
    if (lowModal) {
      this.fryFrames = this.creakFrames = this.fryConfidence = 0
    } else if (pulseStrength > 0) {
      this.creakFrames = 0
      if (++this.fryFrames >= 5) this.fryConfidence += (pulseStrength - this.fryConfidence) * 0.55
    } else {
      this.fryFrames = 0
      // Real human vocal fry is often irregular creak below 64 Hz where MPM reports 0 Hz.
      const creak = audible && !(candidateHz > 0) ? this.creakStrength(pulseSamples) : 0
      if (creak > 0) {
        if (++this.creakFrames >= 3) this.fryConfidence += (creak - this.fryConfidence) * 0.6
      } else {
        this.creakFrames = Math.max(0, this.creakFrames - 1)
        this.fryConfidence = this.fryConfidence > 0.12 && audible ? this.fryConfidence * 0.8 : 0
      }
    }
    result.vocalFry = this.fryConfidence

    if (result.vocalFry >= vocalFryThreshold) result.frequency = 0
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
    this.creakFrames = 0
    this.fryConfidence = 0
  }

  private hasModalOscillation(samples: Float32Array, mean: number, hz: number) {
    // A sparse, one-sided pulse train can also be perfectly periodic at 65 Hz.
    // Protect bipolar tones and repeated ringing within each fundamental period.
    let high = 0
    let low = 0
    let crossings = 0
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i] - mean
      high = Math.max(high, value)
      low = Math.max(low, -value)
      if (i && (value > 0) !== (samples[i - 1] > mean)) crossings++
    }
    return Math.min(high, low) > 0.2 * Math.max(high, low)
      || crossings > 3 * hz * samples.length / this.sampleRate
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

    const nb = Math.min(this.envCapacity, Math.floor(samples.length / this.binSize))
    if (nb < 16) return 0
    const env = this.env
    const peaks = this.peaks
    for (let b = 0; b < nb; b++) {
      let peak = 0
      const base = b * this.binSize
      for (let i = 0; i < this.binSize; i++) peak = Math.max(peak, Math.abs(samples[base + i] - mean))
      env[b] = peak
    }

    // Group vocal-tract ringing within an 8 ms refractory window so damped real-voice
    // glottal bursts count as one pulse without aliasing 80-130 Hz modal singing.
    const refBins = Math.max(2, Math.round((this.sampleRate * 0.008) / this.binSize))
    let peakCount = 0
    for (let b = 1; b < nb - 1; b++) {
      if (env[b] > 1.85 * rms && env[b] >= env[b - 1] && env[b] > env[b + 1]) {
        if (peakCount > 0 && b - peaks[peakCount - 1] < refBins) {
          if (env[b] > env[peaks[peakCount - 1]]) peaks[peakCount - 1] = b
        } else {
          peaks[peakCount++] = b
        }
      }
    }
    if (peakCount < 3) return 0

    const minBins = Math.max(5, Math.floor((this.sampleRate / 68) / this.binSize))
    const maxBins = Math.ceil((this.sampleRate / 16) / this.binSize)
    const minSpanSamples = this.sampleRate * 0.06
    let intervals = 0
    let runStart = 0
    let lastPeak = 0
    let lastPeriod = 0
    let promSum = 0
    let quietSum = 0
    let best = 0
    for (let k = 1; k < peakCount; k++) {
      const b0 = peaks[k - 1]
      const b1 = peaks[k]
      const period = b1 - b0
      if (period >= minBins && period <= maxBins) {
        // Require a damped closed phase between pulses so regular modal singing scores 0.
        const refPeak = Math.min(env[b0], env[b1])
        const tailStart = b0 + Math.max(3, Math.floor(period * 0.38))
        const tailEnd = b1 - 2
        let quietBins = 0
        let maxTail = 0
        for (let b = tailStart; b <= tailEnd; b++) {
          if (env[b] < 0.45 * refPeak) quietBins++
          if (env[b] > maxTail) maxTail = env[b]
        }
        const span = Math.max(1, tailEnd - tailStart + 1)
        const quietFrac = quietBins / span
        if (quietFrac >= 0.4 && maxTail < 0.7 * refPeak) {
          if (intervals && Math.abs(period - lastPeriod) > Math.max(period, lastPeriod) * 0.34 + 0.5) {
            runStart = b0
            intervals = 0
            promSum = 0
            quietSum = 0
          }
          if (!intervals) runStart = b0
          intervals++
          lastPeriod = period
          lastPeak = b1
          promSum += env[b1] / rms
          quietSum += quietFrac
          if (intervals >= 2 && (lastPeak - runStart) * this.binSize >= minSpanSamples && (nb - lastPeak) <= maxBins) {
            const score = Math.min(1, 0.62 + (promSum / intervals - 1.85) * 0.14 + (quietSum / intervals - 0.4) * 0.35)
            if (score > best) best = score
          }
        } else {
          intervals = 0
          promSum = 0
          quietSum = 0
        }
      } else {
        intervals = 0
        promSum = 0
        quietSum = 0
      }
    }
    return best
  }

  /** Detect irregular low-rate human vocal creak when no modal pitch >= 64 Hz is active. */
  private creakStrength(samples: Float32Array) {
    let sum = 0
    let energy = 0
    let peakAbs = 0
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]
      sum += sample
      energy += sample * sample
      const abs = Math.abs(sample)
      if (abs > peakAbs) peakAbs = abs
    }
    const mean = sum / samples.length
    const rms = Math.sqrt(Math.max(0, energy / samples.length - mean * mean))
    if (!(rms >= 0.004)) return 0
    const crest = peakAbs / rms
    if (crest < 3.4) return 0

    const nb = Math.min(this.envCapacity, Math.floor(samples.length / this.binSize))
    if (nb < 16) return 0
    const env = this.env
    const peaks = this.peaks
    let quietTotal = 0
    for (let b = 0; b < nb; b++) {
      let peak = 0
      const base = b * this.binSize
      for (let i = 0; i < this.binSize; i++) peak = Math.max(peak, Math.abs(samples[base + i] - mean))
      env[b] = peak
      if (peak < 0.95 * rms) quietTotal++
    }
    const sparsity = quietTotal / nb
    if (sparsity < 0.32) return 0

    const refBins = Math.max(2, Math.round((this.sampleRate * 0.008) / this.binSize))
    let peakCount = 0
    for (let b = 1; b < nb - 1; b++) {
      if (env[b] > 1.8 * rms && env[b] >= env[b - 1] && env[b] > env[b + 1]) {
        if (peakCount > 0 && b - peaks[peakCount - 1] < refBins) {
          if (env[b] > env[peaks[peakCount - 1]]) peaks[peakCount - 1] = b
        } else {
          peaks[peakCount++] = b
        }
      }
    }
    if (peakCount < 3) return 0

    const minBins = Math.max(5, Math.floor((this.sampleRate / 68) / this.binSize))
    const maxBins = Math.ceil((this.sampleRate / 16) / this.binSize)
    let good = 0
    let first = -1
    let last = -1
    let minGoodP = Infinity
    let maxGoodP = 0
    for (let k = 1; k < peakCount; k++) {
      const b0 = peaks[k - 1]
      const b1 = peaks[k]
      const period = b1 - b0
      if (period >= minBins && period <= maxBins) {
        const refPeak = Math.min(env[b0], env[b1])
        const tailStart = b0 + Math.max(2, Math.floor(period * 0.35))
        const tailEnd = b1 - 2
        let quiet = 0
        for (let b = tailStart; b <= tailEnd; b++) {
          if (env[b] < 0.55 * refPeak) quiet++
        }
        if (quiet >= Math.max(1, (tailEnd - tailStart + 1) * 0.35)) {
          if (first < 0) first = b0
          last = b1
          if (period < minGoodP) minGoodP = period
          if (period > maxGoodP) maxGoodP = period
          good++
        }
      }
    }
    if (good < 3 || maxGoodP > minGoodP * 2.1 || (last - first) * this.binSize < this.sampleRate * 0.075 || (nb - last) > maxBins) return 0
    return Math.min(1, 0.6 + (crest - 3.4) * 0.12 + (sparsity - 0.32) * 0.5)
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
    this.onset = new MpmDetector(sampleRate, { ...range, clarityThreshold: 0.71 })
    this.sustain = new MpmDetector(sampleRate, { ...range, clarityThreshold: 0.56 })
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
