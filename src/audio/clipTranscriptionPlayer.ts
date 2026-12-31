import { isClipNoteSounding } from './clipAnalysis'
import type { ClipNote } from './clipAnalysis'
import type { ReferenceSynth } from './synth'

export type ClipAudioSource = 'original' | 'piano' | 'mix'

/**
 * UI-free polyphonic transcription playback engine.
 * Synchronizes detected `ClipNote[]` events 1:1 with `ClipPlayer`'s exact playhead
 * (supporting 0.5×/0.75×/1× speed, reverse, A/B loops, and instant live Original ↔ Piano ↔ Mix switching).
 */
export class ClipTranscriptionPlayer {
  private readonly active = new Map<number, { midi: number; id: string; velocity: number }>()
  private lastSynth?: ReferenceSynth
  private lastGain = 0

  get activeCount() {
    return this.active.size
  }

  sync(
    position: number,
    playing: boolean,
    reverse: boolean,
    notes: readonly ClipNote[],
    synth: ReferenceSynth | undefined,
    gainScale: number,
  ) {
    if (!playing || !synth || gainScale <= 0) {
      this.stop(synth)
      return
    }
    if (this.lastSynth && this.lastSynth !== synth) this.stop(this.lastSynth)
    this.lastSynth = synth

    const sounding = new Map<number, ClipNote>()
    for (const note of notes) {
      if (!reverse && note.startSec > position) break
      if (isClipNoteSounding(note, position, reverse)) sounding.set(note.id, note)
    }

    let changed = gainScale !== this.lastGain
    this.lastGain = gainScale
    for (const [noteId, entry] of Array.from(this.active.entries())) {
      if (!sounding.has(noteId)) {
        synth.noteOff(entry.midi, entry.id)
        this.active.delete(noteId)
        changed = true
      }
    }

    const density = Math.sqrt(Math.max(1, sounding.size))
    for (const [noteId, note] of sounding.entries()) {
      if (this.active.has(noteId)) continue
      const voiceId = `clip-trans-${noteId}`
      const velocity = note.velocity ?? Math.min(1, Math.max(0.32, 0.42 + note.confidence * 0.5))
      const level = Math.min(1, (gainScale * velocity) / density)
      synth.noteOn(note.midi, voiceId, true, level, undefined, 'warmPiano')
      this.active.set(noteId, { midi: note.midi, id: voiceId, velocity })
      changed = true
    }

    if (changed && this.active.size > 0) {
      const nextDensity = Math.sqrt(this.active.size)
      for (const entry of this.active.values()) {
        synth.updateVoiceLevel(entry.id, Math.min(1, (gainScale * entry.velocity) / nextDensity))
      }
    }
  }

  stop(synth = this.lastSynth) {
    if (!this.active.size) return
    for (const entry of this.active.values()) {
      synth?.noteOff(entry.midi, entry.id, 0.03)
    }
    this.active.clear()
  }
}
