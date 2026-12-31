import { describe, expect, it, vi } from 'vitest'
import type { ClipNote } from '../src/audio/clipAnalysis'
import { ClipTranscriptionPlayer } from '../src/audio/clipTranscriptionPlayer'
import type { ReferenceSynth } from '../src/audio/synth'

function mockSynth() {
  return {
    noteOn: vi.fn(),
    noteOff: vi.fn(),
    updateVoiceLevel: vi.fn(),
  } as unknown as ReferenceSynth & {
    noteOn: ReturnType<typeof vi.fn>
    noteOff: ReturnType<typeof vi.fn>
    updateVoiceLevel: ReturnType<typeof vi.fn>
  }
}

describe('ClipTranscriptionPlayer A/B polyphonic sync', () => {
  const notes: ClipNote[] = [
    { id: 1, startSec: 0.5, endSec: 1.5, midi: 60, confidence: 0.9, velocity: 0.8, track: 'lead' },
    { id: 2, startSec: 0.5, endSec: 1.5, midi: 64, confidence: 0.85, velocity: 0.7, track: 'side' },
    { id: 3, startSec: 0.5, endSec: 1.5, midi: 67, confidence: 0.8, velocity: 0.65, track: 'side' },
    { id: 4, startSec: 1.5, endSec: 2.2, midi: 72, confidence: 0.92, velocity: 0.9, track: 'lead' },
  ]

  it('plays polyphonic chords in lockstep, rebalances levels, transitions notes cleanly, and silences immediately on switch to Original', () => {
    const player = new ClipTranscriptionPlayer()
    const synth = mockSynth()

    // Before first chord
    player.sync(0.2, true, false, notes, synth, 1)
    expect(synth.noteOn).not.toHaveBeenCalled()
    expect(player.activeCount).toBe(0)

    // Inside C major triad
    player.sync(0.8, true, false, notes, synth, 1)
    expect(synth.noteOn).toHaveBeenCalledTimes(3)
    expect(synth.noteOn.mock.calls.map(c => c[0])).toEqual([60, 64, 67])
    expect(player.activeCount).toBe(3)

    // Staying inside the same chord does NOT retrigger notes
    player.sync(1.1, true, false, notes, synth, 1)
    expect(synth.noteOn).toHaveBeenCalledTimes(3)
    expect(synth.noteOff).not.toHaveBeenCalled()

    // Crossing boundary releases the 3 triad notes and triggers C5
    player.sync(1.6, true, false, notes, synth, 1)
    expect(synth.noteOff).toHaveBeenCalledTimes(3)
    expect(synth.noteOn).toHaveBeenCalledTimes(4)
    expect(synth.noteOn).toHaveBeenLastCalledWith(72, 'clip-trans-4', true, expect.closeTo(0.9, 2), undefined, 'warmPiano')
    expect(player.activeCount).toBe(1)

    // Live switch to Original (gainScale = 0) silences immediately
    player.sync(1.7, true, false, notes, synth, 0)
    expect(synth.noteOff).toHaveBeenCalledTimes(4)
    expect(player.activeCount).toBe(0)
  })

  it('supports reverse playback accurately at shared boundaries', () => {
    const player = new ClipTranscriptionPlayer()
    const synth = mockSynth()

    player.sync(1.5, true, true, notes, synth, 0.85)
    expect(synth.noteOn).toHaveBeenCalledTimes(3)
    expect(synth.noteOn.mock.calls.map(c => c[0])).toEqual([60, 64, 67])

    player.stop(synth)
    expect(synth.noteOff).toHaveBeenCalledTimes(3)
    expect(player.activeCount).toBe(0)
  })
})
