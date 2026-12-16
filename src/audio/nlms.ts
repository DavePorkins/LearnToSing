/** Mono reference canceller. Feed one synchronized pair per decimated sample. */
export class ReferenceCanceller {
  private readonly reference: Float32Array
  private readonly microphone: Float32Array
  private readonly weights = new Float32Array(160)
  private readonly mask: number
  private readonly firstLag: number
  private readonly lastLag: number
  private readonly searchStep: number
  private readonly window: number
  private readonly precursor: number
  private readonly smoothing: number
  private readonly fastSmoothing: number
  private readonly decay: number
  private cursor = 0
  private lag = 0
  private referenceOnset = 0
  private searchLag = 0
  private onsetThreshold = 0.65
  private bestScore = 0
  private bestLag = 0
  private bestGain = 0
  private micPower = 0
  private echoPower = 0
  private crossPower = 0
  private errorPower = 0
  private fastErrorPower = 0
  private pathGain = 0
  private learned = false
  private trainedSamples = 0
  private quiet: number

  constructor(sampleRate: number) {
    const length = 2 ** Math.ceil(Math.log2(sampleRate * 0.45))
    this.reference = new Float32Array(length)
    this.microphone = new Float32Array(length)
    this.mask = length - 1
    this.firstLag = Math.ceil(sampleRate * 0.01)
    this.lastLag = Math.floor(sampleRate * 0.35)
    this.searchStep = Math.max(1, Math.round(sampleRate / 4000))
    this.window = Math.round(sampleRate * 0.032)
    this.precursor = Math.round(sampleRate * 0.016)
    this.smoothing = 1 - Math.exp(-1 / (0.008 * sampleRate))
    this.fastSmoothing = 1 - Math.exp(-1 / (0.001 * sampleRate))
    this.decay = 1 - Math.exp(-1 / (0.025 * sampleRate))
    this.quiet = this.window
  }

  get delaySamples() { return this.lag }

  reset() {
    this.reference.fill(0)
    this.microphone.fill(0)
    this.weights.fill(0)
    this.cursor = this.lag = this.searchLag = 0
    this.micPower = this.echoPower = this.crossPower = this.errorPower = this.fastErrorPower = 0
    this.pathGain = 0
    this.learned = false
    this.trainedSamples = 0
    this.quiet = this.window
  }

  process(mic: number, ref: number): number {
    const index = this.cursor++
    const write = index & this.mask
    this.reference[write] = ref
    this.microphone[write] = mic
    if (Math.abs(ref) > 0.0001) {
      if (this.quiet >= this.window) {
        this.referenceOnset = index
        this.searchLag = this.firstLag
        this.bestScore = 0
      }
      this.quiet = 0
    } else {
      this.quiet++
    }

    // Test each delay when its onset window is ready, spreading the search over render quanta.
    if (this.searchLag && index >= this.referenceOnset + this.searchLag + this.window + this.searchStep) {
      this.search()
    }
    if (!this.pathGain) return mic

    const start = write - this.lag + 12
    let prediction = 0
    let power = 0
    for (let i = 0; i < this.weights.length; i++) {
      const sample = this.reference[(start - i) & this.mask]
      prediction += this.weights[i] * sample
      power += sample * sample
    }
    const error = mic - prediction
    this.micPower += (mic * mic - this.micPower) * this.smoothing
    this.echoPower += (prediction * prediction - this.echoPower) * this.smoothing
    this.crossPower += (mic * prediction - this.crossPower) * this.smoothing
    this.errorPower += (error * error - this.errorPower) * this.smoothing
    this.fastErrorPower += (error * error - this.fastErrorPower) * this.fastSmoothing

    if (power < 1e-8 || this.crossPower <= this.echoPower * 0.12 || this.micPower < 1e-7) {
      this.pathGain *= 1 - this.decay
      if (this.pathGain < 0.01) {
        this.pathGain = 0
        this.weights.fill(0)
      }
    } else {
      if (++this.trainedSamples >= this.window && this.errorPower < this.echoPower * 0.10) this.learned = true
      if (this.errorPower < this.echoPower * 0.10) this.pathGain += (1 - this.pathGain) * this.decay
      // Once converged, near-end voice keeps the existing echo estimate in place.
      const doubleTalk = this.learned && Math.max(this.errorPower, this.fastErrorPower) > this.echoPower * 0.15
      if (!doubleTalk) {
        const correction = (this.learned ? 0.014 : 0.045) * error / (1e-6 + power)
        for (let i = 0; i < this.weights.length; i++) {
          const weight = this.weights[i] + correction * this.reference[(start - i) & this.mask]
          this.weights[i] = Math.max(-1, Math.min(1, weight))
        }
      }
    }

    if (mic === 0 || this.micPower < 1e-7) return mic
    // Limit cancellation to the mic's measured energy. In quiet frames also bound
    // individual samples so a stale path cannot put a tone into near-silence.
    const energyLimit = this.echoPower > this.micPower ? Math.sqrt(this.micPower / this.echoPower) : 1
    const cancellation = prediction * this.pathGain * energyLimit
    if (this.micPower >= 1e-5) return mic - cancellation
    const limit = Math.abs(mic)
    return mic - Math.max(-limit, Math.min(limit, cancellation))
  }

