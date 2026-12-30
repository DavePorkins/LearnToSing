import { micFftSize } from '../src/audio/audioEngine'
import { describe, expect, it } from 'vitest'
import { MusicMelodyTracker } from '../src/audio/musicMelody'
import { centsBetween, midiToHz } from '../src/audio/pitchMath'

const sampleRate = 48000
const fftSize = 4096

/** Simple deterministic radix-2 FFT + Blackman window matching Web Audio AnalyserNode dB output. */
function spectrumDbFromSignal(samples: Float32Array): Float32Array {
  const n = samples.length
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  let windowSum = 0
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / (n - 1)
    const w = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
    re[i] = samples[i] * w
    windowSum += w
  }

  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr
      const ti = im[i]; im[i] = im[j]; im[j] = ti
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      const half = len >> 1
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }

  const bins = new Float32Array(n / 2)
  const scale = 2 / windowSum
  for (let k = 0; k < bins.length; k++) {
    const mag = Math.hypot(re[k], im[k]) * scale
    bins[k] = mag > 1e-9 ? 20 * Math.log10(mag) : -180
  }
  return bins
}

function addHarmonicTone(target: Float32Array, freqHz: number, amplitude: number, harmonics = 6, decay = 0.72) {
  for (let h = 1; h <= harmonics; h++) {
    const fh = freqHz * h
    if (fh >= sampleRate / 2) break
    const amp = amplitude * Math.pow(decay, h - 1)
    const phase = h * 0.61
    const omega = (2 * Math.PI * fh) / sampleRate
    for (let i = 0; i < target.length; i++) target[i] += amp * Math.sin(omega * i + phase)
  }
}

function addDeterministicNoise(target: Float32Array, amplitude: number, seed = 1337) {
  let state = seed >>> 0
  for (let i = 0; i < target.length; i++) {
    state = (1664525 * state + 1013904223) >>> 0
    const white = (state / 0xffffffff) * 2 - 1
    target[i] += white * amplitude
  }
}

function mix(...frequencies: number[]) {
  const samples = new Float32Array(fftSize)
  frequencies.forEach((hz, i) => addHarmonicTone(samples, hz, 0.18 / (1 + i * 0.6)))
  return spectrumDbFromSignal(samples)
}

