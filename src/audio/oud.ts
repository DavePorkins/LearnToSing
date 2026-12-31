import { midiToHz } from './pitchMath'

/** Two plucked strings, each fed by a fractional delay with frequency-dependent damping. */
export function renderOudString(midi: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const hz = midiToHz(midi)
  const pcm = new Float32Array(Math.round(sampleRate * 8))
  for (const [cents, level, pickPosition] of [[-2.7, 0.62, 0.18], [2.7, 0.38, 0.23]]) {
    const frequency = hz * 2 ** (cents / 1200)
    // The two-tap loss filter adds 0.28 samples of delay around the fundamental.
    const period = sampleRate / frequency - 0.28
    const delay = Math.floor(period)
    const fraction = period - delay
    const excitation = new Float32Array(delay + 2)
    let seed = cents > 0 ? 5279 : 1171
    let filtered = 0
    for (let i = 0; i < excitation.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      filtered += 0.56 * (seed / 0x80000000 - 1 - filtered)
      excitation[i] = filtered
    }
    const pickDelay = Math.max(1, Math.round(pickPosition * delay))
    const history = excitation.map((value, i) => value - excitation[(i + excitation.length - pickDelay) % excitation.length])
    const feedback = Math.exp(-1 / (1.65 * frequency))
    let previous = 0
    let head = 0
    for (let i = 0; i < pcm.length; i++) {
      const newer = (head + history.length - delay) % history.length
      const older = (newer + history.length - 1) % history.length
      const delayed = history[newer] * (1 - fraction) + history[older] * fraction
      history[head] = feedback * (0.72 * delayed + 0.28 * previous)
      pcm[i] += level * delayed
      previous = delayed
      head = (head + 1) % history.length
    }
  }

  let peak = 0
  for (let i = 0; i < pcm.length; i++) {
    // Lift the late string vibrations while leaving the pick attack at its original level.
    const seconds = i / sampleRate
    pcm[i] *= 1 + 0.36 * seconds / (1 + 0.18 * seconds)
    peak = Math.max(peak, Math.abs(pcm[i]))
  }
  const gain = 0.94 / Math.max(0.01, peak)
  // Short delay lines lose their fundamental before the soft attack finishes.
  const support = 0.2 * Math.max(0, Math.min(1, (midi - 84) / 12))
  const fadeFrames = Math.round(sampleRate * 0.34)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / sampleRate
    const body = support && support * Math.sin(2 * Math.PI * hz * t) * Math.exp(-5 * t)
    pcm[i] = (pcm[i] * gain * (1 - support) + body) * Math.min(1, (pcm.length - 1 - i) / fadeFrames)
  }
  return pcm
}
