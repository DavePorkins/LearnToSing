import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import { clipHighMidi, clipHopSec, clipLowMidi } from './clipAnalysis'
import type { ClipAnalysisResult, ClipNote } from './clipAnalysis'

// Spotify Basic Pitch ICASSP 2022 ONNX model, Apache-2.0.
// The published graph takes 22.05 kHz mono windows and outputs 88 piano pitches.
const modelRate = 22050
const frameHop = 256
const inputLength = 2 * modelRate - frameHop
const overlapFrames = 30
const trim = overlapFrames / 2
const windowHop = inputLength - overlapFrames * frameHop
const windowFrames = 2 * Math.floor(modelRate / frameHop) - overlapFrames
const midiOffset = 21
const pitchCount = 88
const noteOutput = 'StatefulPartitionedCall:1'
const onsetOutput = 'StatefulPartitionedCall:2'

interface Candidate extends ClipNote {
  attack: number
}

function resample(samples: Float32Array, sampleRate: number) {
  if (sampleRate === modelRate) return samples
  const ratio = sampleRate / modelRate
  const output = new Float32Array(Math.round(samples.length / ratio))
  // Windowed-sinc low-pass before downsampling. Precompute fractional phases
  // so preserving the piano partials does not require trig at every sample.
  const phases = 128
  const radius = 16
  const taps = 2 * radius
  const cutoff = 0.94 * Math.min(1, 1 / ratio)
  const kernel = new Float32Array((phases + 1) * taps)
  for (let phase = 0; phase <= phases; phase++) {
    let sum = 0
    for (let tap = 0; tap < taps; tap++) {
      const x = tap - radius + 1 - phase / phases
      const angle = Math.PI * x * cutoff
      const weight = cutoff * (angle ? Math.sin(angle) / angle : 1) * (0.5 + 0.5 * Math.cos(Math.PI * x / radius))
      kernel[phase * taps + tap] = weight
      sum += weight
    }
    for (let tap = 0; tap < taps; tap++) kernel[phase * taps + tap] /= sum
  }
  for (let i = 0; i < output.length; i++) {
    const position = i * ratio
    const center = Math.floor(position)
    const phase = Math.round((position - center) * phases) * taps
    const start = center - radius + 1
    let value = 0
    for (let tap = Math.max(0, -start); tap < Math.min(taps, samples.length - start); tap++) {
      value += samples[start + tap] * kernel[phase + tap]
    }
    output[i] = value
  }
  return output
}

function frameTime(frame: number) {
  // Align each window to its exact position in the source PCM. Keeping the
  // central 142 frames would otherwise add a fraction of a hop per window.
  const window = Math.floor(frame / windowFrames)
  return (window * windowHop + (frame % windowFrames) * frameHop) / modelRate
}

function decodeNotes(frames: Float32Array, onsets: Float32Array, duration: number) {
  const notes: Candidate[] = []
  const frameCount = frames.length / pitchCount
  // Strictly clamp to the 88-key Basic Pitch range (A0=21..C8=108) so spectrogram headroom up to C10 never overflows!
  const minModelMidi = Math.max(clipLowMidi, midiOffset)
  const maxModelMidi = Math.min(clipHighMidi, midiOffset + pitchCount - 1)
  for (let midi = minModelMidi; midi <= maxModelMidi; midi++) {
    const pitch = midi - midiOffset
    let start = -1
    let last = -1
    let strength = 0
    let peak = 0
    let attack = 0
    for (let frame = 0; frame <= frameCount; frame++) {
      const index = frame * pitchCount + pitch
      const level = frames[index] ?? 0
      const onset = onsets[index] ?? 0
      const attackPeak = onset >= 0.5 && onset >= (onsets[index - pitchCount] ?? 0)
        && onset > (onsets[index + pitchCount] ?? 0)
      let split = false
      if (attackPeak && start >= 0 && frame - start >= 12) {
        let earlier = 1, later = level, previousOnset = 0
        for (let hop = 1; hop <= 6; hop++) {
          earlier = Math.min(earlier, frames[index - hop * pitchCount])
          later = Math.max(later, frames[index + hop * pitchCount] ?? 0)
          if (hop >= 4) previousOnset = Math.max(previousOnset, onsets[index - hop * pitchCount])
        }
        split = onset - previousOnset > 0.14 && (later - earlier > 0.14 || onset >= 0.75)
      }
      if (start >= 0 && (split || frame - Math.max(start, last) > 8 || frame === frameCount)) {
        const end = split && frame - last <= 3 ? frame : last + 1
        const length = end - start
        const confidence = strength / length
        if (length >= 7 && confidence >= 0.30 && (attack >= 0.5 ? peak >= 0.38 : length >= 11 && peak >= 0.53)) {
          const velocity = Math.min(1, Math.max(0.28, 0.34 + peak * 0.46 + attack * 0.22))
          notes.push({
            id: 0, midi, startSec: frameTime(start), endSec: Math.min(duration, frameTime(end)),
            confidence, velocity, attack, track: 'side',
          })
        }
        start = -1
        last = -1
        strength = 0
        peak = 0
        attack = 0
      }
      if (frame === frameCount) break
      if (start < 0 && (attackPeak || level >= 0.40)) start = frame
      if (start >= 0) {
        if (frame - start <= 7) attack = Math.max(attack, onset)
        peak = Math.max(peak, level)
        if (level >= 0.27) {
          last = frame
          strength += level
        }
      }
    }
  }
  return notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi)
}

