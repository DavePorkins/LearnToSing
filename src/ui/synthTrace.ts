export interface SynthSample { id: number; time: number; midi: number; level: number }
export class SynthTrace {
  private entries: SynthSample[] = []
  private last = -Infinity
  sample(now: number, voices: ReadonlyMap<number, {midi: number; level: number; traceId: number; synth?: unknown}>) {
    if (now - this.last < 20) return
    this.last = now
    for (const voice of voices.values()) {
      if (voice.synth) this.entries.push({ id: voice.traceId, time: now, midi: voice.midi, level: voice.level })
    }
    // Keep at most the visible time window, plus one sample for the left edge.
    const cutoff = now - 12_100
    let count = 0
    while (count < this.entries.length && this.entries[count].time < cutoff) count++
    if (count) this.entries.splice(0, count)
  }
  since(time: number) { return this.entries.filter(point => point.time >= time) }
}
