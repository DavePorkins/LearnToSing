import type { PitchEstimate, VoiceFeatures } from './mpm'
import type { ReferenceFilter } from './micOptions'

// Allow for speaker/output latency and the trailing pitch analysis window.
export const speakerReferenceGuardSec = 0.45

export interface PitchFrame extends PitchEstimate, VoiceFeatures {
  /** End of this analysis window, in AudioContext seconds. */
  timestamp: number
  isLikelyReference: boolean
  /** An app reference can still be audible in speaker mode, regardless of pitch classification. */
  referenceActive?: boolean
}

/** AudioContext times, with the same exponential Hz trajectory as linear detune. */
export interface ReferenceAutomation {
  id: number
  at: number
  targetHz: number
  glideEnd: number
  stopAt: number
}

export interface ReferenceTone extends ReferenceAutomation {
  referenceHz: number
}

export interface PcmSnapshot {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

export type PitchCommand = { type: 'snapshot'; id: number } | { type: 'record-start' | 'record-stop' }
  | { type: 'reference-filter'; mode: ReferenceFilter; reset?: boolean }
  | ({ type: 'reference-tone' } & ReferenceTone)
export type PitchMessage =
  | { type: 'frame'; frame: PitchFrame }
  | ({ type: 'snapshot'; id: number } & PcmSnapshot)
  | { type: 'record-chunk'; samples: Float32Array<ArrayBuffer>; length: number }
  | { type: 'record-end' }
