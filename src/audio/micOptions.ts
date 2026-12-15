export interface MicOptions {
  gainDb: number
  gateDb: number
  autoLevel: boolean
  speakerAecMode: boolean
}

export const defaultMicOptions: MicOptions = {
  gainDb: 0,
  gateDb: -55,
  autoLevel: false,
  speakerAecMode: false,
}

export const gainFromDb = (db: number) => 10 ** (db / 20)
export const dbFromGain = (gain: number) => 20 * Math.log10(Math.max(0.00001, gain))
