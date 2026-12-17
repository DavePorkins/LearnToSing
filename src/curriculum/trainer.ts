import { centsBetween, midiToHz, octaveEquivalentCents, scaleNotesInRange } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import { speakerReferenceGuardSec } from '../audio/pitchProtocol'
import type { PitchFrame } from '../audio/pitchProtocol'
import type { ReferenceFilter } from '../audio/micOptions'
import type { ReferenceSynth } from '../audio/synth'

export const trainerModes = ['wandern', 'spruenge', 'tonleiter', 'custom'] as const
export const holdTimes = [1500, 2000, 2500, 4000] as const
export const trainerMinMidi = 36
export const trainerMaxMidi = 86
export const trainerCueDurationSec = 1.2
export const TRAINER_TOLERANCE_CENTS = 42
const vibratoWindowSec = 0.22
const vibratoToleranceCents = 85

export type TrainerPlayback = 'silent' | 'hold' | 'cue' | 'manual'
type TrainerSynth = Pick<ReferenceSynth, 'playCue' | 'startDrone' | 'stopDrone' | 'glideTo'>

export function trainerPlaybackMode(referenceFilter: ReferenceFilter, sustain: boolean): TrainerPlayback {
  if (referenceFilter === 'off' || referenceFilter === 'speaker') return sustain ? 'hold' : 'silent'
  return sustain ? 'manual' : 'cue'
}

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
  if (config.mode === 'tonleiter') {
    const minMidi = Math.max(0, Math.min(config.minMidi, config.rootMidi))
    // Keep higher roots playable too, while capping the added octave at the trainer limit.
    const maxMidi = Math.min(127, Math.max(config.maxMidi, config.rootMidi, Math.min(trainerMaxMidi, config.rootMidi + 12)))
    return scaleNotesInRange(minMidi, maxMidi, config.rootMidi, config.scale)
  }
  return scaleNotesInRange(config.minMidi, config.maxMidi, config.rootMidi, 'off')
}

export class WaitForMeTrainer {
  private readonly notes: number[]
  private index: number
  private direction = 1
  private readonly leapHistory: number[] = []
  private leapCursor = 0
  private successes = 0
  private playback: TrainerPlayback = 'silent'
  private scoreAfter = 0
  private previousAt?: number
  private previousOctave?: number
  private previousMatched = false
  private readonly recentPitch: { timestamp: number; cents: number }[] = []
  heldMs = 0

  constructor(readonly config: TrainerConfig, private readonly random = Math.random) {
    this.notes = trainerNotes(config)
    if (config.mode === 'tonleiter') {
      this.index = Math.max(0, this.notes.indexOf(config.rootMidi))
    } else if (config.mode === 'custom') {
      this.index = 0
    } else {
      this.index = Math.floor((this.notes.length - 1) / 2)
    }
    if (config.mode === 'spruenge') this.leapHistory.push(this.index)
  }

  get target(): number | undefined { return this.notes[this.index] }
  get playbackMode() { return this.playback }
  get canAutoAdvance() { return this.playback !== 'manual' }

  /** Play the current target and return the time when the listening interval ends. */
  playTarget(synth: TrainerSynth, mode: TrainerPlayback, now: number, previous?: number) {
    const midi = this.target
    if (midi === undefined) return now
    let scoreAfter = now
    if (mode === 'cue') {
      scoreAfter = synth.playCue(midi, trainerCueDurationSec, 'trainer') + speakerReferenceGuardSec
    } else if (mode === 'silent') {
      synth.stopDrone('trainer')
      if (this.playback !== 'silent') scoreAfter += 0.20
    } else {
      const glide = previous !== undefined && previous !== midi && this.config.smooth
        && synth.glideTo(midi, 0.28, undefined, 'trainer')
      if (!glide) synth.startDrone(midi, undefined, 'trainer')
      scoreAfter += glide ? 0.43 : 0.20
    }
    this.setPlayback(mode, scoreAfter)
    return scoreAfter
  }

