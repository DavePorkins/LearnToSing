import { MpmDetector, SpikeProtector, vocalFryThreshold, VoiceTelemetry } from './mpm'
import type { PitchEstimate, VoiceFeatures } from './mpm'
import { PitchLowPass } from './pitchLowPass'

export type VibratoStatus = 'none' | 'healthy' | 'slow-wobble' | 'fast-tremolo'
export type OnsetKind = 'none' | 'soft' | 'balanced' | 'hard'
export type VowelZone = 'none' | 'a' | 'e' | 'i' | 'o' | 'u' | 'neutral'

export interface VoiceAnalysisFrame {
  /** End of the analysis window, in seconds. */
  timestamp: number
  voiced: boolean
  rmsDb: number
  centroidHz: number
  tiltDbPerOct: number
  brightness: number
  singerFormantRatio: number
  hnrDb: number
  /** Difference between H1 and H2, in dB. This is an acoustic measure. */
  h1MinusH2Db: number
  vibratoRateHz: number
  vibratoExtentCents: number
  vibratoRegularity: number
  vibratoKind: VibratoStatus
  onsetKind: OnsetKind
  f1Hz: number
  f2Hz: number
  vowelZone: VowelZone
  vowelConfidence: number
  spectrumBands: Float32Array
  harmonics: Float32Array
}

export interface ClipAnalysisSummary {
  durationSec: number
  /** Fractions of all analysis hops. */
  voicedRatio: number
  vocalFryRatio: number
  minHz: number
  maxHz: number
  medianHz: number
  medianBrightness: number
  medianCentroidHz: number
  medianHnrDb: number
  medianSingerFormant: number
  medianH1MinusH2Db: number
  /** Fraction of voiced hops with detected vibrato. */
  vibratoRatio: number
  medianVibratoRateHz: number
  medianVibratoExtentCents: number
  dominantVowel: VowelZone
  framesCount: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const pitchStepSec = 0.01
const pitchHistorySize = 96
const maxFrameGapSec = 0.12
const lpcOrder = 12
const formantStepHz = 10
const vowelCenters = [
  { zone: 'a', f1: 640, f2: 1100 },
  { zone: 'e', f1: 390, f2: 2150 },
  { zone: 'i', f1: 260, f2: 2250 },
  { zone: 'o', f1: 450, f2: 840 },
  { zone: 'u', f1: 310, f2: 750 },
] as const

export class VoiceAnalyzer {
  private readonly hann: Float64Array
  private windowLength = 0
  private readonly real: Float64Array
  private readonly imag: Float64Array
  private readonly reverse: Uint32Array
  private readonly fftCos: Float64Array
  private readonly fftSin: Float64Array
  private readonly magnitudes: Float64Array
  private readonly binHz: number
  private readonly bandEdges = new Float64Array(33)
  private readonly octavePower = new Float64Array(5)
  private readonly octaveBins = new Uint32Array(5)
  private highFormantPowerRatio = 0

  private readonly decimation: number
  private readonly lpcRate: number
  private readonly lowPass: Float64Array
  private readonly lpcSignal: Float64Array
  private readonly lpcWindow: Float64Array
  private lpcWindowLength = 0
  private readonly autocorrelation = new Float64Array(lpcOrder + 1)
  private readonly lpc = new Float64Array(lpcOrder + 1)
  private readonly lpcScratch = new Float64Array(lpcOrder + 1)
  private readonly envelope: Float64Array
  private readonly envelopeCos: Float64Array
  private readonly envelopeSin: Float64Array

  private readonly pitchHistory = new Float64Array(pitchHistorySize)
  private readonly pitchTrack = new Float64Array(pitchHistorySize)
  private readonly pitchResidual = new Float64Array(pitchHistorySize)
  private readonly pitchPrefixSum = new Float64Array(pitchHistorySize + 1)
  private readonly pitchCorrelation = new Float64Array(36)
  private pitchWrite = 0
  private pitchCount = 0
  private nextPitchTime = 0
  private previousCents = 0
  private previousTime = -Infinity
  private previousRmsDb = -90
  private wasVoiced = false

