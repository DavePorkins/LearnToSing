import { describe, expect, it } from 'vitest'
import { analyzePcmClip, VoiceAnalyzer } from './voiceAnalysis'
import type { VoiceAnalysisFrame } from './voiceAnalysis'

const sampleRate = 48000
const fftSize = 2048
const tau = 2 * Math.PI

function partials(frequency: number, amplitudes: number[], gain = 1): Float32Array {
  return Float32Array.from({ length: fftSize }, (_, i) =>
    gain * amplitudes.reduce((sum, amplitude, partial) =>
      sum + amplitude * Math.sin(tau * (partial + 1) * frequency * i / sampleRate), 0))
}

function seededNoise(): () => number {
  let state = 0x7d91e3
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x80000000 - 1
  }
}

function vowelPcm(f1: number, f2: number, frequency = 120, rate = sampleRate): Float32Array {
  const samples = new Float32Array(Math.round(rate * 0.18))
  const period = Math.round(rate / frequency)
  // A short, smooth glottal pulse supplies energy across both resonance bands.
  const pulseLength = Math.round(rate * 0.0007)
  for (let i = 0; i < samples.length; i++) {
    const position = i % period
    if (position < pulseLength) samples[i] = 0.5 - 0.5 * Math.cos(tau * position / pulseLength)
  }
  for (const [formant, bandwidth] of [[f1, 80], [f2, 105]]) {
    const r = Math.exp(-Math.PI * bandwidth / rate)
    const feedback = 2 * r * Math.cos(tau * formant / rate)
    let previous = 0
    let older = 0
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i] + feedback * previous - r * r * older
      samples[i] = sample
      older = previous
      previous = sample
    }
  }
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  return samples.map((value) => 0.6 * value / peak)
}

function trackVibrato(analyzer: VoiceAnalyzer, rateHz: number, extentCents: number, offset = 0): VoiceAnalysisFrame {
  const duration = 1.2
  const pcm = new Float32Array(Math.round(duration * sampleRate))
  const frequencyAt = (time: number) => 330 * 2 ** (extentCents * Math.sin(tau * rateHz * time) / 1200)
  let phase = 0
  for (let i = 0; i < pcm.length; i++) {
    phase += tau * frequencyAt(i / sampleRate) / sampleRate
    pcm[i] = 0.4 * Math.sin(phase)
  }
  // Alternating hops exercise interpolation onto the internal pitch grid.
  let frame: VoiceAnalysisFrame | undefined
  for (let end = fftSize, i = 0; end <= pcm.length; end += i++ % 2 ? 576 : 864) {
    const time = end / sampleRate
    const pitchTime = (end - fftSize / 2) / sampleRate
    frame = analyzer.analyze(pcm.subarray(end - fftSize, end), frequencyAt(pitchTime), 0.98, offset + time, frame)
  }
  if (!frame) throw new Error('Expected at least one vibrato frame')
  return frame
}

