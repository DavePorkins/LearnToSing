import type { PitchEstimate, VoiceFeatures } from './mpm'
import type { ReferenceFilter } from './micOptions'

// Allow for speaker/output latency and the trailing pitch analysis window.
export const speakerReferenceGuardSec = 0.45

export type VoiceEvidence = 'echo' | 'candidate' | 'verifying' | 'verified' | 'uncertain'
// 160 ms output/room delay + 64 ms analysis + half period and decay margin.
export const probeSettleSec = 0.26
export const uncertaintySec = 0.110

export interface AcousticProbe {
  id: number
  kind: 'phase' | 'octave'
  start: number
  plateau: number
  restore: number
  end: number
}

export interface PitchFrame extends PitchEstimate, VoiceFeatures {
  /** End of this analysis window, in AudioContext seconds. */
  timestamp: number
  isLikelyReference: boolean
  voiceEvidence?: VoiceEvidence
  /** True only for a current measurement in the cleared acoustic window. */
  probeVerified?: boolean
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
  activeSustain?: boolean
}

export interface ReferenceTone extends ReferenceAutomation {
  referenceHz: number
}

export interface PcmSnapshot {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
  capturedAtMs: number
}

export type PitchCommand = { type: 'snapshot'; id: number; startFrame: number; endFrame: number } | { type: 'record-start' | 'record-stop' }
  | { type: 'reference-filter'; mode: ReferenceFilter; reset?: boolean }
  | ({ type: 'reference-probe' } & AcousticProbe)
  | ({ type: 'reference-tone' } & ReferenceTone)
export type PitchMessage =
  | { type: 'frame'; frame: PitchFrame }
  | { type: 'snapshot'; id: number; samples: Float32Array<ArrayBuffer>; endFrame: number }
  | { type: 'record-chunk'; samples: Float32Array<ArrayBuffer>; length: number }
  | { type: 'record-end' }
