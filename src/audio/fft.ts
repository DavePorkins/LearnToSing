/** Reusable radix-2 FFT. Magnitudes are overwritten on every transform. */
export class WindowedFft {
  private readonly real: Float64Array
  private readonly imag: Float64Array
  private readonly reverse: Uint32Array
  private readonly fftCos: Float64Array
  private readonly fftSin: Float64Array
  readonly magnitudes: Float64Array

  constructor(private readonly fftSize: number) {
    if (!Number.isSafeInteger(fftSize) || fftSize < 2 || !Number.isInteger(Math.log2(fftSize))) {
      throw new RangeError('FFT size must be a power of two')
    }

    this.real = new Float64Array(fftSize)
    this.imag = new Float64Array(fftSize)
    this.reverse = new Uint32Array(fftSize)
    this.fftCos = new Float64Array(fftSize / 2)
    this.fftSin = new Float64Array(fftSize / 2)
    this.magnitudes = new Float64Array(fftSize / 2 + 1)
    for (let i = 1; i < fftSize; i++) {
      this.reverse[i] = (this.reverse[i >> 1] >> 1) + (i % 2) * (fftSize / 2)
    }
    for (let i = 0; i < fftSize / 2; i++) {
      this.fftCos[i] = Math.cos(2 * Math.PI * i / fftSize)
      this.fftSin[i] = -Math.sin(2 * Math.PI * i / fftSize)
    }
  }

  transform(samples: Float32Array, start: number, window: Float64Array, mean = 0): void {
    const { real, imag, reverse, fftCos, fftSin, fftSize } = this
    real.fill(0)
    imag.fill(0)
    const end = Math.min(fftSize, samples.length - start)
    for (let i = Math.max(0, -start); i < end; i++) real[reverse[i]] = (samples[start + i] - mean) * window[i]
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
}
