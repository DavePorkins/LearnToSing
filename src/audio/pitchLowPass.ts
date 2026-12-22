/** Eighth-order Butterworth, low-Q sections first. One instance per channel.
 * The cutoff follows the decimated rate (5 kHz at 16 kHz). */
export class PitchLowPass {
  private readonly coefficients = new Float64Array(12)
  private readonly state = new Float64Array(8)

  constructor(private readonly stride: number) {
    const k = Math.tan(Math.PI * 0.3125 / stride)
    for (let i = 0; i < 4; i++) {
      const damping = 2 * Math.cos(Math.PI * (2 * i + 1) / 16)
      const scale = 1 / (1 + damping * k + k * k)
      this.coefficients[3 * i] = k * k * scale
      this.coefficients[3 * i + 1] = 2 * (k * k - 1) * scale
      this.coefficients[3 * i + 2] = (1 - damping * k + k * k) * scale
    }
  }

  filter(input: number) {
    if (this.stride === 1) return input
    const c = this.coefficients
    const z = this.state
    for (let i = 0, j = 0; i < 12; i += 3, j += 2) {
      const scaled = c[i] * input
      const output = scaled + z[j]
      z[j] = 2 * scaled - c[i + 1] * output + z[j + 1]
      z[j + 1] = scaled - c[i + 2] * output
      input = output
    }
    return input
  }
}
