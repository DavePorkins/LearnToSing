/** off: headphones, aec: OS echo cancellation, nlms: in-app echo cancellation. */
export type ReferenceFilter = 'off' | 'aec' | 'nlms'

export interface MicOptions {
  gainDb: number
  gateDb: number
  autoLevel: boolean
  referenceFilter: ReferenceFilter
  inputDeviceId?: string
  outputDeviceId?: string
}

export const defaultMicOptions: MicOptions = {
  gainDb: 0,
  gateDb: -55,
  autoLevel: false,
  referenceFilter: 'off',
}

export const gainFromDb = (db: number) => 10 ** (db / 20)
export const dbFromGain = (gain: number) => 20 * Math.log10(Math.max(0.00001, gain))
