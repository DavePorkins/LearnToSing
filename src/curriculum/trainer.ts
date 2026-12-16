import { centsBetween, midiToHz, octaveEquivalentCents, PITCH_TOLERANCE_CENTS, scaleNotesInRange } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'

export const trainerModes = ['wandern', 'spruenge', 'tonleiter', 'custom'] as const
export const holdTimes = [1500, 2000, 2500, 4000] as const
export const trainerMinMidi = 36
export const trainerMaxMidi = 86

export interface TrainerConfig {
  mode: (typeof trainerModes)[number]
  minMidi: number
  maxMidi: number
  rootMidi: number
  scale: Exclude<ScaleKind, 'off'>
  holdMs: number
  octaveAware: boolean
  smooth: boolean
  sustain: boolean
  customNotes: readonly number[]
}

export const defaultTrainerConfig: TrainerConfig = {
  mode: 'wandern', minMidi: 40, maxMidi: 76, rootMidi: 60,
  scale: 'major', holdMs: 2000, octaveAware: true, smooth: false, sustain: true, customNotes: [],
}

export function trainerNotes(config: TrainerConfig) {
  if (config.mode === 'custom') {
    return [...new Set(config.customNotes.filter(midi => Number.isInteger(midi) && midi >= 0 && midi <= 127))]
  }
  const scale = config.mode === 'tonleiter' ? config.scale : 'off'
  return scaleNotesInRange(config.minMidi, config.maxMidi, config.rootMidi, scale)
}

export class WaitForMeTrainer {
  private readonly notes: number[]
  private index: number
  private direction = 1
  private successes = 0
  private previousAt?: number
  private previousOctave?: number
  heldMs = 0

  constructor(readonly config: TrainerConfig, private readonly random = Math.random) {
    this.notes = trainerNotes(config)
    if (config.mode === 'tonleiter') {
      // Start on the chosen root, transposed into the comfortable range if needed.
      const roots = this.notes.filter(note => (note - config.rootMidi) % 12 === 0)
      const nearest = roots.reduce<number | undefined>((best, note) =>
        best === undefined || Math.abs(note - config.rootMidi) < Math.abs(best - config.rootMidi) ? note : best, undefined)
      this.index = nearest === undefined ? 0 : this.notes.indexOf(nearest)
    } else if (config.mode === 'custom') {
      this.index = 0
    } else {
      this.index = Math.floor((this.notes.length - 1) / 2)
    }
  }

  get target(): number | undefined { return this.notes[this.index] }

  resetHold() {
    this.previousAt = undefined
    this.previousOctave = undefined
    this.heldMs = 0
  }

  /** Count only consecutive frames that match the target in a single sung octave. */
  observe({ frequency, timestamp, isLikelyReference }: Pick<PitchFrame, 'frequency' | 'timestamp'>
    & Partial<Pick<PitchFrame, 'isLikelyReference'>>) {
    const target = this.target
    if (target === undefined || isLikelyReference || !(frequency > 0) || !Number.isFinite(frequency)) {
      this.resetHold()
      return false
    }
    const hz = midiToHz(target)
    const match = this.config.octaveAware ? octaveEquivalentCents(frequency, hz)
      : { cents: centsBetween(frequency, hz), octaveOffset: 0 }
    if (Math.abs(match.cents) > PITCH_TOLERANCE_CENTS) {
      this.resetHold()
      return false
    }
    const elapsed = this.previousAt === undefined ? 0 : (timestamp - this.previousAt) * 1000
    this.heldMs = match.octaveOffset === this.previousOctave && elapsed > 0 && elapsed <= 160.001
      ? this.heldMs + elapsed : 0
    this.previousAt = timestamp
    this.previousOctave = match.octaveOffset
    if (this.heldMs + 0.001 < this.config.holdMs) return false
    this.successes++
    this.skip()
    return true
  }

  skip() {
    this.resetHold()
    if (this.notes.length < 2) return
    if (this.config.mode === 'custom') {
      this.index = (this.index + 1) % this.notes.length
      return
    }
    if (this.config.mode === 'spruenge') {
      const reach = 3 + Math.min(9, Math.floor(this.successes / 2))
      const first = Math.max(0, this.index - reach)
      const last = Math.min(this.notes.length - 1, this.index + reach)
      const choice = first + Math.min(last - first - 1, Math.floor(this.random() * (last - first)))
      this.index = choice >= this.index ? choice + 1 : choice
      return
    }
    if (this.index === 0) this.direction = 1
    if (this.index === this.notes.length - 1) this.direction = -1
    this.index += this.direction
  }
}
