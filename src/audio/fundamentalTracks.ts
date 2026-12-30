/** A supported fundamental observation, not a held/guessed pitch. */
export interface FundamentalObservation {
  midi: number
  confidence: number
}
export interface FundamentalTrack extends FundamentalObservation {
  id: number
  visualMidi: number
  time: number
}
export const maxObservedGapMs = 85
const clamp = (x: number) => Math.max(0, Math.min(1, x))

/** Track independent fundamentals by pitch proximity, not lead/secondary rank.
 * No extrapolation: a missing observation ends its trajectory.
 */
export class FundamentalTracks {
  private previous: Array<FundamentalTrack & { observations: number }> = []
  private nextId = 1
  constructor(private readonly minObservations = 1) {}

  reset() { this.previous = [] }

  update(measurements: readonly FundamentalObservation[], time: number): FundamentalTrack[] {
    const current = measurements.filter(note => Number.isFinite(note.midi) && note.confidence >= .22)
      .sort((a,b) => b.confidence - a.confidence)
      .filter((note, i, all) => all.slice(0,i).every(other => Math.abs(note.midi - other.midi) > .45))
    const previous = this.previous.filter(track => time > track.time && time - track.time <= maxObservedGapMs)
    const used = new Set<number>()
    const result = current.map(observation => {
      let best: (FundamentalTrack & { observations: number }) | undefined
      // Pair the closest pitch; a genuine new pitch begins a new line.
      for (const track of previous) {
        if (used.has(track.id) || Math.abs(track.midi - observation.midi) > 1.15) continue
        if (!best || Math.abs(track.midi - observation.midi) < Math.abs(best.midi - observation.midi)) best = track
      }
      const confidence = clamp(observation.confidence)
      if (!best) return { id: this.nextId++, midi: observation.midi, confidence, visualMidi: observation.midi, time, observations: 1 }
      used.add(best.id)
      const dt = time - best.time
      // Higher-confidence observations update faster; smooth only small changes.
      const alpha = 1 - Math.exp(-dt / (14 + 26 * (1 - confidence)))
      const visualMidi = best.visualMidi + (observation.midi - best.visualMidi) * alpha
      return { id: best.id, midi: observation.midi, confidence, visualMidi, time, observations: best.observations + 1 }
    })
    this.previous = result
    return result.filter(track => track.observations >= this.minObservations)
  }
}