// An overtone can produce a weak model event when its stronger fundamental
// attacks. Preserve independent attacks and chords with strong octave notes.
function dropHarmonicGhosts(notes: Candidate[]): ClipNote[] {
  const recent: Candidate[] = []
  const kept: ClipNote[] = []
  const harmonicIntervals = [12, 19, 24, 28, 31]
  let through = 0
  for (const note of notes) {
    while (through < notes.length && notes[through].startSec <= note.startSec + 0.045) recent.push(notes[through++])
    for (let i = recent.length - 1; i >= 0; i--) {
      if (recent[i].endSec < note.startSec - 0.025) recent.splice(i, 1)
    }
    const ghost = recent.some(lower => harmonicIntervals.includes(note.midi - lower.midi)
      && (Math.abs(note.startSec - lower.startSec) <= 0.045 || note.attack < 0.48)
      && note.confidence < 0.52 && note.confidence < lower.confidence * 0.80
      && note.attack < Math.max(0.65, lower.attack * 0.85))
    if (!ghost) {
      const { attack: _, ...block } = note
      kept.push(block)
    }
  }
  return kept
}

// The model is instrument-agnostic. Use the fast contour to style one lead
// among near-simultaneous attacks while retaining every detected note block.
function markLead(notes: ClipNote[], contour: ClipAnalysisResult['frames']) {
  let melody: ClipNote | undefined
  for (let i = 0; i < notes.length;) {
    const first = notes[i]
    let lead = first
    let keepsMelody = false
    let score = -Infinity
    do {
      const note = notes[i]
      note.id = i++
      let votes = 0, melodyVotes = 0
      const from = Math.round(note.startSec / clipHopSec)
      const to = Math.min(contour.length, from + 10, Math.ceil(note.endSec / clipHopSec))
      for (let j = from; j < to; j++) {
        const pitch = Math.round(contour[j].midi)
        if (pitch === note.midi) votes++
        if (pitch === melody?.midi && j * clipHopSec < melody.endSec) melodyVotes++
      }
      const salience = votes * 0.12 + note.confidence + note.midi * 0.005
      if (salience > score) {
        lead = note
        score = salience
        keepsMelody = !!melody && melody.midi - note.midi >= 7 && melodyVotes > votes
      }
    } while (i < notes.length && notes[i].startSec - first.startSec <= 0.045)
    if (!keepsMelody) {
      lead.track = 'lead'
      melody = lead
    }
  }
  return notes
}

export async function transcribePolyphony(samples: Float32Array, sampleRate: number,
  contour: ClipAnalysisResult['frames'], model: Uint8Array, wasm: string | Uint8Array): Promise<ClipNote[]> {
  if (!samples.length || !Number.isFinite(sampleRate) || sampleRate <= 0) return []
  env.wasm.numThreads = 1
  // The same CPU backend can use bundled bytes in Node or a static URL in a worker.
  if (typeof wasm === 'string') env.wasm.wasmPaths = { wasm }
  else env.wasm.wasmBinary = wasm
  const session = await InferenceSession.create(model, { executionProviders: ['wasm'] })
  try {
    const pcm = resample(samples, sampleRate)
    const duration = samples.length / sampleRate
    const frames = new Float32Array(Math.ceil(pcm.length / windowHop) * windowFrames * pitchCount)
    const onsets = new Float32Array(frames.length)
    const window = new Float32Array(inputLength)
    let written = 0
    for (let offset = 0; offset < pcm.length; offset += windowHop) {
      const start = offset - trim * frameHop
      window.fill(0)
      window.set(pcm.subarray(Math.max(0, start), start + inputLength), Math.max(0, -start))
      const input = new Tensor('float32', window, [1, inputLength, 1])
      const output = await session.run({ [session.inputNames[0]]: input }, [noteOutput, onsetOutput])
      try {
        const note = output[noteOutput]
        const onset = output[onsetOutput]
        if (!(note.data instanceof Float32Array) || !(onset.data instanceof Float32Array)
          || note.dims[1] !== windowFrames + overlapFrames
          || note.dims[2] !== pitchCount || onset.dims[1] !== note.dims[1] || onset.dims[2] !== pitchCount) {
          throw new Error('Unexpected Basic Pitch output')
        }
        const count = Math.min(windowFrames, Math.ceil((pcm.length - offset) / frameHop)) * pitchCount
        const begin = trim * pitchCount
        frames.set(note.data.subarray(begin, begin + count), written)
        onsets.set(onset.data.subarray(begin, begin + count), written)
        written += count
      } finally {
        input.dispose()
        for (const tensor of Object.values(output)) tensor.dispose()
      }
    }
    const notes = decodeNotes(frames.subarray(0, written), onsets.subarray(0, written), duration)
    return markLead(dropHarmonicGhosts(notes), contour)
  } finally {
    await session.release()
  }
}