  private readonly frame: VoiceAnalysisFrame = {
    timestamp: 0, voiced: false, rmsDb: -90, centroidHz: 0, tiltDbPerOct: 0,
    brightness: 0, singerFormantRatio: 0, hnrDb: 0, h1MinusH2Db: 0,
    vibratoRateHz: 0, vibratoExtentCents: 0, vibratoRegularity: 0, vibratoKind: 'none',
    onsetKind: 'none', f1Hz: 0, f2Hz: 0, vowelZone: 'none', vowelConfidence: 0,
    spectrumBands: new Float32Array(32), harmonics: new Float32Array(8),
  }

  constructor(private readonly sampleRate: number, private readonly fftSize = 2048) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Invalid sample rate')
    if (!Number.isSafeInteger(fftSize) || fftSize < 2 || !Number.isInteger(Math.log2(fftSize))) {
      throw new RangeError('FFT size must be a power of two')
    }

    this.hann = new Float64Array(fftSize)
    this.prepareHann(fftSize)
    this.real = new Float64Array(fftSize)
    this.imag = new Float64Array(fftSize)
    this.reverse = new Uint32Array(fftSize)
    this.fftCos = new Float64Array(fftSize / 2)
    this.fftSin = new Float64Array(fftSize / 2)
    this.magnitudes = new Float64Array(fftSize / 2 + 1)
    this.binHz = sampleRate / fftSize
    for (let i = 1; i < fftSize; i++) {
      this.reverse[i] = (this.reverse[i >> 1] >> 1) + (i % 2) * (fftSize / 2)
    }
    for (let i = 0; i < fftSize / 2; i++) {
      this.fftCos[i] = Math.cos(2 * Math.PI * i / fftSize)
      this.fftSin[i] = -Math.sin(2 * Math.PI * i / fftSize)
    }
    for (let i = 0; i < this.bandEdges.length; i++) {
      this.bandEdges[i] = 80 * (6000 / 80) ** (i / (this.bandEdges.length - 1)) / this.binHz
    }
    for (let i = 1; i < this.magnitudes.length; i++) {
      const octave = Math.floor(Math.log2(i * this.binHz / 150))
      if (octave >= 0 && octave < this.octaveBins.length) this.octaveBins[octave]++
    }

