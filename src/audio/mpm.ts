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
    const { minHz = 55, maxHz = 1200, clarityThreshold = 0.82, minRms = 0.00015 } = options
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
    const range = { minHz: 64, maxHz: 1450, minRms: 0.0001 }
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

/** Bridge isolated octave errors while allowing a sustained octave change through. */
export class OctaveStability {
  private previous = 0
  private octaveFrames = 0

  update(frequency: number): number {
    if (frequency > 0 && this.previous > 0) {
      const semitones = Math.abs(12 * Math.log2(frequency / this.previous))
      if (Math.abs(semitones - 12) < 0.6 && ++this.octaveFrames < 3) return this.previous
    }
    this.octaveFrames = 0
    this.previous = frequency
    return frequency
  }
}
