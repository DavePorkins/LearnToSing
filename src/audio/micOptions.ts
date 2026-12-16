export type ReferenceFilter = 'nlms' | 'aec' | 'off'

export interface MicOptions {
  gainDb: number
  gateDb: number
  autoLevel: boolean
  referenceFilter: ReferenceFilter
}

export const defaultMicOptions: MicOptions = {
  gainDb: 0,
  gateDb: -55,
  autoLevel: false,
  referenceFilter: 'nlms',
}

export const gainFromDb = (db: number) => 10 ** (db / 20)
export const dbFromGain = (gain: number) => 20 * Math.log10(Math.max(0.00001, gain))