    this.decimation = Math.max(1, Math.round(sampleRate / 9000))
    this.lpcRate = sampleRate / this.decimation
    // Symmetric, windowed sinc low-pass before discarding samples.
    const radius = this.decimation === 1 ? 0 : 6 * this.decimation
    this.lowPass = new Float64Array(2 * radius + 1)
    const cutoff = 0.43 / this.decimation
    let gain = 0
    for (let i = -radius; i <= radius; i++) {
      const sinc = i === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * i) / (Math.PI * i)
      const tap = radius === 0 ? 1 : sinc * (0.54 + 0.46 * Math.cos(Math.PI * i / radius))
      this.lowPass[i + radius] = tap
      gain += tap
    }
    for (let i = 0; i < this.lowPass.length; i++) this.lowPass[i] /= gain
    this.lpcSignal = new Float64Array(Math.ceil(fftSize / this.decimation))
    this.lpcWindow = new Float64Array(this.lpcSignal.length)
    this.envelope = new Float64Array(1 + Math.floor(Math.min(3000, this.lpcRate / 2) / formantStepHz))
    this.envelopeCos = new Float64Array(this.envelope.length * lpcOrder)
    this.envelopeSin = new Float64Array(this.envelopeCos.length)
    for (let bin = 0; bin < this.envelope.length; bin++) {
      for (let order = 1; order <= lpcOrder; order++) {
        const index = bin * lpcOrder + order - 1
        const angle = 2 * Math.PI * bin * formantStepHz * order / this.lpcRate
        this.envelopeCos[index] = Math.cos(angle)
        this.envelopeSin[index] = Math.sin(angle)
      }
    }
  }

  /**
   * Analyzes the newest fftSize samples. Shorter windows are zero-padded.
   * Spectrum and harmonic arrays are borrowed until the next call. Pass an
   * earlier result as output to update it in place without allocating.
   */
  analyze(samples: Float32Array, frequencyHz: number, clarity: number, timestamp: number,
    output?: VoiceAnalysisFrame): VoiceAnalysisFrame {
    const frame = this.frame
    const length = Math.min(samples.length, this.fftSize)
    const start = samples.length - length
    let sum = 0
    let energy = 0
    for (let i = start; i < samples.length; i++) {
      const sample = samples[i]
      sum += sample
      energy += sample * sample
    }
    const mean = sum / Math.max(1, length)
    const meanPower = energy / Math.max(1, length)
    frame.timestamp = timestamp
    frame.rmsDb = clamp(10 * Math.log10(meanPower), -90, 0)
    frame.voiced = meanPower - mean * mean >= 1e-7 && clarity >= 0.45
      && frequencyHz > 0 && frequencyHz < this.sampleRate / 2
    this.updatePitch(frame, frequencyHz)
    this.prepareHann(length)
    this.transform(samples, start, mean)
    this.measureSpectrum(frame)
    this.measureHarmonics(frame, frequencyHz)
    frame.hnrDb = frame.voiced ? this.measureHnr(samples, start, mean, this.sampleRate / frequencyHz) : 0
    this.measureFormants(frame, samples, start)
    return output ? Object.assign(output, frame) : { ...frame }
  }

  reset(): void {
    this.pitchWrite = 0
    this.pitchCount = 0
    this.wasVoiced = false
    this.previousTime = -Infinity
    this.previousRmsDb = -90
  }

  private prepareHann(length: number): void {
    if (length === this.windowLength) return
    for (let i = 0; i < length; i++) {
      this.hann[i] = length <= 2 ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (length - 1))
    }
    this.windowLength = length
  }

  private transform(samples: Float32Array, start: number, mean: number): void {
    const { real, imag, reverse, fftCos, fftSin, fftSize } = this
    real.fill(0)
    imag.fill(0)
    for (let i = 0; i < this.windowLength; i++) real[reverse[i]] = (samples[start + i] - mean) * this.hann[i]
    // Radix-2 decimation in time. Input is already in bit-reversed order.
    for (let size = 2; size <= fftSize; size *= 2) {
      const half = size / 2
      const stride = fftSize / size
      for (let block = 0; block < fftSize; block += size) {
        for (let j = 0; j < half; j++) {
          const even = block + j
          const odd = even + half
          const twiddle = j * stride
          const r = real[odd] * fftCos[twiddle] - imag[odd] * fftSin[twiddle]
          const im = real[odd] * fftSin[twiddle] + imag[odd] * fftCos[twiddle]
          real[odd] = real[even] - r
          imag[odd] = imag[even] - im
          real[even] += r
          imag[even] += im
        }
      }
    }
    for (let i = 0; i < this.magnitudes.length; i++) {
      this.magnitudes[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i])
    }
  }

  private measureSpectrum(frame: VoiceAnalysisFrame): void {
    const { magnitudes, binHz, bandEdges, octavePower, octaveBins } = this
    octavePower.fill(0)
    let voicePower = 0
    let ringPower = 0
    let highFormantPower = 0
    let totalMagnitude = 0
    let weightedMagnitude = 0
    for (let i = Math.max(1, Math.ceil(80 / binHz)); i < magnitudes.length && i * binHz <= 6000; i++) {
      const hz = i * binHz
      const magnitude = magnitudes[i]
      const power = magnitude * magnitude
      totalMagnitude += magnitude
      weightedMagnitude += hz * magnitude
      if (hz >= 150 && hz <= 4500) voicePower += power
      if (hz >= 1500 && hz <= 2800) highFormantPower += power
      if (hz >= 2500 && hz <= 3500) ringPower += power
      const octave = Math.floor(Math.log2(hz / 150))
      if (octave >= 0 && octave < octavePower.length) octavePower[octave] += power
    }
    frame.centroidHz = totalMagnitude > 0 ? weightedMagnitude / totalMagnitude : 0
    frame.brightness = frame.centroidHz > 0 ? clamp(Math.log2(frame.centroidHz / 320) / 2.6, 0, 1) : 0
    frame.singerFormantRatio = voicePower > 0 ? ringPower / voicePower : 0
    this.highFormantPowerRatio = voicePower > 0 ? highFormantPower / voicePower : 0

    // Regress mean power per FFT bin across five octaves, with a relative
    // floor to keep empty bands from dominating the fit.
    let count = 0
    let x = 0
    let xx = 0
    let y = 0
    let xy = 0
    const floor = voicePower * 1e-7
    for (let i = 0; i < octavePower.length && floor > 0; i++) {
      if (!octaveBins[i]) continue
      const db = 10 * Math.log10(Math.max(floor, octavePower[i] / octaveBins[i]))
      count++
      x += i
      xx += i * i
      y += db
      xy += i * db
    }
    frame.tiltDbPerOct = count > 1 ? (count * xy - x * y) / (count * xx - x * x) : 0

    const bands = frame.spectrumBands
    const nyquistBin = magnitudes.length - 1
    let maxBand = 0
    for (let i = 0; i < bands.length; i++) {
      const low = bandEdges[i]
      const high = bandEdges[i + 1]
      let peak = 0
      if (low <= nyquistBin) {
        const first = Math.max(1, Math.ceil(low))
        const last = Math.min(nyquistBin, Math.ceil(high) - 1)
        for (let bin = first; bin <= last; bin++) peak = Math.max(peak, magnitudes[bin])
        if (first > last) {
          const center = clamp(Math.sqrt(low * high), 1, nyquistBin)
          const bin = Math.floor(center)
          peak = magnitudes[bin] + (center - bin) * (magnitudes[Math.ceil(center)] - magnitudes[bin])
        }
      }
      bands[i] = peak
      maxBand = Math.max(maxBand, bands[i])
    }
    if (maxBand > 0) {
      for (let i = 0; i < bands.length; i++) bands[i] /= maxBand
    }
  }

  private measureHarmonics(frame: VoiceAnalysisFrame, frequencyHz: number): void {
    const { harmonics } = frame
    harmonics.fill(0)
    frame.h1MinusH2Db = 0
    if (!frame.voiced) return
    const fundamentalBin = frequencyHz / this.binHz
    const nyquistBin = this.magnitudes.length - 1
    let maxPeak = 0
    for (let i = 0; i < harmonics.length; i++) {
      const expected = (i + 1) * fundamentalBin
      if (expected >= nyquistBin) break
      const tolerance = Math.min(expected * 0.04, fundamentalBin * 0.45)
      // Include a bin whose half-bin cell overlaps the search interval.
      const first = Math.max(1, Math.ceil(expected - tolerance - 0.5))
      const last = Math.min(nyquistBin, Math.floor(expected + tolerance + 0.5))
      if (first > last) continue
      let peak = first
      for (let bin = first + 1; bin <= last; bin++) {
        if (this.magnitudes[bin] > this.magnitudes[peak]) peak = bin
      }
      let magnitude = this.magnitudes[peak]
      if (peak < nyquistBin && magnitude > this.magnitudes[peak - 1] && magnitude > this.magnitudes[peak + 1]) {
        // Quadratic interpolation in log magnitude compensates Hann scalloping.
        const center = Math.log(magnitude)
        const left = Math.log(Math.max(Number.MIN_VALUE, this.magnitudes[peak - 1]))
        const right = Math.log(Math.max(Number.MIN_VALUE, this.magnitudes[peak + 1]))
        const shift = (left - right) / (2 * (left - 2 * center + right))
        magnitude = Math.exp(center - 0.25 * (left - right) * shift)
      }
      harmonics[i] = magnitude
      maxPeak = Math.max(maxPeak, harmonics[i])
    }
    if (maxPeak === 0) return
    if (2 * fundamentalBin < nyquistBin) {
      const floor = maxPeak * 0.001
      frame.h1MinusH2Db = 20 * Math.log10(Math.max(floor, harmonics[0]) / Math.max(floor, harmonics[1]))
    }
    for (let i = 0; i < harmonics.length; i++) harmonics[i] /= maxPeak
  }

  private measureHnr(samples: Float32Array, start: number, mean: number, period: number): number {
    const lag = Math.floor(period)
    const fraction = period - lag
    if (lag * 2 + 2 >= this.windowLength) return 0
    // Cubic interpolation keeps fractional periods from attenuating upper partials.
    let product = 0
    let squares = 0
    for (let i = start; i + lag + 2 < samples.length; i++) {
      const a = samples[i] - mean
      const j = i + lag
      const left = samples[j - 1]
      const center = samples[j]
      const right = samples[j + 1]
      const far = samples[j + 2]
      const b = center + 0.5 * fraction * (right - left + fraction * (
        2 * left - 5 * center + 4 * right - far + fraction * (3 * (center - right) + far - left)
      )) - mean
      product += a * b
      squares += a * a + b * b
    }
    const correlation = squares > 0 ? clamp(2 * product / squares, 0, 1) : 0
    return correlation > 0.5 ? clamp(10 * Math.log10(correlation / (1 - correlation)), 0, 35) : 0
  }

  private updatePitch(frame: VoiceAnalysisFrame, frequencyHz: number): void {
    const time = frame.timestamp
    const elapsed = time - this.previousTime
    const consecutive = elapsed > 0 && elapsed <= maxFrameGapSec
    frame.onsetKind = 'none'
    frame.vibratoKind = 'none'
    frame.vibratoRateHz = 0
    frame.vibratoExtentCents = 0
    frame.vibratoRegularity = 0
    if (!consecutive || !frame.voiced || !this.wasVoiced) {
      this.pitchCount = 0
      this.pitchWrite = 0
      this.nextPitchTime = time
    }
    if (frame.voiced && (!this.wasVoiced || !consecutive)) {
      const rise = (frame.rmsDb - Math.max(-65, this.previousRmsDb)) / elapsed
      frame.onsetKind = !consecutive ? 'balanced' : rise >= 850 ? 'hard' : rise < 180 ? 'soft' : 'balanced'
    }
    if (frame.voiced && Number.isFinite(time)) {
      const cents = 1200 * Math.log2(frequencyHz)
      // Interpolate onto a fixed 100 Hz grid before correlating irregular hops.
      while (this.nextPitchTime <= time + 1e-9) {
        const fraction = this.pitchCount > 0 ? clamp((this.nextPitchTime - this.previousTime) / elapsed, 0, 1) : 1
        this.pitchHistory[this.pitchWrite] = this.previousCents + fraction * (cents - this.previousCents)
        this.pitchWrite = (this.pitchWrite + 1) % pitchHistorySize
        this.pitchCount = Math.min(this.pitchCount + 1, pitchHistorySize)
        const next = this.nextPitchTime + pitchStepSec
        if (next === this.nextPitchTime) break
        this.nextPitchTime = next
      }
      this.previousCents = cents
      if (this.pitchCount >= 74) this.measureVibrato(frame)
    }
    this.previousTime = time
    this.previousRmsDb = frame.rmsDb
    this.wasVoiced = frame.voiced
  }

  private measureVibrato(frame: VoiceAnalysisFrame): void {
    const count = this.pitchCount
    const { pitchTrack, pitchResidual, pitchPrefixSum, pitchCorrelation } = this
    const center = (count - 1) / 2
    let mean = 0
    let slopeSum = 0
    for (let i = 0; i < count; i++) {
      const pitch = this.pitchHistory[(this.pitchWrite + pitchHistorySize - count + i) % pitchHistorySize]
      pitchTrack[i] = pitch
      mean += pitch
      slopeSum += (i - center) * pitch
    }
    mean /= count
    const timePower = count * (count * count - 1) / 12
    const slope = slopeSum / timePower
    for (let i = 0; i < count; i++) {
      pitchTrack[i] -= mean + (i - center) * slope
      pitchPrefixSum[i + 1] = pitchPrefixSum[i] + pitchTrack[i]
    }
    // Remove a centered 310 ms moving mean. Exclude the incomplete edge windows.
    const radius = 15
    let power = 0
    for (let i = radius; i < count - radius; i++) {
      const localMean = (pitchPrefixSum[i + radius + 1] - pitchPrefixSum[i - radius]) / (2 * radius + 1)
      pitchResidual[i] = pitchTrack[i] - localMean
      power += pitchResidual[i] ** 2
    }
    if (power < (count - 2 * radius) * 7 ** 2) return

    for (let lag = 8; lag < pitchCorrelation.length; lag++) {
      let product = 0
      let left = 0
      let right = 0
      for (let i = radius; i + lag < count - radius; i++) {
        const a = pitchResidual[i]
        const b = pitchResidual[i + lag]
        product += a * b
        left += a * a
        right += b * b
      }
      pitchCorrelation[lag] = left > 0 && right > 0 ? product / Math.sqrt(left * right) : 0
    }
    // Visit shorter periods first to avoid labeling a multiple of the period.
    for (let lag = 9; lag <= 34; lag++) {
      const left = pitchCorrelation[lag - 1]
      const peak = pitchCorrelation[lag]
      const right = pitchCorrelation[lag + 1]
      if (peak < 0.45 || peak <= left || peak < right) continue
      const offset = (left - right) / (2 * (left - 2 * peak + right))
      const rate = 1 / ((lag + offset) * pitchStepSec)
      if (rate < 2.95 || rate > 10.55) continue
      this.fitVibrato(frame, clamp(rate, 3, 10.5), peak, count, center, timePower)
      if (frame.vibratoKind !== 'none') return
    }
  }

  private fitVibrato(frame: VoiceAnalysisFrame, rate: number, peak: number, count: number,
    center: number, timePower: number): void {
    // Fit a sinusoid to the original trajectory after projecting the same
    // linear trend out of the samples and the sine/cosine basis. On the
    // centered time grid, sine is odd and cosine is even, so they stay orthogonal.
    const angle = 2 * Math.PI * rate * pitchStepSec
    let cosSum = 0
    let sinTime = 0
    let ss = 0
    let cc = 0
    let ys = 0
    let yc = 0
    let yy = 0
    for (let i = 0; i < count; i++) {
      const time = i - center
      const sin = Math.sin(angle * time)
      const cos = Math.cos(angle * time)
      const y = this.pitchTrack[i]
      cosSum += cos
      sinTime += sin * time
      ss += sin * sin
      cc += cos * cos
      ys += y * sin
      yc += y * cos
      yy += y * y
    }
    ss -= sinTime * sinTime / timePower
    cc -= cosSum * cosSum / count
    if (ss <= 0 || cc <= 0 || yy <= 0) return
    const sinAmplitude = ys / ss
    const cosAmplitude = yc / cc
    const extent = Math.hypot(sinAmplitude, cosAmplitude)
    const regularity = clamp(Math.min(peak, (sinAmplitude * ys + cosAmplitude * yc) / yy), 0, 1)
    if (extent < 18 || extent > 115 || regularity < 0.45) return
    frame.vibratoRateHz = rate
    frame.vibratoExtentCents = extent
    frame.vibratoRegularity = regularity
    frame.vibratoKind = rate < 4.8 ? 'slow-wobble' : rate > 7.5 ? 'fast-tremolo' : 'healthy'
  }

  private measureFormants(frame: VoiceAnalysisFrame, samples: Float32Array, start: number): void {
    frame.f1Hz = 0
    frame.f2Hz = 0
    frame.vowelZone = 'none'
    frame.vowelConfidence = 0
    if (!frame.voiced || this.lpcRate < 6000) return
    const { lowPass, decimation, lpcSignal, lpcWindow, autocorrelation, lpc, lpcScratch } = this
    let previous = 0
    let count = 0
    for (let i = start; i + lowPass.length <= samples.length; i += decimation) {
      let sample = 0
      for (let tap = 0; tap < lowPass.length; tap++) sample += samples[i + tap] * lowPass[tap]
      if (i > start) lpcSignal[count++] = sample - 0.92 * previous
      previous = sample
    }
    if (count < Math.max(3 * lpcOrder, this.lpcRate * 0.018)) return
    if (count !== this.lpcWindowLength) {
      for (let i = 0; i < count; i++) lpcWindow[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (count - 1))
      this.lpcWindowLength = count
    }
    for (let i = 0; i < count; i++) lpcSignal[i] *= lpcWindow[i]
    for (let lag = 0; lag <= lpcOrder; lag++) {
      let product = 0
      for (let i = lag; i < count; i++) product += lpcSignal[i] * lpcSignal[i - lag]
      autocorrelation[lag] = product
    }
    // A small relative diagonal load stabilizes the fit on near-pure tones.
    autocorrelation[0] *= 1.00001
    let error = autocorrelation[0]
    if (error <= 0) return
    lpc[0] = 1
    for (let order = 1; order <= lpcOrder; order++) {
      let residual = autocorrelation[order]
      for (let i = 1; i < order; i++) residual += lpc[i] * autocorrelation[order - i]
      const reflection = -residual / error
      if (Math.abs(reflection) >= 1) return
      for (let i = 1; i < order; i++) lpcScratch[i] = lpc[i] + reflection * lpc[order - i]
      for (let i = 1; i < order; i++) lpc[i] = lpcScratch[i]
      lpc[order] = reflection
      error *= 1 - reflection * reflection
    }

    const { envelope, envelopeCos, envelopeSin } = this
    for (let bin = 0; bin < envelope.length; bin++) {
      let real = 1
      let imag = 0
      for (let i = 0; i < lpcOrder; i++) {
        real += lpc[i + 1] * envelopeCos[bin * lpcOrder + i]
        imag += lpc[i + 1] * envelopeSin[bin * lpcOrder + i]
      }
      // Store inverse envelope power, so resonances are local minima.
      envelope[bin] = real * real + imag * imag
    }
    let f1 = 0
    let f2 = 0
    for (let bin = 22; bin <= 270 && bin + 1 < envelope.length; bin++) {
      const left = envelope[bin - 1]
      const middle = envelope[bin]
      const right = envelope[bin + 1]
      if (middle >= left || middle > right) continue
      const offset = (left - right) / (2 * (left - 2 * middle + right))
      const hz = (bin + offset) * formantStepHz
      // Reject very narrow peaks typical of individual harmonics. Require
      // prominence beyond the peak on both sides within 180 Hz.
      const halfPower = 1.45 * middle
      let low = bin
      let high = bin
      while (low > Math.max(0, bin - 30) && envelope[low] < halfPower) low--
      while (high < Math.min(envelope.length - 1, bin + 30) && envelope[high] < halfPower) high++
      if (high - low < 2 || (envelope[low] < halfPower && envelope[high] < halfPower)) continue
      if (f1 === 0 && hz >= 220 && hz <= 1050) f1 = hz
      else if (f1 > 0 && hz >= 580 && hz <= 2700 && hz > f1 + 150) {
        // Avoid mislabeling negligible noise at F3 as F2 on dark back vowels (/o/, /u/).
        if (hz > 1550 && this.highFormantPowerRatio < 0.00015) continue
        f2 = hz
        break
      }
    }
    frame.f1Hz = f1
    frame.f2Hz = f2
    if (f1 === 0 || f2 === 0) return
    let distance = Infinity
    let nextDistance = Infinity
    let closest: VowelZone = 'neutral'
    for (const vowel of vowelCenters) {
      const d = Math.hypot(Math.log(f1 / vowel.f1), Math.log(f2 / vowel.f2))
      if (d < distance) {
        nextDistance = distance
        distance = d
        closest = vowel.zone
      } else nextDistance = Math.min(nextDistance, d)
    }
    frame.vowelConfidence = clamp(1 - distance / 0.48, 0, 1) * clamp((nextDistance - distance) / 0.12, 0, 1)
    frame.vowelZone = frame.vowelConfidence >= 0.25 ? closest : 'neutral'
  }
}

