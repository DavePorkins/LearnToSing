import { dbFromGain } from './micOptions'
import type { PitchFrame } from './pitchProtocol'

export const calibrationSeconds = 10

export class MicCalibration {
  private noiseEnergy = 0
  private noiseCount = 0
  private humEnergy = 0
  private humCount = 0

  constructor(readonly startedAt: number) {}

  add(frame: PitchFrame) {
    const elapsed = frame.timestamp - this.startedAt
    if (elapsed >= 0 && elapsed < 2) {
      this.noiseEnergy += frame.rms * frame.rms
      this.noiseCount++
    } else if (elapsed >= 2 && elapsed < 4 && frame.frequency > 0) {
      this.humEnergy += frame.rms * frame.rms
      this.humCount++
    }
  }

  readings() {
    return {
      noise: this.noiseCount ? dbFromGain(Math.sqrt(this.noiseEnergy / this.noiseCount)) : undefined,
      hum: this.humCount ? dbFromGain(Math.sqrt(this.humEnergy / this.humCount)) : undefined,
    }
  }
}
