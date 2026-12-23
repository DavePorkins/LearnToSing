import { nearestMidiAndCents } from '../audio/pitchMath'
import { uncertaintySec, type PitchFrame } from '../audio/pitchProtocol'

export interface NoteProgress {
  holdMs: number
  bestStreakMs: number
  avgAbsCents: number
  count: number
}

export type LandmarkKind = 'rangeLow' | 'rangeHigh' | 'headVoice'
export type Landmarks = Partial<Record<LandmarkKind, { midi: number; at: number }>>

export interface DailyProgress {
  day: string
  voicedMs: number
  minMidi?: number
  maxMidi?: number
  notes: Record<number, NoteProgress>
  landmarks: Landmarks
}

export function localDay(at = Date.now()) {
  const date = new Date(at)
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function emptyDay(day: string): DailyProgress {
  return { day, voicedMs: 0, notes: {}, landmarks: {} }
}

function noteAt(day: DailyProgress, midi: number): NoteProgress {
  return day.notes[midi] ??= { holdMs: 0, bestStreakMs: 0, avgAbsCents: 0, count: 0 }
}

function extendRange(day: DailyProgress, midi: number) {
  day.minMidi = Math.min(day.minMidi ?? midi, midi)
  day.maxMidi = Math.max(day.maxMidi ?? midi, midi)
}

function addHold(note: NoteProgress, ms: number, absCents: number) {
  if (ms <= 0) return
  note.avgAbsCents = (note.avgAbsCents * note.holdMs + absCents * ms) / (note.holdMs + ms)
  note.holdMs += ms
}

/** Merge independent increments in the same read/write transaction, including across tabs. */
export function mergeDailyProgress(saved: DailyProgress | undefined, delta: DailyProgress): DailyProgress {
  if (!saved) return delta
  saved.voicedMs += delta.voicedMs
  if (delta.minMidi !== undefined) extendRange(saved, delta.minMidi)
  if (delta.maxMidi !== undefined) extendRange(saved, delta.maxMidi)
  for (const [midi, entry] of Object.entries(delta.notes)) {
    const note = noteAt(saved, Number(midi))
    addHold(note, entry.holdMs, entry.avgAbsCents)
    note.bestStreakMs = Math.max(note.bestStreakMs, entry.bestStreakMs)
    note.count += entry.count
  }
  for (const kind of Object.keys(delta.landmarks) as LandmarkKind[]) {
    const landmark = delta.landmarks[kind]
    if (landmark && landmark.at >= (saved.landmarks[kind]?.at ?? 0)) saved.landmarks[kind] = landmark
  }
  return saved
}

interface VoicedFrame {
  day: string
  at: number
  timestamp: number
  midi: number
  cents: number
  streakMs: number
}

export class ProgressTracker {
  private pending = new Map<string, DailyProgress>()
  private previous?: VoicedFrame
  private paused = false
  private uncertainSince?: number
  private dateKey = ''
  private midnight = 0
  private nextMidnight = 0

  add(frame: Pick<PitchFrame, 'timestamp' | 'frequency'> & Partial<Pick<PitchFrame, 'isLikelyReference' | 'voiceEvidence'>>,
    at = Date.now(), options?: { excludedMidi?: number }) {
    if (this.uncertainSince !== undefined && frame.timestamp - this.uncertainSince > uncertaintySec + 1e-6) this.breakStreak()
    if (frame.voiceEvidence === 'verifying' || frame.voiceEvidence === 'uncertain') {
      if (frame.voiceEvidence === 'uncertain') this.uncertainSince ??= frame.timestamp
      else this.uncertainSince = undefined
      if (this.previous) {
        const gap = frame.timestamp - this.previous.timestamp
        if (gap <= 0 || gap > 0.160001) this.breakStreak()
        else {
          this.previous.timestamp = frame.timestamp
          this.paused = true
        }
      }
      return
    }
    this.uncertainSince = undefined
    if (frame.isLikelyReference || (frame.voiceEvidence && frame.voiceEvidence !== 'verified')) {
      this.breakStreak()
      return
    }
    const day = this.dayAt(at)
    const previous = this.previous
    const elapsed = previous ? (frame.timestamp - previous.timestamp) * 1000 : 0
    const consecutive = Boolean(previous && elapsed > 0 && elapsed <= 160.001 && at >= previous.at)
    let streakMs = 0
    let reading = frame.frequency > 0 && Number.isFinite(frame.frequency) ? nearestMidiAndCents(frame.frequency) : undefined
    const excludedMidi = options?.excludedMidi
    if (reading && excludedMidi !== undefined &&
      Math.abs(reading.midi - excludedMidi + reading.cents / 100) <= 0.400001) reading = undefined
    const paused = this.paused
    this.paused = false
    if (previous && consecutive && paused) {
      if (reading?.midi === previous.midi && previous.day === day) streakMs = previous.streakMs
    } else if (previous && consecutive) {
      const newDayMs = day === previous.day ? 0 : Math.min(elapsed, at - this.midnight)
      const oldDayMs = elapsed - newDayMs
      this.credit(previous, previous.day, oldDayMs, previous.streakMs + oldDayMs)
      if (newDayMs > 0) {
        noteAt(this.get(day), previous.midi).count++
        this.credit(previous, day, newDayMs, newDayMs)
      }
      if (reading?.midi === previous.midi) streakMs = day === previous.day ? previous.streakMs + elapsed : newDayMs
    }
    if (!reading) {
      this.previous = undefined
      return
    }
    const current = this.get(day)
    if (streakMs + 1e-6 >= 250) extendRange(current, reading.midi)
    if (!streakMs) noteAt(current, reading.midi).count++
    this.previous = { ...reading, day, at, timestamp: frame.timestamp, streakMs }
  }

  breakStreak() {
    this.previous = undefined
    this.paused = false
    this.uncertainSince = undefined
  }

  mark(kind: LandmarkKind, midi: number, at = Date.now()) {
    this.get(this.dayAt(at)).landmarks[kind] = { midi, at }
  }

  drain() {
    const days = [...this.pending.values()]
    this.pending.clear()
    return days
  }

  restore(days: DailyProgress[]) {
    for (const delta of days) this.pending.set(delta.day, mergeDailyProgress(this.pending.get(delta.day), delta))
  }

  private dayAt(at: number) {
    if (at < this.midnight || at >= this.nextMidnight || !this.dateKey) {
      this.dateKey = localDay(at)
      const start = new Date(at)
      start.setHours(0, 0, 0, 0)
      this.midnight = start.getTime()
      start.setDate(start.getDate() + 1)
      this.nextMidnight = start.getTime()
    }
    return this.dateKey
  }

  private get(day: string) {
    let value = this.pending.get(day)
    if (!value) {
      value = emptyDay(day)
      this.pending.set(day, value)
    }
    return value
  }

  private credit(frame: VoicedFrame, day: string, ms: number, streakMs: number) {
    if (ms <= 0) return
    const value = this.get(day)
    value.voicedMs += ms
    const note = noteAt(value, frame.midi)
    addHold(note, ms, Math.abs(frame.cents))
    note.bestStreakMs = Math.max(note.bestStreakMs, streakMs)
  }
}