describe('VoiceAnalyzer', () => {
  it('distinguishes a bright spectrum from a dark one independently of gain', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    const dark = analyzer.analyze(partials(220, [0.5, 0.1, 0.03]), 220, 1, 0.04)
    const upper = [0.28, 0.14, 0.08, 0.10, 0.14, 0.16, 0.19, 0.21, 0.18, 0.16, 0.12]
    const bright = analyzer.analyze(partials(220, upper, 0.5), 220, 1, 0.06)
    const quieter = analyzer.analyze(partials(220, upper, 0.125), 220, 1, 0.08)
    expect(bright.brightness - dark.brightness).toBeGreaterThan(0.35)
    expect(bright.centroidHz - dark.centroidHz).toBeGreaterThan(750)
    expect(bright.tiltDbPerOct).toBeGreaterThan(dark.tiltDbPerOct)
    expect(quieter.brightness).toBeCloseTo(bright.brightness, 5)
    expect(quieter.rmsDb - bright.rmsDb).toBeCloseTo(20 * Math.log10(0.25), 5)
    expect(quieter.spectrumBands).toHaveLength(32)
    expect(Math.max(...quieter.spectrumBands)).toBeCloseTo(1, 6)
    expect(quieter.harmonics).toHaveLength(8)
  })

  it('measures the relative energy of a 2900 Hz harmonic boost', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    const amplitudes = [0.4, 0.20, 0.10, 0.07, 0.02, 0.01, 0.01, 0.01, 0.01, 0.01]
    const plain = analyzer.analyze(partials(290, amplitudes), 290, 1, 0.04)
    amplitudes[9] = 0.38
    const boosted = analyzer.analyze(partials(290, amplitudes), 290, 1, 0.06)
    expect(plain.singerFormantRatio).toBeLessThan(0.01)
    expect(boosted.singerFormantRatio - plain.singerFormantRatio).toBeGreaterThan(0.35)
  })

  it('reports higher HNR for a periodic tone than the same tone mixed with noise', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    const signal = partials(223, [0.27, 0.12, 0.09, 0.06, 0.04])
    const clean = analyzer.analyze(signal, 223, 1, 0.04)
    const noise = seededNoise()
    const breathy = analyzer.analyze(signal.map((sample) => sample + noise() * 0.29), 223, 0.62, 0.06)
    expect(clean.hnrDb).toBeGreaterThan(18)
    expect(breathy.voiced).toBe(true)
    expect(breathy.hnrDb).toBeLessThan(10)
  })

  it('measures H1 minus H2 on off-bin harmonics', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    const lighter = analyzer.analyze(partials(247, [0.48, 0.06, 0.03]), 247, 1, 0.04)
    const richer = analyzer.analyze(partials(247, [0.12, 0.42, 0.05]), 247, 1, 0.06)
    expect(lighter.h1MinusH2Db).toBeCloseTo(20 * Math.log10(0.48 / 0.06), 0)
    expect(richer.h1MinusH2Db).toBeCloseTo(20 * Math.log10(0.12 / 0.42), 0)
    expect(richer.harmonics[1]).toBe(1)
  })

  it('classifies onset slopes once and clears history across resets', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    const tone = partials(220, [0.4])
    const silence = new Float32Array(fftSize)
    analyzer.analyze(silence, 0, 0, 0.04)
    expect(analyzer.analyze(tone, 220, 1, 0.056).onsetKind).toBe('hard')
    expect(analyzer.analyze(tone, 220, 1, 0.072).onsetKind).toBe('none')
    analyzer.analyze(tone, 0, 0, 0.088)
    expect(analyzer.analyze(tone, 220, 1, 0.104).onsetKind).toBe('soft')
    analyzer.reset()
    expect(analyzer.analyze(tone, 220, 1, 0.12).onsetKind).toBe('balanced')
  })

  it.each([
    [6, 55, 'healthy'],
    [3.8, 65, 'slow-wobble'],
    [8.8, 45, 'fast-tremolo'],
  ] as const)('measures %s Hz pitch modulation with ±%s cents as %s', (rate, extent, kind) => {
    const frame = trackVibrato(new VoiceAnalyzer(sampleRate), rate, extent)
    expect(frame.vibratoKind).toBe(kind)
    expect(frame.vibratoRateHz).toBeGreaterThan(rate - 0.7)
    expect(frame.vibratoRateHz).toBeLessThan(rate + 0.7)
    expect(frame.vibratoExtentCents).toBeGreaterThan(extent - 20)
    expect(frame.vibratoExtentCents).toBeLessThan(extent + 20)
    expect(frame.vibratoRegularity).toBeGreaterThan(0.45)
  })

  it('clears vibrato after unvoiced input and ignores steady pitch', () => {
    const analyzer = new VoiceAnalyzer(sampleRate)
    expect(trackVibrato(analyzer, 6, 55).vibratoKind).toBe('healthy')
    const silence = analyzer.analyze(new Float32Array(fftSize), 0, 0, 1.21)
    expect(silence.vibratoKind).toBe('none')
    expect(silence.vibratoExtentCents).toBe(0)
    expect(trackVibrato(analyzer, 0, 0, 1.21).vibratoRateHz).toBe(0)
  })

  it.each([
    ['a', 730, 1100, 48000],
    ['e', 480, 1950, 48000],
    ['i', 280, 2250, 44100],
    ['o', 500, 950, 48000],
    ['u', 310, 850, 16000],
  ] as const)('estimates /%s/ formants near %i and %i Hz at %i Hz', (zone, f1, f2, rate) => {
    const frame = new VoiceAnalyzer(rate).analyze(vowelPcm(f1, f2, 120, rate), 120, 0.98, 0.18)
    expect(frame.f1Hz).toBeGreaterThan(f1 - 100)
    expect(frame.f1Hz).toBeLessThan(f1 + 100)
    expect(frame.f2Hz).toBeGreaterThan(f2 - 200)
    expect(frame.f2Hz).toBeLessThan(f2 + 200)
    expect(frame.vowelZone).toBe(zone)
  })
})

