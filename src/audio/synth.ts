import { midiToHz } from './pitchMath'

export type Timbre = 'sine' | 'drone' | 'epiano'

interface Voice {
  release(at?: number, fade?: number): void
}

const harmonics = {
  sine: [1],
  drone: [0.57, 0.22, 0.105, 0.065, 0.04],
  epiano: [0.65, 0.23, 0.09, 0.03],
} satisfies Record<Timbre, number[]>

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly voices = new Map<string, Voice>()
  private readonly transient = new Set<Voice>()
  private drone?: Voice
  private timbre: Timbre = 'drone'

  constructor(private readonly context: AudioContext) {
    this.output = context.createGain()
    this.output.gain.value = 0.25
    this.output.connect(context.destination)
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
    this.voices.set(id, this.createVoice(midi, this.timbre))
  }

  noteOff(midi: number, id = String(midi)) {
    this.voices.get(id)?.release()
    this.voices.delete(id)
  }

  startDrone(midi: number, timbre: Timbre = 'drone') {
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
    for (const voice of this.voices.values()) voice.release()
    for (const voice of this.transient) voice.release()
    this.voices.clear()
    this.transient.clear()
  }

  private createVoice(midi: number, timbre: Timbre, onEnd?: (voice: Voice) => void, sustained = false): Voice {
    const now = this.context.currentTime
    const frequency = midiToHz(midi)
    const envelope = this.context.createGain()
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(0.55, now + 0.025)
    if (timbre === 'epiano' && !sustained) {
      envelope.gain.exponentialRampToValueAtTime(0.025, now + 1.65)
    }
    envelope.connect(this.output)

    const partials = harmonics[timbre].map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      oscillator.frequency.value = frequency * (i + 1) * (timbre === 'epiano' ? 1 + i * 0.0015 : 1)
      gain.gain.value = amplitude
      if (timbre === 'epiano' && i > 0) gain.gain.setTargetAtTime(amplitude * 0.1, now, 0.22 / i)
      oscillator.connect(gain).connect(envelope)
      oscillator.start(now)
      return { oscillator, gain }
    })
    let stopAt = Infinity
    const voice: Voice = {
      release: (at = this.context.currentTime, fade = 0.055) => {
        const end = at + fade
        if (end >= stopAt) return
        stopAt = end
        const elapsed = Math.max(0, at - now)
        const attack = 0.55 * Math.min(elapsed / 0.025, 1)
        const decaying = timbre === 'epiano' && !sustained && elapsed > 0.025
        const decay = 0.55 * (0.025 / 0.55) ** Math.min(1, (elapsed - 0.025) / 1.625)
        envelope.gain.cancelScheduledValues(at)
        if (elapsed < 0.025 || decaying) {
          envelope.gain.linearRampToValueAtTime(decaying ? decay : attack, at)
        } else {
          envelope.gain.setValueAtTime(attack, at)
        }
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
      onEnd?.(voice)
    }
    return voice
  }
}