function median(values: number[]): number {
  if (!values.length) return 0
  values.sort((a, b) => a - b)
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
}

/**
 * Evaluates mono PCM on 16 ms hops, including the final partial hop.
 * Medians use voiced hops, or detected vibrato hops for vibrato statistics.
 */
export function analyzePcmClip(samples: Float32Array, sampleRate: number): ClipAnalysisSummary {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Invalid sample rate')
  const fftSize = 2 ** Math.max(1, Math.round(Math.log2(sampleRate * 0.043)))
  const analyzer = new VoiceAnalyzer(sampleRate, fftSize)
  // Match the live worklet's downsampled pitch and fry windows.
  const stride = Math.max(1, Math.round(sampleRate / 16000))
  const analysisRate = sampleRate / stride
  const maxHz = Math.min(1450, analysisRate / 2)
  const detector = new MpmDetector(analysisRate, { minHz: Math.min(55, maxHz), maxHz, clarityThreshold: 0.58 })
  const spikeProtector = new SpikeProtector()
  const telemetry = new VoiceTelemetry(analysisRate)
  const pitchSize = Math.ceil(analysisRate * 0.064)
  const frySize = Math.ceil(analysisRate * 0.16)
  const reduced = new Float32Array(Math.floor(samples.length / stride))
  const filter = new PitchLowPass(stride)
  for (let i = 0; i < reduced.length; i++) {
    let filtered = 0
    for (let j = 0; j < stride; j++) filtered = filter.filter(samples[i * stride + j])
    reduced[i] = filtered
  }
  const pitch: PitchEstimate & VoiceFeatures = {
    frequency: 0, clarity: 0, rms: 0, peak: 0, brightness: 0, vocalFry: 0, stability: 0,
  }
  const frequencies: number[] = []
  const brightness: number[] = []
  const centroids: number[] = []
  const hnr: number[] = []
  const singerFormant: number[] = []
  const h1MinusH2: number[] = []
  const vibratoRates: number[] = []
  const vibratoExtents: number[] = []
  const vowels = new Map<VowelZone, number>()
  let fryFrames = 0
  let framesCount = 0
  let frame: VoiceAnalysisFrame | undefined
  const hop = Math.max(1, Math.round(sampleRate * 0.016))
  for (let offset = 0; offset < samples.length; offset += hop) {
    const end = Math.min(samples.length, offset + hop)
    const reducedEnd = Math.floor(end / stride)
    const pitchWindow = reduced.subarray(Math.max(0, reducedEnd - pitchSize), reducedEnd)
    const fryWindow = reduced.subarray(Math.max(0, reducedEnd - frySize), reducedEnd)
    detector.detect(pitchWindow, pitch)
    const candidate = pitch.frequency
    pitch.frequency = spikeProtector.update(candidate)
    telemetry.update(pitchWindow, pitch, fryWindow, candidate)
    if (pitch.vocalFry >= vocalFryThreshold) spikeProtector.reset()
    frame = analyzer.analyze(samples.subarray(Math.max(0, end - fftSize), end), pitch.frequency, pitch.clarity,
      end / sampleRate, frame)
    framesCount++
    if (pitch.vocalFry >= vocalFryThreshold) fryFrames++
    if (!frame.voiced) continue
    frequencies.push(pitch.frequency)
    brightness.push(frame.brightness)
    centroids.push(frame.centroidHz)
    hnr.push(frame.hnrDb)
    singerFormant.push(frame.singerFormantRatio)
    h1MinusH2.push(frame.h1MinusH2Db)
    if (frame.vibratoKind !== 'none') {
      vibratoRates.push(frame.vibratoRateHz)
      vibratoExtents.push(frame.vibratoExtentCents)
    }
    if (frame.vowelZone !== 'none') vowels.set(frame.vowelZone, (vowels.get(frame.vowelZone) ?? 0) + 1)
  }
  let dominantVowel: VowelZone = 'none'
  let highestCount = 0
  for (const [vowel, count] of vowels) {
    if (count <= highestCount) continue
    dominantVowel = vowel
    highestCount = count
  }
  const medianHz = median(frequencies)
  return {
    durationSec: samples.length / sampleRate,
    voicedRatio: frequencies.length / Math.max(1, framesCount),
    vocalFryRatio: fryFrames / Math.max(1, framesCount),
    minHz: frequencies[0] ?? 0,
    maxHz: frequencies[frequencies.length - 1] ?? 0,
    medianHz,
    medianBrightness: median(brightness),
    medianCentroidHz: median(centroids),
    medianHnrDb: median(hnr),
    medianSingerFormant: median(singerFormant),
    medianH1MinusH2Db: median(h1MinusH2),
    vibratoRatio: vibratoRates.length / Math.max(1, frequencies.length),
    medianVibratoRateHz: median(vibratoRates),
    medianVibratoExtentCents: median(vibratoExtents),
    dominantVowel,
    framesCount,
  }
}