describe('analyzePcmClip', () => {
  it('summarizes silence, a steady note and a sustained note with vibrato', () => {
    const rate = 16000
    const clip = new Float32Array(rate * 3)
    let phase = 0
    for (let i = rate / 4; i < clip.length - rate / 4; i++) {
      const time = i / rate
      const pitch = time < 1 ? 220 : 330 * 2 ** (55 * Math.sin(tau * 6 * (time - 1)) / 1200)
      phase += tau * pitch / rate
      clip[i] = 0.30 * Math.sin(phase) + 0.12 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase)
    }
    const summary = analyzePcmClip(clip, rate)
    expect(summary.durationSec).toBe(3)
    expect(summary.framesCount).toBe(Math.ceil(3 / 0.016))
    expect(summary.voicedRatio).toBeGreaterThan(0.78)
    expect(summary.voicedRatio).toBeLessThan(0.90)
    expect(summary.vocalFryRatio).toBe(0)
    expect(summary.minHz).toBeCloseTo(220, 0)
    expect(summary.medianHz).toBeGreaterThan(315)
    expect(summary.maxHz).toBeLessThan(345)
    expect(summary.maxHz).toBeGreaterThan(335)
    expect(summary.medianBrightness).toBeGreaterThan(0)
    expect(summary.medianCentroidHz).toBeGreaterThan(350)
    expect(summary.medianHnrDb).toBeGreaterThan(18)
    expect(summary.medianH1MinusH2Db).toBeGreaterThan(5)
    expect(summary.vibratoRatio).toBeGreaterThan(0.25)
    expect(summary.medianVibratoRateHz).toBeCloseTo(6, 0)
    expect(summary.medianVibratoExtentCents).toBeGreaterThan(35)
    expect(summary.medianVibratoExtentCents).toBeLessThan(75)
  })

  it('reports finite defaults for empty and short silent clips', () => {
    const empty = analyzePcmClip(new Float32Array(0), 16000)
    expect(empty.framesCount).toBe(0)
    expect(empty.dominantVowel).toBe('none')
    expect(Object.values(empty).filter((value) => typeof value === 'number').every(Number.isFinite)).toBe(true)
    const short = analyzePcmClip(new Float32Array(80), 16000)
    expect(short.framesCount).toBe(1)
    expect(short.voicedRatio).toBe(0)
    expect(short.medianHz).toBe(0)
  })

  it('counts sparse fry pulses separately from pitched voice', () => {
    const rate = 16000
    const fry = Float32Array.from({ length: rate / 2 }, (_, i) => {
      const distance = ((i / rate) % 0.025 - 0.008) / 0.001
      return 0.18 * Math.exp(-(distance ** 2))
    })
    const summary = analyzePcmClip(fry, rate)
    expect(summary.vocalFryRatio).toBeGreaterThan(0.65)
    expect(summary.voicedRatio).toBeLessThan(0.1)
  })
})
