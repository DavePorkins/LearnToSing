import { describe, expect, it } from 'vitest'
import { MpmDetector } from '../src/audio/mpm'
import { ReferenceCanceller } from '../src/audio/nlms'
import { centsBetween } from '../src/audio/pitchMath'

const rate = 16000
const delay = Math.round(rate * 0.06)
const voiceHz = 329.63
const tone = (hz: number, i: number) => Math.sin(2 * Math.PI * hz * i / rate)
const rms = (values: Float32Array) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length)

function runEcho(singingFrom: number, level: number, echoDelay = delay) {
  const filter = new ReferenceCanceller(rate)
  const length = rate * 2
  const ref = Float32Array.from({ length }, (_, i) => {
    const attack = Math.min(1, i / (rate * 0.025))
    const chord = i < rate * 1.2 ? 196 : 246.94
    return attack * (0.28 * tone(chord, i) + 0.14 * tone(chord * 2.003, i) + 0.08 * tone(chord * 3.009, i))
  })
  const echo = new Float32Array(length)
  const voice = new Float32Array(length)
  const residual = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const earlyReflection = ref[i - echoDelay - 37] ?? 0
    echo[i] = (ref[i - echoDelay] ?? 0) * 0.56 + earlyReflection * 0.18
    voice[i] = Math.max(0, Math.min(1, (i - singingFrom) / 160))
      * level * (tone(voiceHz, i) + 0.19 * tone(voiceHz * 2, i))
    residual[i] = filter.process(echo[i] + voice[i], ref[i])
  }
  return { filter, echo, residual, voice }
}

describe('delay-aligned reference cancellation', () => {
  it('outputs exact silence on headphones even after learning a speaker path', () => {
    const filter = new ReferenceCanceller(rate)
    const g3 = Float32Array.from({ length: rate * 2 }, (_, i) =>
      Math.min(1, i / 400) * 0.3 * tone(196, i))
    for (const ref of g3) expect(filter.process(0, ref)).toBe(0)
    expect(filter.delaySamples).toBe(0)

    filter.reset()
    for (let i = 0; i < rate; i++) filter.process((g3[i - delay] ?? 0) * 0.5, g3[i])
    expect(filter.delaySamples).toBeGreaterThan(0)
    for (let i = rate; i < g3.length; i++) expect(filter.process(0, g3[i])).toBe(0)
    const voice = 0.025
    expect(filter.process(voice, 0.2)).toBe(voice)
  })

  it.each([-0.04, 0, 0.006, 0.25])(
    'preserves headphone G3 with its onset %f seconds relative to the reference',
    voiceStart => {
      const filter = new ReferenceCanceller(rate)
      const detector = new MpmDetector(rate)
      const cleanVoice = Float32Array.from({ length: rate }, (_, i) =>
        Math.min(1, Math.max(0, (i - voiceStart * rate) / 400)) *
          (0.18 * tone(196, i) + 0.036 * tone(392, i) + 0.018 * tone(784, i)))
      const residual = cleanVoice.map((mic, i) => filter.process(mic, Math.min(1, i / 400) * 0.3 * tone(196, i)))
      expect(filter.delaySamples).toBe(0)
      expect(residual).toEqual(cleanVoice)
      const window = Math.ceil(rate * 0.064)
      for (let i = rate * 0.3; i + window <= residual.length; i += rate * 0.016) {
        expect(Math.abs(centsBetween(detector.detect(residual.subarray(i, i + window)).frequency, 196))).toBeLessThan(3)
      }
    },
  )

  it('does not learn a rich synth note from a later same-pitch headphone voice', () => {
    const filter = new ReferenceCanceller(rate)
    for (let i = 0; i < rate; i++) {
      const ref = Math.min(1, i / 400) *
        (0.28 * tone(196, i) + 0.14 * tone(196 * 2.003, i) + 0.08 * tone(196 * 3.009, i))
      const mic = Math.max(0, Math.min(1, (i - rate * 0.25) / 400)) *
        (0.18 * tone(196, i) + 0.036 * tone(392, i) + 0.018 * tone(784, i))
      expect(filter.process(mic, ref)).toBe(mic)
    }
    expect(filter.delaySamples).toBe(0)
  })

  it('finds and attenuates a 60 ms synth echo with a room reflection', () => {
    const { filter, echo, residual } = runEcho(Infinity, 0)
    expect(Math.abs(filter.delaySamples - delay)).toBeLessThan(12)
    const start = rate * 0.4
    const end = rate * 0.9
    expect(rms(residual.slice(start, end))).toBeLessThan(rms(echo.slice(start, end)) * 0.12)
    expect(rms(residual.slice(-2000))).toBeLessThan(rms(echo.slice(-2000)) * 0.12)
  })

  it.each([[rate * 0.7, 0.21], [delay, 0.075]])(
    'preserves a concurrent voice beginning at sample %i, and MPM detects its pitch',
    (start, level) => {
      const { residual, voice } = runEcho(start, level)
      const analysisStart = rate * 1.05
      const analysisEnd = analysisStart + Math.ceil(rate * 0.064)
      const window = residual.slice(analysisStart, analysisEnd)
      const cleanVoice = voice.slice(analysisStart, analysisEnd)
      const reading = new MpmDetector(rate).detect(window)
      expect(Math.abs(centsBetween(reading.frequency, voiceHz))).toBeLessThan(10)
      expect(reading.clarity).toBeGreaterThan(0.9)
      expect(rms(window) / rms(cleanVoice)).toBeGreaterThan(0.85)
      expect(rms(window) / rms(cleanVoice)).toBeLessThan(1.15)
    },
  )

  it('acquires a long delay and returns the raw mic again after the reference tail', () => {
    const lag = Math.round(rate * 0.31)
    const filter = new ReferenceCanceller(rate)
    const reference = Float32Array.from({ length: rate }, (_, i) =>
      i < rate * 0.45 ? 0.2 * tone(177 + 38 * i / rate, i) * Math.min(1, i / 600) : 0)
    for (let i = 0; i < reference.length; i++) {
      filter.process((reference[i - lag] ?? 0) * 0.46, reference[i])
    }
    expect(Math.abs(filter.delaySamples - lag)).toBeLessThan(12)
    expect(filter.process(0.024, 0)).toEqual(0.024)
  })

  it('does not alter a mic signal when the synth bus has no signal', () => {
    const filter = new ReferenceCanceller(rate)
    for (let i = 0; i < 2000; i++) {
      const voice = tone(voiceHz, i)
      expect(filter.process(voice, 0)).toBe(voice)
    }
    expect(filter.delaySamples).toBe(0)
  })

  it('clears the learned echo and delay when the reference filter is reset', () => {
    const filter = new ReferenceCanceller(rate)
    const ref = Float32Array.from({ length: rate }, (_, i) =>
      (0.2 * tone(173, i) + 0.1 * tone(346, i)) * Math.min(1, i / 600))
    for (let i = 0; i < ref.length; i++) filter.process((ref[i - delay] ?? 0) * 0.6, ref[i])
    expect(filter.delaySamples).toBeGreaterThan(0)
    filter.reset()
    expect(filter.delaySamples).toBe(0)
    expect(filter.process(0.018, 0)).toBe(0.018)
  })
})
