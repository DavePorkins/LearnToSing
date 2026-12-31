import { describe, expect, it } from 'vitest'
import { analyzeClipPcm, clipRowsPerSemitone, isClipNoteSounding, reverseSamples } from '../src/audio/clipAnalysis'
import { midiToHz } from '../src/audio/pitchMath'

const melody = [60, 64, 67, 69]
function signal(rate: number, harmony?: number) {
  return Float32Array.from({ length: 2 * rate }, (_, i) => {
    const time = i / rate
    const phase = 2 * Math.PI * midiToHz(melody[Math.floor(time * 2)]) * time
    return 0.5 * Math.sin(phase) + 0.15 * Math.sin(phase * 2)
      + (harmony ? 0.25 * Math.sin(2 * Math.PI * midiToHz(harmony) * time) : 0)
  })
}

describe('offline clip analysis', () => {
  it.each([16000, 44100, 48000])('separates four 110 ms semitones at %i Hz', rate => {
    const run = [76, 75, 76, 75]
    const samples = Float32Array.from({ length: rate * 0.44 }, (_, i) => {
      const midi = run[Math.floor(i / (rate * 0.11))]
      return 0.6 * Math.sin(2 * Math.PI * midiToHz(midi) * i / rate)
    })
    const lead = analyzeClipPcm(samples, rate).notes.filter(note => note.track === 'lead')
    expect(lead.map(note => note.midi)).toEqual(run)
    lead.forEach((note, i) => {
      expect(Math.abs(note.startSec - i * 0.11)).toBeLessThan(0.03)
      expect(Math.abs(note.endSec - (i + 1) * 0.11)).toBeLessThan(0.03)
    })
  })

  it.each([16000, 48000])('splits a re-attacked C5 through a non-silent dip at %i Hz', rate => {
    const samples = Float32Array.from({ length: rate * 0.4 }, (_, i) => {
      const gain = i >= rate * 0.16 && i < rate * 0.2 ? 0.04 : 0.6
      return gain * Math.sin(2 * Math.PI * midiToHz(72) * i / rate)
    })
    expect(analyzeClipPcm(samples, rate).notes).toMatchObject([
      { track: 'lead', midi: 72, startSec: 0, endSec: 0.2 },
      { track: 'lead', midi: 72, startSec: 0.2, endSec: 0.4 },
    ])
  })

  it.each([44100, 48000, 16000])('times four held notes and finds C major at %i Hz', rate => {
    const result = analyzeClipPcm(signal(rate), rate)
    expect(result.notes.map(note => note.midi)).toEqual(melody)
    result.notes.forEach((note, i) => {
      expect(note.track).toBe('lead')
      expect(Math.abs(note.startSec - i / 2)).toBeLessThan(0.06)
      expect(Math.abs(note.endSec - (i + 1) / 2)).toBeLessThan(0.06)
      expect(result.spectrogram[(i * 25 + 12) * result.rows + (132 - note.midi) * clipRowsPerSemitone]).toBeGreaterThan(200)
    })
    expect(result.keys.some(key => key.rootMidi % 12 === 0 && key.kind === 'major')).toBe(true)
    expect(result.columns).toBe(100)
    expect(result.rows).toBe(433)
    expect(result.spectrogram.length).toBe(100 * 433)
  })

  it.each([48, 53, 55])('keeps harmony %i across the changing lead', harmony => {
    const result = analyzeClipPcm(signal(48000, harmony), 48000)
    expect(result.notes.filter(n => n.track === 'lead').map(n => n.midi)).toEqual(melody)
    expect(result.notes.filter(n => n.track === 'side')).toMatchObject([{ midi: harmony, startSec: 0, endSec: 2 }])
    expect(result.frames[33].midi).toBeCloseTo(64, 1)
    expect(result.frames[33].secondary).toHaveLength(1)
    expect(result.frames[33].secondary[0]).toBeCloseTo(harmony, 1)
  })

  it('uses spectral flux for a new B4 attack without a dip and leaves a slow swell intact', () => {
    const rate = 48000
    const lead = (gain: (t: number) => number) => analyzeClipPcm(
      Float32Array.from({ length: rate }, (_, i) =>
        gain(i / rate) * Math.sin(2 * Math.PI * midiToHz(71) * i / rate)), rate).notes
    expect(lead(t => t < 0.5 ? 0.15 : 0.8)).toMatchObject([
      { midi: 71, endSec: 0.5 }, { midi: 71, startSec: 0.5 },
    ])
    expect(lead(t => 0.15 + 0.65 * t)).toMatchObject([{ midi: 71, startSec: 0, endSec: 1 }])
  })

  it('retains the fractional contour while grouping a slightly sharp note', () => {
    const samples = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(2 * Math.PI * midiToHz(69.25) * i / 48000))
    const result = analyzeClipPcm(samples, 48000)
    expect(result.frames[20].midi).toBeCloseTo(69.25, 1)
    expect(result.notes).toMatchObject([{ midi: 69, startSec: 0, endSec: 1 }])
  })

  it('separates silent gaps and rejects attacks shorter than a held note', () => {
    const rate = 16000
    const samples = Float32Array.from({ length: rate * 2 }, (_, i) => {
      const t = i / rate
      return (t >= 0.4 && t < 1) || (t >= 1.3 && t < 1.35) ? 0.5 * Math.sin(2 * Math.PI * 440 * t) : 0
    })
    expect(analyzeClipPcm(samples, rate).notes).toMatchObject([{ midi: 69, startSec: 0.4, endSec: 1 }])
  })

  it('reverses a copy without touching the original', () => {
    const samples = Float32Array.of(0, -0.5, 0.25)
    expect([...reverseSamples(samples)]).toEqual([0.25, -0.5, 0])
    expect([...samples]).toEqual([0, -0.5, 0.25])
  })

  it.each([0, 48000])('returns finite empty estimates for %i silent samples', count => {
    const result = analyzeClipPcm(new Float32Array(count), 48000)
    expect(result.notes).toEqual([])
    expect(result.keys).toEqual([])
    expect(result.frames.every(frame => frame.midi === 0 && !frame.secondary.length)).toBe(true)
    expect(result.spectrogram.every(level => level === 0)).toBe(true)
    expect(result.durationSec).toBe(count / 48000)
    expect(result.bpm).toBeUndefined()
  })

  it.each([96, 120])('estimates a %i BPM pulse from the spectral flux', bpm => {
    const rate = 22050
    const samples = Float32Array.from({ length: 8 * rate }, (_, i) => {
      const time = (i / rate + 0.1) % (60 / bpm)
      return time < 0.06 ? 0.5 * Math.exp(-90 * time) * Math.sin(2 * Math.PI * 440 * time) : 0
    })
    const result = analyzeClipPcm(samples, rate)
    expect(result.bpm?.bpm).toBeGreaterThanOrEqual(bpm - 2)
    expect(result.bpm?.bpm).toBeLessThanOrEqual(bpm + 2)
  })

  it('switches sounding notes at their shared boundary in either playback direction', () => {
    const [before, after] = analyzeClipPcm(signal(44100), 44100).notes
    expect(before.endSec).toBe(after.startSec)
    expect(isClipNoteSounding(before, before.endSec, false)).toBe(false)
    expect(isClipNoteSounding(after, after.startSec, false)).toBe(true)
    expect(isClipNoteSounding(before, before.endSec, true)).toBe(true)
    expect(isClipNoteSounding(after, after.startSec, true)).toBe(false)
  })
})