  private search() {
    if (this.searchLag === this.firstLag) this.onsetThreshold = this.correlationThreshold()
    this.correlate(this.searchLag, this.searchStep)
    this.searchLag += this.searchStep
    const threshold = this.onsetThreshold
    if (this.searchLag <= this.lastLag &&
      (this.bestScore < threshold || this.searchLag - this.bestLag < this.precursor)) return
    this.searchLag = 0
    if (this.bestScore < threshold) return

    const coarseLag = this.bestLag
    this.bestScore = 0
    for (let lag = Math.max(this.firstLag, coarseLag - this.searchStep + 1);
      lag <= Math.min(this.lastLag, coarseLag + this.searchStep - 1); lag++) {
      this.correlate(lag, 1)
    }
    if (this.bestScore < threshold || (this.pathGain > 0.9 && Math.abs(this.lag - this.bestLag) < 12)) return
    this.lag = this.bestLag
    this.weights.fill(0)
    this.weights[12] = Math.max(-1, Math.min(1, this.bestGain))
    this.pathGain = 1
    this.learned = false
    this.trainedSamples = 0
    this.micPower = this.echoPower = this.crossPower = this.errorPower = this.fastErrorPower = 0
  }

  private correlationThreshold() {
    let refPower = 0
    let curvaturePower = 0
    let product = 0
    // For a single sinusoid, the second difference is proportional to the signal.
    // Require a near-exact onset match when the reference offers no harmonic detail.
    for (let i = this.window >> 1; i < this.window; i++) {
      const index = this.referenceOnset + i
      const ref = this.reference[index & this.mask]
      const curvature = this.reference[(index - 1) & this.mask] + this.reference[(index + 1) & this.mask] - 2 * ref
      refPower += ref * ref
      curvaturePower += curvature * curvature
      product += curvature * ref
    }
    return product * product > 0.98 * refPower * curvaturePower ? 0.985 : 0.65
  }

  private correlate(lag: number, step: number) {
    let cross = 0
    let refPower = 0
    let micPower = 0
    let precursorPower = 0
    let differenceCross = 0
    let refDifferencePower = 0
    let micDifferencePower = 0
    for (let i = -this.precursor; i < 0; i += step) {
      const mic = this.microphone[(this.referenceOnset + lag + i) & this.mask]
      precursorPower += mic * mic
    }
    for (let i = 0; i < this.window; i += step) {
      const index = this.referenceOnset + i
      const ref = this.reference[index & this.mask]
      const mic = this.microphone[(index + lag) & this.mask]
      const refDifference = ref - this.reference[(index - 1) & this.mask]
      const micDifference = mic - this.microphone[(index + lag - 1) & this.mask]
      cross += mic * ref
      refPower += ref * ref
      micPower += mic * mic
      differenceCross += refDifference * micDifference
      refDifferencePower += refDifference * refDifference
      micDifferencePower += micDifference * micDifference
    }
    // A plausible path starts after a quiet mic precursor. Matching the phase of a
    // steady tone already present at the mic is insufficient.
    const precedingEnergy = precursorPower * this.window / this.precursor
    if (refPower <= 1e-7 || micPower <= this.window / step * 1e-7 || precedingEnergy > micPower * 0.02) return
    // Test the faster waveform changes as well. A shared fundamental can otherwise
    // dominate the score even when the harmonics and onset shape differ.
    if (differenceCross * differenceCross < 0.62 * refDifferencePower * micDifferencePower) return
    const score = cross * cross / (refPower * (micPower + 3 * precedingEnergy))
    if (score > this.bestScore) {
      this.bestScore = score
      this.bestLag = lag
      this.bestGain = cross / refPower
    }
  }
}
