import type { DailyProgress } from './progress'

interface NumericNote {
  midi: number
  pitchClass: number
  octave: number
}

interface StableNote {
  midi: number
  holdMs: number
  avgAbsCents: number
}

export interface AgentHandoff {
  schemaVersion: 1
  daysPracticed: number
  totalSingingMinutes: number
  range: [] | [NumericNote, NumericNote]
  topStableNotes: StableNote[]
}

function isMidi(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value >= 0 && value <= 127
}

function numericNote(midi: number): NumericNote {
  return { midi, pitchClass: midi % 12, octave: Math.floor(midi / 12) - 1 }
}

export function buildAgentHandoff(progress: readonly DailyProgress[]): AgentHandoff {
  const practiced = new Set<string>()
  const notes = new Map<number, StableNote & { bestStreakMs: number }>()
  let voicedMs = 0
  let minMidi = 128
  let maxMidi = -1
  for (const day of progress) {
    if (Number.isFinite(day.voicedMs) && day.voicedMs > 0) {
      practiced.add(day.day)
      voicedMs += day.voicedMs
    }
    for (const midi of [day.minMidi, day.maxMidi]) {
      if (!isMidi(midi)) continue
      minMidi = Math.min(minMidi, midi)
      maxMidi = Math.max(maxMidi, midi)
    }
    for (const [key, entry] of Object.entries(day.notes ?? {})) {
      const midi = Number(key)
      if (!isMidi(midi) || String(midi) !== key || !entry || !Number.isFinite(entry.holdMs) || entry.holdMs <= 0
        || !Number.isFinite(entry.avgAbsCents) || entry.avgAbsCents < 0 || entry.avgAbsCents > 50) continue
      const bestStreakMs = Number.isFinite(entry.bestStreakMs) ? Math.min(entry.holdMs, Math.max(0, entry.bestStreakMs)) : 0
      const previous = notes.get(midi)
      const holdMs = (previous?.holdMs ?? 0) + entry.holdMs
      if (!Number.isFinite(holdMs)) continue
      const avgAbsCents = previous
        ? previous.avgAbsCents + (entry.avgAbsCents - previous.avgAbsCents) * (entry.holdMs / holdMs) : entry.avgAbsCents
      notes.set(midi, { midi, holdMs, avgAbsCents, bestStreakMs: Math.max(bestStreakMs, previous?.bestStreakMs ?? 0) })
    }
  }
  const score = (note: StableNote & { bestStreakMs: number }) => note.bestStreakMs / (1 + note.avgAbsCents / 25)
  return {
    schemaVersion: 1,
    daysPracticed: practiced.size,
    totalSingingMinutes: Number((Math.min(voicedMs, Number.MAX_VALUE) / 60_000).toFixed(2)),
    range: maxMidi >= minMidi ? [numericNote(minMidi), numericNote(maxMidi)] : [],
    topStableNotes: [...notes.values()].sort((a, b) => score(b) - score(a) || a.midi - b.midi).slice(0, 6)
      .map(({ midi, holdMs, avgAbsCents }) => ({ midi, holdMs: Math.round(holdMs), avgAbsCents: Number(avgAbsCents.toFixed(2)) })),
  }
}
