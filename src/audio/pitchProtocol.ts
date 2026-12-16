import type { PitchEstimate, VoiceFeatures } from './mpm'

export interface PitchFrame extends PitchEstimate, VoiceFeatures {
  /** End of this analysis window, in AudioContext seconds. */
  timestamp: number
}

export interface PcmSnapshot {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

export type PitchCommand = { type: 'snapshot'; id: number } | { type: 'record-start' | 'record-stop' }
  | { type: 'reference-filter'; enabled: boolean; reset?: boolean }
export type PitchMessage =
  | { type: 'frame'; frame: PitchFrame }
  | ({ type: 'snapshot'; id: number } & PcmSnapshot)
  | { type: 'record-chunk'; samples: Float32Array<ArrayBuffer>; length: number }
  | { type: 'record-end' }