describe('MusicMelodyTracker (polyphonic song mode DSP)', () => {
  it('lets an unobserved lead expire even when new distant peaks keep alternating', () => {
    const tracker = new MusicMelodyTracker()
    const initial = mix(220)
    const others = [mix(370), mix(554)]
    tracker.analyze(initial, sampleRate, fftSize, 0)
    const lead = tracker.analyze(initial, sampleRate, fftSize, 20)
    expect(lead.frequency).toBeCloseTo(220, 0)
    for (let i = 1; i <= 40; i++) {
      const current = tracker.analyze(others[i % 2], sampleRate, fftSize, 20 + i * 20)
      if (i < 6) {
        expect(current.frequency).toBe(lead.frequency)
        expect(current.lastObservedMs).toBe(20)
        expect(current.confidence).toBeCloseTo(lead.confidence * (1 - i / 6))
      } else {
        expect(current.frequency).toBe(0)
        expect(current.confidence).toBe(0)
      }
    }
  })

  it.each([16, 33])('times jumps in ms with a %i ms interval', interval => {
    const tracker = new MusicMelodyTracker()
    const a = mix(220)
    const b = mix(370)
    tracker.analyze(a, sampleRate, fftSize, 0)
    tracker.analyze(a, sampleRate, fftSize, interval)
    for (let elapsed = 0; elapsed < 90; elapsed += interval) {
      const result = tracker.analyze(b, sampleRate, fftSize, 2 * interval + elapsed)
      expect(Math.abs(result.frequency - (elapsed < 40 ? 220 : 370))).toBeLessThan(3)
    }
  })

  it.each([[220, 370], [261.63, 329.63], [220, 329.63, 415.30]])('tracks separate stable notes starting at %f Hz', (...notes) => {
    const tracker = new MusicMelodyTracker()
    const bins = mix(...notes)
    for (let i = 0; i <= 8; i++) {
      const result = tracker.analyze(bins, sampleRate, fftSize, i * 20)
      if (i < 4) expect(result.secondary).toHaveLength(0)
      else {
        const detected = [result.frequency, ...result.secondary.map(side => midiToHz(side.midi))]
        expect(detected).toHaveLength(notes.length)
        for (const note of notes) expect(detected.some(hz => Math.abs(centsBetween(hz, note)) < 35)).toBe(true)
      }
    }
  })

  it.each([[220, 330], [220, 370], [440, 659.3]])('does not merge two pure tones at %f and %f Hz into a phantom bass', (a, b) => {
    const tracker = new MusicMelodyTracker()
    const signal = new Float32Array(fftSize)
    addHarmonicTone(signal, a, 0.18, 1)
    addHarmonicTone(signal, b, 0.12, 1)
    const bins = spectrumDbFromSignal(signal)
    for (let i = 0; i < 6; i++) tracker.analyze(bins, sampleRate, fftSize, i * 20)
    const result = tracker.analyze(bins, sampleRate, fftSize, 120)
    const detected = [result.frequency, ...result.secondary.map(side => midiToHz(side.midi))]
    expect(detected).toHaveLength(2)
    for (const note of [a, b]) expect(detected.some(hz => Math.abs(centsBetween(hz, note)) < 35)).toBe(true)
  })

  it.each([110, 165, 220, 330, 440, 523.25])('does not duplicate harmonics of a single %f Hz source', hz => {
    const tracker = new MusicMelodyTracker()
    const bins = mix(hz)
    for (let i = 0; i <= 8; i++) {
      expect(tracker.analyze(bins, sampleRate, fftSize, i * 20).secondary).toEqual([])
    }
  })

  it('fades a lost secondary without refreshing it from the continuing melody', () => {
    const tracker = new MusicMelodyTracker()
    const duet = mix(220, 370)
    const solo = mix(220)
    for (let i = 0; i < 6; i++) tracker.analyze(duet, sampleRate, fftSize, i * 20)
    const last = tracker.analyze(duet, sampleRate, fftSize, 120)
    const fading = tracker.analyze(solo, sampleRate, fftSize, 160)
    expect(fading.secondary[0].confidence).toBeCloseTo(last.secondary[0].confidence / 2)
    expect(tracker.analyze(solo, sampleRate, fftSize, 200).secondary).toEqual([])
  })

  it('tracks a lead vocal melody cleanly through bass, accompaniment chord, and drum noise', () => {
    const tracker = new MusicMelodyTracker()
    const melodyMidis = [60, 64, 67, 69] // C4 -> E4 -> G4 -> A4
    let timeMs = 0

    for (const targetMidi of melodyMidis) {
      const targetHz = midiToHz(targetMidi)
      let latest = tracker.analyze(new Float32Array(fftSize / 2).fill(-120), sampleRate, fftSize, timeMs)
      // Feed 5 frames (100 ms) per note in a realistic polyphonic mix.
      for (let f = 0; f < 5; f++) {
        timeMs += 20
        const signal = new Float32Array(fftSize)
        // Prominent lead vocal with rich vocal harmonics
        addHarmonicTone(signal, targetHz, 0.22, 6, 0.78)
        // Loud bass guitar playing E2 (82.4 Hz)
        addHarmonicTone(signal, midiToHz(40), 0.30, 3, 0.55)
        // Soft accompaniment guitar/pad chord (C3 + G3)
        addHarmonicTone(signal, midiToHz(48), 0.08, 4, 0.62)
        addHarmonicTone(signal, midiToHz(55), 0.07, 4, 0.62)
        // Broadband percussion/hi-hat noise
        addDeterministicNoise(signal, 0.06, 100 + timeMs)

        const bins = spectrumDbFromSignal(signal)
        latest = tracker.analyze(bins, sampleRate, fftSize, timeMs)
      }
      expect(latest.frequency).toBeGreaterThan(0)
      expect(Math.abs(centsBetween(latest.frequency, targetHz))).toBeLessThan(25)
      expect(latest.confidence).toBeGreaterThan(0.35)
    }
  })

  it('tracks quiet room-speaker music around -42 dBFS without dropping out', () => {
    const tracker = new MusicMelodyTracker()
    const targetMidi = 65 // F4 (349.2 Hz)
    const targetHz = midiToHz(targetMidi)
    // Amplitude 0.008 => roughly -42 dBFS
    const signal = new Float32Array(fftSize)
    addHarmonicTone(signal, targetHz, 0.008, 6, 0.76)
    addHarmonicTone(signal, midiToHz(41), 0.009, 3, 0.50) // F2 bass
    addDeterministicNoise(signal, 0.0025, 42)
    const bins = spectrumDbFromSignal(signal)

    const first = tracker.analyze(bins, sampleRate, fftSize, 100)
    expect(first.frequency).toBe(0) // 2-frame onset confirmation ignores single-frame blips
    const confirmed = tracker.analyze(bins, sampleRate, fftSize, 120)
    expect(confirmed.frequency).toBeGreaterThan(0)
    expect(Math.abs(centsBetween(confirmed.frequency, targetHz))).toBeLessThan(20)
    expect(confirmed.rms).toBeGreaterThan(0.05)
  })

  it('rejects pure broadband noise and silence without false pitch locks', () => {
    const tracker = new MusicMelodyTracker()
    const silent = new Float32Array(fftSize / 2).fill(-120)
    expect(tracker.analyze(silent, sampleRate, fftSize, 20).frequency).toBe(0)
    expect(tracker.analyze(silent, sampleRate, fftSize, 40).frequency).toBe(0)

    for (let i = 1; i <= 10; i++) {
      const noise = new Float32Array(fftSize)
      addDeterministicNoise(noise, 0.15, 9000 + i * 71)
      const frame = tracker.analyze(spectrumDbFromSignal(noise), sampleRate, fftSize, 100 + i * 20)
      expect(frame.frequency).toBe(0)
    }
  })

  it('does not falsely lock an octave too low on a bright harmonic tone', () => {
    const tracker = new MusicMelodyTracker()
    const targetMidi = 69 // A4 (440 Hz)
    const targetHz = midiToHz(targetMidi)
    const signal = new Float32Array(fftSize)
    addHarmonicTone(signal, targetHz, 0.2, 6, 0.75)
    const bins = spectrumDbFromSignal(signal)

    tracker.analyze(bins, sampleRate, fftSize, 100)
    const frame = tracker.analyze(bins, sampleRate, fftSize, 120)
    expect(frame.frequency).toBeGreaterThan(0)
    // Must lock onto A4 (440 Hz), NOT sub-harmonic A3 (220 Hz)
    expect(Math.abs(centsBetween(frame.frequency, targetHz))).toBeLessThan(15)
  })

  it('tracks a quiet -52 dBFS vocal melody with vibrato through accompaniment', () => {
    const tracker = new MusicMelodyTracker()
    const baseMidi = 67 // G4 (392 Hz)
    const offsets = [0, 0.22, 0.35, 0.22, 0, -0.22, -0.35, -0.22]
    let tracked = 0
    for (let i = 0; i < offsets.length; i++) {
      const targetMidi = baseMidi + offsets[i]
      const signal = new Float32Array(fftSize)
      addHarmonicTone(signal, midiToHz(targetMidi), 0.0025, 6, 0.76) // ~ -52 dBFS
      addHarmonicTone(signal, midiToHz(43), 0.003, 3, 0.50) // G2 bass
      addDeterministicNoise(signal, 0.0007, 700 + i)
      const frame = tracker.analyze(spectrumDbFromSignal(signal), sampleRate, fftSize, 200 + i * 20)
      if (i >= 1) {
        expect(frame.frequency).toBeGreaterThan(0)
        expect(Math.abs(centsBetween(frame.frequency, midiToHz(targetMidi)))).toBeLessThan(30)
        tracked++
      }
    }
    expect(tracked).toBe(offsets.length - 1)
  })

  it('tracks a realistic dense wall-of-sound pop mix where vocals sit only modestly above the backing band', () => {
    const tracker = new MusicMelodyTracker()
    const targetMidi = 64 // E4 (329.6 Hz)
    const targetHz = midiToHz(targetMidi)
    let detected = 0
    for (let i = 0; i < 6; i++) {
      const signal = new Float32Array(fftSize)
      // Modest lead vocal
      addHarmonicTone(signal, targetHz, 0.14, 6, 0.76)
      // Full 4-note guitar/synth backing chord + heavy bass + loud drums/reverb wash
      addHarmonicTone(signal, midiToHz(40), 0.25, 4, 0.6) // E2 bass
      addHarmonicTone(signal, midiToHz(48), 0.11, 5, 0.65) // C3
      addHarmonicTone(signal, midiToHz(52), 0.10, 5, 0.65) // E3
      addHarmonicTone(signal, midiToHz(55), 0.10, 5, 0.65) // G3
      addHarmonicTone(signal, midiToHz(59), 0.08, 5, 0.65) // B3
      addDeterministicNoise(signal, 0.16, 4000 + i * 31)
      const frame = tracker.analyze(spectrumDbFromSignal(signal), sampleRate, fftSize, 300 + i * 20)
      if (i >= 1 && frame.frequency > 0 && Math.abs(centsBetween(frame.frequency, targetHz)) < 30) detected++
    }
    expect(detected).toBeGreaterThanOrEqual(4)
  })

  it('locks onto the true vocal fundamental (E3) even when phone speakers weaken H1 and boost H2/H3, and resists 1-frame overtone spikes', () => {
    const tracker = new MusicMelodyTracker()
    const targetMidi = 52 // E3 (164.8 Hz) — typical male/alto rock-pop lead vocal
    const targetHz = midiToHz(targetMidi)
    // Simulate a small speaker: fundamental H1 is 4x weaker than H2 & H3!
    const makeVocalFrame = (seed: number, spikeHz = 0) => {
      const signal = new Float32Array(fftSize)
      const weights = [0.06, 0.24, 0.22, 0.16, 0.12, 0.08]
      weights.forEach((amp, idx) => {
        const omega = (2 * Math.PI * targetHz * (idx + 1)) / sampleRate
        for (let i = 0; i < signal.length; i++) signal[i] += amp * Math.sin(omega * i + idx * 0.4)
      })
      if (spikeHz > 0) addHarmonicTone(signal, spikeHz, 0.35, 3, 0.7)
      addDeterministicNoise(signal, 0.04, seed)
      return spectrumDbFromSignal(signal)
    }

    tracker.analyze(makeVocalFrame(1), sampleRate, fftSize, 100)
    const steady = tracker.analyze(makeVocalFrame(2), sampleRate, fftSize, 120)
    expect(steady.frequency).toBeGreaterThan(0)
    // Must lock onto E3 (164.8 Hz), NOT jump up an octave to E4 (329.6 Hz)!
    expect(Math.abs(centsBetween(steady.frequency, targetHz))).toBeLessThan(25)

    // A brief 1-frame high instrument/overtone spike (B5 = 987 Hz) must NOT yank the laser upward!
    const spiked = tracker.analyze(makeVocalFrame(3, 987), sampleRate, fftSize, 140)
    expect(Math.abs(centsBetween(spiked.frequency, targetHz))).toBeLessThan(30)
  })

  it('keeps a stable persistent ID on held secondary harmony notes while lead melody stays steady', () => {
    const tracker = new MusicMelodyTracker()
    const harmonyHz = midiToHz(57) // A3 sustained string pad
    const melodyHz = midiToHz(64) // E4 lead vocal
    const samples = new Float32Array(fftSize)
    addHarmonicTone(samples, melodyHz, 0.16, 6, 0.72)
    addHarmonicTone(samples, harmonyHz, 0.14, 5, 0.68)
    const bins = spectrumDbFromSignal(samples)

    let firstSideId: number | undefined
    for (let i = 0; i < 8; i++) {
      const frame = tracker.analyze(bins, sampleRate, fftSize, i * 20)
      if (frame.secondary.length > 0) {
        if (firstSideId === undefined) firstSideId = frame.secondary[0].id
        else expect(frame.secondary[0].id).toBe(firstSideId)
      }
    }
    expect(firstSideId).toBeDefined()
  })
  it('exports distinct measured tracks for all fundamentals in a three-note chord', () => {
    const tracker = new MusicMelodyTracker()
    const notes = [220, 329.63, 415.30]
    const bins = mix(...notes)
    let result = tracker.analyze(bins, sampleRate, fftSize, 0)
    for (let i=1; i<=8; i++) result = tracker.analyze(bins, sampleRate, fftSize, i*20)
    const tracks = result.tracks
    expect(tracks).toHaveLength(3)
    expect(new Set(tracks.map(track => track.id)).size).toBe(3)
    for (const note of notes) expect(tracks.some(track => Math.abs(centsBetween(midiToHz(track.midi), note)) < 35)).toBe(true)
    const next = tracker.analyze(bins, sampleRate, fftSize, 180)
    expect(next.tracks.map(track => track.id).sort()).toEqual(tracks.map(track => track.id).sort())
  })

  it('does not make a measured line from a held lead when its observation is missing', () => {
    const tracker = new MusicMelodyTracker()
    const bins = mix(220)
    tracker.analyze(bins, sampleRate, fftSize, 0)
    const measured = tracker.analyze(bins, sampleRate, fftSize, 20)
    expect(measured.tracks).toHaveLength(1)
    const held = tracker.analyze(mix(554), sampleRate, fftSize, 40)
    expect(held.frequency).toBeCloseTo(measured.frequency)
    expect(held.tracks).toEqual([])
    expect(tracker.analyze(bins, sampleRate, fftSize, 60).tracks).toEqual([])
    const resumed = tracker.analyze(bins, sampleRate, fftSize, 80)
    expect(resumed.tracks).toHaveLength(1)
    expect(resumed.tracks[0].id).not.toBe(measured.tracks[0].id)
  })

  it('can expose an independent lower bass fundamental in the live music mix', () => {
    const tracker = new MusicMelodyTracker()
    const signal = new Float32Array(fftSize)
    addHarmonicTone(signal, 220, 0.18, 5)
    addHarmonicTone(signal, 98, 0.15, 5)
    const bins = spectrumDbFromSignal(signal)
    let latest = tracker.analyze(bins, sampleRate, fftSize, 0)
    for (let i=1; i<=8; i++) latest = tracker.analyze(bins, sampleRate, fftSize, i*20)
    expect(latest.tracks.some(track => Math.abs(centsBetween(midiToHz(track.midi), 220)) < 35)).toBe(true)
    expect(latest.tracks.some(track => Math.abs(centsBetween(midiToHz(track.midi), 98)) < 50)).toBe(true)
  })

  it('keeps independently measured sustained notes as their relative loudness changes', () => {
    const tracker = new MusicMelodyTracker()
    const pair = (a: number,b: number) => {
      const samples=new Float32Array(fftSize)
      addHarmonicTone(samples,220,a,5,.65)
      addHarmonicTone(samples,370,b,5,.65)
      addDeterministicNoise(samples,.002)
      return spectrumDbFromSignal(samples)
    }
    const a=pair(.18,.11), b=pair(.11,.18)
    let latest=tracker.analyze(a,sampleRate,fftSize,0)
    for (let i=1;i<=5;i++) latest=tracker.analyze(a,sampleRate,fftSize,i*20)
    const find=(frame:typeof latest,hz:number)=>frame.tracks.find(track=>Math.abs(centsBetween(midiToHz(track.midi),hz))<35)
    const id220=find(latest,220)?.id, id370=find(latest,370)?.id
    expect(id220).toBeDefined(); expect(id370).toBeDefined()
    for (let i=6;i<=12;i++) {
      latest=tracker.analyze(b,sampleRate,fftSize,i*20)
      expect(find(latest,220)?.id).toBe(id220)
      expect(find(latest,370)?.id).toBe(id370)
    }
  })

})

describe('live analyser at device resolution', () => {
  for (const chord of [[36], [40], [36,48], [48,60], [36,40,43], [48,52,55], [60,64,67]]) {
    it('renders only the played fundamentals for MIDI ' + chord.join(', '), () => {
      const samples = new Float32Array(micFftSize)
      chord.forEach((note,i) => addHarmonicTone(samples, midiToHz(note), .18 / (1 + i * .6)))
      const bins = spectrumDbFromSignal(samples)
      const tracker = new MusicMelodyTracker()
      tracker.analyze(bins, sampleRate, micFftSize, 0)
      const frame = tracker.analyze(bins, sampleRate, micFftSize, 20)
      expect(frame.tracks.map(t => Math.round(t.visualMidi)).sort((a,b) => a-b)).toEqual(chord)
      expect(chord).toContain(Math.round(frame.midi))
    })
  }
})
