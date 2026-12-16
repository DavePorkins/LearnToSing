import { midiToHz } from './pitchMath'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  release(at?: number, fade?: number): void
}

interface PressedVoice {
  voice: Voice
  releaseAt: number
}

const harmonics = {
  sine: [1],
  softPad: [0.78, 0.24, 0.1, 0.035],
  warmPiano: [0.82, 0.29, 0.105, 0.045],
  organ: [0.86, 0.17, 0.16, 0.04],
} satisfies Record<Timbre, number[]>

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly voices = new Map<string, PressedVoice>()
  private readonly transient = new Set<Voice>()
  private drone?: Voice
  private timbre: Timbre = 'warmPiano'

  constructor(private readonly context: AudioContext, destination: AudioNode = context.destination) {
    this.output = context.createGain()
    this.output.gain.value = 0.25
    this.output.connect(destination)
  }

  setVolume(volume: number) {
    this.output.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * 0.36, this.context.currentTime, 0.02)
  }

  setTimbre(timbre: Timbre) {
    this.timbre = timbre
  }

  playNote(midi: number, durationSec: number, timbre = this.timbre) {
    const start = this.context.currentTime
    const voice = this.createVoice(midi, timbre, ended => this.transient.delete(ended))
    this.transient.add(voice)
    voice.release(start + Math.max(0.04, durationSec) - 0.035, 0.035)
    return start
  }

  noteOn(midi: number, id = String(midi)) {
    this.noteOff(midi, id)
    const voice = this.createVoice(midi, this.timbre, ended => this.transient.delete(ended))
    const releaseAt = this.context.currentTime + (this.timbre === 'warmPiano' ? 0.16 : 0)
    this.voices.set(id, { voice, releaseAt })
  }

  noteOff(midi: number, id = String(midi)) {
    const pressed = this.voices.get(id)
    if (!pressed) return
    this.transient.add(pressed.voice)
    pressed.voice.release(Math.max(this.context.currentTime, pressed.releaseAt))
    this.voices.delete(id)
  }

  startDrone(midi: number, timbre = this.timbre) {
    this.stopDrone()
    this.drone = this.createVoice(midi, timbre, undefined, true)
    return this.context.currentTime
  }

  stopDrone() {
    this.drone?.release()
    this.drone = undefined
  }

  stopAll() {
    this.stopDrone()
    for (const { voice } of this.voices.values()) voice.release()
    for (const voice of this.transient) voice.release()
    this.voices.clear()
    this.transient.clear()
  }

  private createVoice(midi: number, timbre: Timbre, onEnd?: (voice: Voice) => void, sustained = false): Voice {
    const now = this.context.currentTime
    const frequency = midiToHz(midi)
    const attackTime = timbre === 'softPad' ? 0.085 : 0.025
    const amplitude = timbre === 'sine' ? Math.min(0.9, Math.max(0.44, 0.55 * (440 / frequency) ** 0.29)) : 0.55
    const piano = timbre === 'warmPiano'
    const floor = sustained ? amplitude * 0.64 : 0.018
    const decayTime = sustained ? 0.65 : 1.65
    const envelope = this.context.createGain()
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(amplitude, now + attackTime)
    if (piano) envelope.gain.exponentialRampToValueAtTime(floor, now + attackTime + decayTime)
    const filter = timbre === 'softPad' ? this.context.createBiquadFilter() : undefined
    if (filter) {
      filter.type = 'lowpass'
      filter.frequency.value = Math.max(650, frequency * 2.4)
      filter.Q.value = 0.4
      filter.connect(envelope)
    }
    envelope.connect(this.output)

    const partials = harmonics[timbre].map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      oscillator.frequency.value = frequency * (i + 1) * (piano ? 1 + i * 0.0015 : 1)
      gain.gain.value = amplitude
      if (piano && i > 0) gain.gain.setTargetAtTime(amplitude * 0.22, now, 0.22 / i)
      oscillator.connect(gain).connect(filter ?? envelope)
      oscillator.start(now)
      return { oscillator, gain }
    })
    let stopAt = Infinity
    let releaseAt = Infinity
    let releaseLevel = 0
    const voice: Voice = {
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? 0.025 : 0.055) => {
        const end = at + fade
        if (end >= stopAt) return
        const elapsed = Math.max(0, at - now)
        const attack = amplitude * Math.min(elapsed / attackTime, 1)
        envelope.gain.cancelScheduledValues(at)
        if (at >= releaseAt) {
          releaseLevel *= (stopAt - at) / (stopAt - releaseAt)
          envelope.gain.linearRampToValueAtTime(releaseLevel, at)
        } else if (elapsed <= attackTime) {
          releaseLevel = attack
          envelope.gain.linearRampToValueAtTime(releaseLevel, at)
        } else if (piano && elapsed < attackTime + decayTime) {
          releaseLevel = amplitude * (floor / amplitude) ** ((elapsed - attackTime) / decayTime)
          envelope.gain.exponentialRampToValueAtTime(releaseLevel, at)
        } else {
          releaseLevel = piano ? floor : amplitude
          envelope.gain.setValueAtTime(releaseLevel, at)
        }
        releaseAt = at
        stopAt = end
        envelope.gain.linearRampToValueAtTime(0, end)
        for (const { oscillator } of partials) oscillator.stop(end)
      },
    }
    partials[0].oscillator.onended = () => {
      for (const { oscillator, gain } of partials) {
        oscillator.disconnect()
        gain.disconnect()
      }
      envelope.disconnect()
      filter?.disconnect()
      onEnd?.(voice)
    }
    return voice
  }
}