  /** Configure each target's playback and earliest scoring time on the audio clock. */
  setPlayback(mode: TrainerPlayback, scoreAfter = 0) {
    this.playback = mode
    this.scoreAfter = scoreAfter
    this.resetHold()
  }

  resetHold() {
    this.previousAt = undefined
    this.previousOctave = undefined
    this.previousMatched = false
    this.recentPitch.length = 0
    this.heldMs = 0
  }

  /** Count only consecutive frames that match the target in a single sung octave. */
  observe({ frequency, timestamp, isLikelyReference, referenceActive }: Pick<PitchFrame, 'frequency' | 'timestamp'>
    & Partial<Pick<PitchFrame, 'isLikelyReference' | 'referenceActive'>>) {
    const target = this.target
    if (!this.canAutoAdvance || !Number.isFinite(timestamp) || timestamp < this.scoreAfter || (this.playback === 'cue' && referenceActive)
      || target === undefined || isLikelyReference || !(frequency > 0) || !Number.isFinite(frequency)) {
      this.resetHold()
      return false
    }
    const hz = midiToHz(target)
    const match = this.config.octaveAware ? octaveEquivalentCents(frequency, hz)
      : { cents: centsBetween(frequency, hz), octaveOffset: 0 }
    const elapsed = this.previousAt === undefined ? 0 : (timestamp - this.previousAt) * 1000
    if (match.octaveOffset !== this.previousOctave || elapsed <= 0 || elapsed > 160.001) {
      this.resetHold()
    }
    while (this.recentPitch.length && this.recentPitch[0].timestamp < timestamp - vibratoWindowSec) {
      this.recentPitch.shift()
    }
    this.recentPitch.push({ timestamp, cents: match.cents })
    const deviation = Math.abs(match.cents)
    const matches = deviation <= TRAINER_TOLERANCE_CENTS || (deviation <= vibratoToleranceCents
      && Math.abs(this.recentPitch.reduce((sum, pitch) => sum + pitch.cents, 0) / this.recentPitch.length)
        <= TRAINER_TOLERANCE_CENTS)
    this.heldMs = matches && this.previousMatched ? this.heldMs + elapsed : 0
    this.previousAt = timestamp
    this.previousOctave = match.octaveOffset
    this.previousMatched = matches
    if (!matches || this.heldMs + 0.001 < this.config.holdMs) return false
    this.successes++
    this.skip()
    return true
  }

  skip() {
    this.step(1)
  }

  previous() {
    this.step(-1)
  }

  private step(delta: 1 | -1) {
    this.resetHold()
    if (this.notes.length < 2) return
    if (this.config.mode === 'custom') {
      this.index = (this.index + delta + this.notes.length) % this.notes.length
      return
    }
    if (this.config.mode === 'spruenge') {
      const cursor = this.leapCursor + delta
      if (cursor < 0) return
      if (cursor < this.leapHistory.length) {
        this.leapCursor = cursor
        this.index = this.leapHistory[cursor]
        return
      }
      const reach = 3 + Math.min(9, Math.floor(this.successes / 2))
      const first = Math.max(0, this.index - reach)
      const last = Math.min(this.notes.length - 1, this.index + reach)
      const choice = first + Math.min(last - first - 1, Math.floor(this.random() * (last - first)))
      this.index = choice >= this.index ? choice + 1 : choice
      if (this.leapHistory.length === 128) this.leapHistory.shift()
      this.leapHistory.push(this.index)
      this.leapCursor = this.leapHistory.length - 1
      return
    }
    // Both ordered exercises follow a reversible up-and-down cycle.
    const edge = this.notes.length - 1
    const cycle = 2 * edge
    const phase = this.direction === 1 ? this.index : cycle - this.index
    const next = (phase + delta + cycle) % cycle
    this.index = next <= edge ? next : cycle - next
    this.direction = next < edge ? 1 : -1
  }
}
