/** Coarse-to-fine normalized cross-correlation. Compare only a subsample of
 * the overlap during search, then align the chosen grain to a whole sample. */
function match(input: Float32Array, reference: Float32Array, offset: number, length: number,
  target: number, low: number, high: number, stride: number) {
  let best = target
  let bestScore = -Infinity
  function search(from: number, to: number, step: number) {
    for (let candidate = from; candidate <= to; candidate += step) {
      let dot = 0, power = 0
      for (let i = 0; i < length; i += stride) {
        const sample = input[candidate + i]
        dot += sample * reference[offset + i]
        power += sample * sample
      }
      // Reference energy is constant within a search. Prefer the nominal
      // timestamp when several periods line up equally well.
      const distance = Math.abs(candidate - target) / Math.max(1, high - low)
      const score = dot / Math.sqrt(power + 1e-12) * (1 - 0.02 * distance)
      if (score > bestScore || (score === bestScore && Math.abs(candidate - target) < Math.abs(best - target))) {
        bestScore = score
        best = candidate
      }
    }
  }
  search(low, high, stride)
  if (stride > 1) search(Math.max(low, best - stride), Math.min(high, best + stride), 1)
  return best
}

/** WSOLA with 40 ms frames, complementary Hann halves and an absolute
 * synthesis clock. No sample-rate conversion, even during reverse playback. */
export function stretchPcm(input: Float32Array, rate: number, speed: number): Float32Array {
  if (speed === 1 || !input.length) return input.slice()
  if (!(speed > 0 && speed < 1)) throw new RangeError('Invalid stretch speed')
  const output = new Float32Array(Math.round(input.length / speed))
  if (input.length === 1) return output.fill(input[0])
  const hop = Math.max(1, Math.min(Math.floor(input.length / 2), Math.round(rate * 0.02)))
  const radius = Math.round(rate * 0.008)
  const stride = Math.max(1, Math.round(rate / 6000))
  const window = Float32Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / hop))
  output.set(input.subarray(0, 2 * hop))
  for (let out = hop; out < output.length; out += hop) {
    const count = Math.min(2 * hop, output.length - out)
    const limit = Math.max(0, input.length - count)
    const target = Math.min(limit, Math.round(out * speed))
    const start = match(input, output, out, Math.min(hop, count), target,
      Math.max(0, target - radius), Math.min(limit, target + radius), stride)
    for (let i = 0; i < count; i++) {
      const weight = i < hop ? window[i] : 1
      output[out + i] += weight * (input[start + i] - output[out + i])
    }
  }
  return output
}

/** Keep the exact A/B period. Extend the tail with a phase-matched grain
 * from inside the loop, then crossfade that continuation into the head.
 * The wrap itself falls between two consecutive samples of the same grain. */
export function crossfadeLoop(input: Float32Array, rate: number): Float32Array {
  const result = input.slice()
  const n = input.length
  const fade = Math.min(Math.round(rate * 0.045), Math.floor(n / 4))
  if (fade < 2) return result
  const tail = n - fade
  const grain = match(input, input, tail, fade, n - 2 * fade,
    n - 3 * fade, n - 2 * fade, Math.max(1, Math.round(rate / 6000)))
  for (let i = 0; i < fade; i++) {
    const angle = Math.PI * 0.5 * i / (fade - 1)
    const from = Math.cos(angle), to = Math.sin(angle)
    // Complementary Hann gains on the aligned (correlated) tail, equal
    // power across the independent signals on either side of the cut.
    result[tail + i] = input[tail + i] * from * from + input[grain + i] * to * to
    result[i] = input[grain + fade + i] * from + input[i] * to
  }
  return result
}
