/** off: headphones, speaker: raw mic + DSP discriminator (no OS AEC), aec: OS echo cancellation, nlms: in-app echo cancellation. */
export type ReferenceFilter = 'off' | 'speaker' | 'aec' | 'nlms'
export type RecordingQuality = 'high' | 'lossless'

export interface MicOptions {
  gainDb: number
  gateDb: number
  autoLevel: boolean
  referenceFilter: ReferenceFilter
  recordingQuality: RecordingQuality
  inputDeviceId?: string
  outputDeviceId?: string
}

export const defaultMicOptions: MicOptions = {
  gainDb: 10,
  gateDb: -80,
  autoLevel: false,
  referenceFilter: 'off',
  recordingQuality: 'high',
}

export const gainFromDb = (db: number) => 10 ** (db / 20)
export const dbFromGain = (gain: number) => 20 * Math.log10(Math.max(0.00001, gain))