describe('offline contour smoothing', () => {
  const rate = 48000
  function analyzeRun(middle: number, ms: number) {
    const samples = Float32Array.from({ length: rate }, (_, i) => {
      const pitch = i >= 19200 && i < 19200 + ms * 48 ? middle : 69
      return pitch ? 0.6 * Math.sin(2 * Math.PI * midiToHz(pitch) * i / rate) : 0
    })
    return analyzeClipPcm(samples, rate)
  }

  it.each([[81, 160], [57, 140], [74, 40]])('repairs a %i MIDI interruption of %i ms', (pitch, ms) => {
    const result = analyzeRun(pitch, ms)
    expect(result.notes).toMatchObject([{ midi: 69, startSec: 0, endSec: 1 }])
    expect(result.frames.every(frame => Math.round(frame.midi) === 69)).toBe(true)
  })

  it('bridges short silence in the contour but preserves the new attack in the blocks', () => {
    const result = analyzeRun(0, 80)
    expect(result.notes.map(n => n.midi)).toEqual([69, 69])
    expect(result.frames.every(frame => Math.round(frame.midi) === 69)).toBe(true)
  })

  it('keeps longer rests and deliberate octave changes', () => {
    expect(analyzeRun(0, 100).notes.map(n => n.midi)).toEqual([69, 69])
    expect(analyzeRun(81, 240).notes.map(n => n.midi)).toEqual([69, 81, 69])
  })

  it('requires 75 ms of lead and 200 ms of sufficiently strong harmony', () => {
    const samples = signal(rate, 53)
    const tracks = (ms: number) => analyzeClipPcm(samples.slice(0, ms * 48), rate).notes.map(n => n.track)
    expect(tracks(74)).toEqual([])
    expect(tracks(75)).toEqual(['lead'])
    expect(tracks(199)).toEqual(['lead'])
    expect(tracks(200)).toEqual(['lead', 'side'])
    const weak = Float32Array.from({ length: rate }, (_, i) =>
      0.6 * Math.sin(2 * Math.PI * 440 * i / rate) + 0.15 * Math.sin(2 * Math.PI * 330 * i / rate))
    const result = analyzeClipPcm(weak, rate)
    expect(result.frames[10].secondary.length).toBe(1)
    expect(result.notes.map(n => n.track)).toEqual(['lead'])
  })
})
