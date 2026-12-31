import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { analyzeClipPcm, estimateClipKeys, isClipNoteSounding } from '../src/audio/clipAnalysis'
import { midiToHz } from '../src/audio/pitchMath'
import { transcribePolyphony } from '../src/audio/polyphony'

describe('Basic Pitch ONNX', () => {
  it('keeps a C major chord across a model window boundary and stops before the next notes', async () => {
    const sampleRate = 44100
    const tones = [
      [60, 1.3, 0.62], [64, 1.3, 0.62], [67, 1.3, 0.62],
      [76, 2.12, 0.23], [75, 2.41, 0.23],
    ]
    const samples = Float32Array.from({ length: 3 * sampleRate }, (_, i) => {
      let value = 0
      for (const [midi, start, duration] of tones) {
        const time = i / sampleRate - start
        if (time < 0 || time >= duration) continue
        const phase = 2 * Math.PI * midiToHz(midi) * time
        const envelope = Math.min(1, time * 150, (duration - time) * 100) * Math.exp(-3 * time)
        value += envelope * (0.32 * Math.sin(phase) + 0.12 * Math.sin(phase * 2) + 0.05 * Math.sin(phase * 3))
      }
      return value
    })
    const fast = analyzeClipPcm(samples, sampleRate)
    const notes = await transcribePolyphony(samples, sampleRate, fast.frames,
      readFileSync('public/models/basic-pitch.onnx'),
      readFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'))
    const chord = notes.filter(note => isClipNoteSounding(note, 1.68, false))
    expect(chord.map(note => note.midi).sort((a, b) => a - b)).toEqual([60, 64, 67])
    expect(chord.filter(note => note.track === 'lead')).toHaveLength(1)
    expect(notes.filter(note => note.startSec >= 2).map(note => note.midi)).toEqual([76, 75])
    expect(notes.filter(note => note.startSec < 2)).toHaveLength(3)
    expect(notes.every(note => note.midi >= 24 && note.midi <= 108)).toBe(true)
    expect(notes.every(note => (note.velocity ?? 0) >= 0.25 && (note.velocity ?? 0) <= 1)).toBe(true)
    expect(notes.every(note => note.startSec >= 0 && note.endSec <= fast.durationSec)).toBe(true)
    expect(estimateClipKeys(chord)[0]).toMatchObject({ rootMidi: 60, kind: 'major' })
  }, 20000)
})
