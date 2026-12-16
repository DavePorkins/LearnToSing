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
  private readonly searchInterval: number
  private readonly smoothing: number
  private readonly fastSmoothing: number
  private cursor = 0
  private tail = 0
  private lag = 0
  private nextSearch = 0
  private searchAt = 0
  private searchLag = 0
  private searchEnd = 0
  private searchStride = 0
  private bestScore = 0
  private bestLag = 0
  private bestGain = 0
  private echoPower = 0
  private errorPower = 0
  private fastErrorPower = 0
  private learned = false
  private trainedSamples = 0
  private quiet = 0
  private readonly tailLength: number

  constructor(sampleRate: number) {
    const length = 2 ** Math.ceil(Math.log2(sampleRate * 0.45))
    this.reference = new Float32Array(length)
    this.microphone = new Float32Array(length)
    this.mask = length - 1
    this.firstLag = Math.ceil(sampleRate * 0.01)
    this.lastLag = Math.floor(sampleRate * 0.35)
    this.searchStep = Math.max(1, Math.round(sampleRate / 4000))
    this.window = Math.round(sampleRate * 0.032)
    this.searchInterval = Math.round(sampleRate * 0.105)
    this.tailLength = this.lastLag + this.window + this.weights.length
    this.smoothing = 1 - Math.exp(-1 / (0.008 * sampleRate))
    this.fastSmoothing = 1 - Math.exp(-1 / (0.001 * sampleRate))
    this.quiet = this.window
  }

  get delaySamples() { return this.lag }

  reset() {
    this.reference.fill(0)
    this.microphone.fill(0)
    this.weights.fill(0)
    this.cursor = this.tail = this.lag = this.nextSearch = this.searchStride = 0
    this.echoPower = this.errorPower = this.fastErrorPower = 0
    this.learned = false
    this.trainedSamples = 0
    this.quiet = this.window
  }

  process(mic: number, ref: number): number {
    const write = this.cursor++ & this.mask
    this.reference[write] = ref
    this.microphone[write] = mic
    if (Math.abs(ref) > 0.0001) {
      if (this.quiet >= this.window) this.nextSearch = this.cursor
      this.quiet = 0
      this.tail = this.tailLength
    } else {
      this.quiet++
      if (this.tail === 0) return mic
      this.tail--
    }

    if (!this.searchStride && this.cursor >= this.nextSearch &&
      (!this.lag || !this.learned || this.errorPower > this.echoPower * 0.35)) {
      this.searchAt = write
      this.searchLag = this.firstLag
      this.searchEnd = this.lastLag
      this.searchStride = this.searchStep
      this.bestScore = 0
      this.nextSearch = this.cursor + (this.lag ? this.searchInterval : this.window)
    }
    // Spread delay acquisition across render quanta. Refine the coarse peak at sample resolution.
    for (let i = 0; i < 4 && this.searchStride; i++) this.search()
    if (!this.lag) return mic

    const weights = this.weights
    const start = write - this.lag + 12
    let prediction = 0
    let power = 0
    for (let i = 0; i < weights.length; i++) {
      const sample = this.reference[(start - i) & this.mask]
      prediction += weights[i] * sample
      power += sample * sample
    }
    if (power < 1e-8) return mic
    const error = mic - prediction
    this.echoPower += (prediction * prediction - this.echoPower) * this.smoothing
    this.errorPower += (error * error - this.errorPower) * this.smoothing
    this.fastErrorPower += (error * error - this.fastErrorPower) * this.fastSmoothing
    if (++this.trainedSamples >= this.window && this.echoPower > 1e-9 && this.errorPower < this.echoPower * 0.10) {
      this.learned = true
    }
    // Once converged, near-end voice keeps the existing echo estimate in place.
    const doubleTalk = this.learned && Math.max(this.errorPower, this.fastErrorPower) > this.echoPower * 0.15
    if (!doubleTalk) {
      const correction = (this.learned ? 0.014 : 0.045) * error / (1e-6 + power)
      for (let i = 0; i < weights.length; i++) {
        weights[i] += correction * this.reference[(start - i) & this.mask]
      }
    }
    return error
  }

  private search() {
    const lag = this.searchLag
    const step = this.searchStride === 1 ? 1 : this.searchStep
    this.correlate(lag, step, true)
    this.searchLag += this.searchStride
    if (this.searchLag <= this.searchEnd) return
    if (this.searchStride > 1 && this.bestScore > 0.12) {
      this.searchLag = Math.max(this.firstLag, this.bestLag - this.searchStep + 1)
      this.searchEnd = Math.min(this.lastLag, this.bestLag + this.searchStep - 1)
      this.searchStride = 1
      return
    }
    this.searchStride = 0
    // Strong coherence is required to replace an established path during double-talk.
    const threshold = this.lag ? Math.max(0.82, this.correlate(this.lag, 1, false) + 0.08) : 0.28
    if (this.bestScore < threshold || (this.lag && Math.abs(this.lag - this.bestLag) < 12)) return
    this.lag = this.bestLag
    this.weights.fill(0)
    this.weights[12] = Math.max(-4, Math.min(4, this.bestGain))
    this.learned = false
    this.trainedSamples = 0
    this.echoPower = this.errorPower = this.fastErrorPower = 0
  }

  private correlate(lag: number, step: number, updateBest: boolean): number {
    let cross = 0
    let refPower = 0
    let micPower = 0
    for (let i = 0; i < this.window; i += step) {
      const index = this.searchAt - i
      const ref = this.reference[(index - lag) & this.mask]
      const mic = this.microphone[index & this.mask]
      cross += mic * ref
      refPower += ref * ref
      micPower += mic * mic
    }
    if (refPower <= 1e-7 || micPower <= 1e-8) return 0
    const score = cross * cross / (refPower * micPower)
    if (updateBest && score > this.bestScore) {
      this.bestScore = score
      this.bestLag = lag
      this.bestGain = cross / refPower
    }
    return score
  }
}
