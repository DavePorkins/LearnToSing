import { midiToHz } from './pitchMath'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly glideEnd: number
  pitchAt(at: number): number
  soundsAt(at: number): boolean
  release(at?: number, fade?: number): void
  glideTo(midi: number, durationSec: number): void
}

interface PressedVoice {
  voice: Voice
  releaseAt: number
}

interface Drone {
  voice: Voice
  timbre?: Timbre
  releaseAt?: number
}

const harmonics = {
  sine: [1],
  softPad: [0.78, 0.24, 0.1, 0.035],
  warmPiano: [0.82, 0.29, 0.105, 0.045],
  organ: [0.86, 0.17, 0.16, 0.04],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.72, warmPiano: 0.64, softPad: 0.69, organ: 0.56 } satisfies Record<Timbre, number>
const masterGain = 1.08
const minRamp = 0.02
const timbreFade = 0.055

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly voices = new Map<string, PressedVoice>()
  private readonly transient = new Set<Voice>()
  private drone?: Drone
  private timbre: Timbre = 'warmPiano'

  constructor(private readonly context: AudioContext, destination: AudioNode = context.destination) {
    this.output = context.createGain()
    this.output.gain.value = 0.85 * masterGain
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -9
    limiter.knee.value = 12
    limiter.ratio.value = 16
    limiter.attack.value = 0.001
    limiter.release.value = 0.12
    const headroom = context.createGain()
    // Leave room for the compressor's automatic makeup gain on stacked notes.
    headroom.gain.value = 0.86
    this.output.connect(limiter).connect(headroom).connect(destination)
  }

  setVolume(volume: number) {
    this.output.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * masterGain, this.context.currentTime, 0.02)
  }

  setTimbre(timbre: Timbre) {
    if (timbre === this.timbre) return
    this.timbre = timbre
    for (const pressed of this.voices.values()) pressed.voice = this.crossfade(pressed.voice, false)
    const drone = this.drone
    if (drone && drone.timbre === undefined && (drone.releaseAt ?? Infinity) > this.context.currentTime) {
      drone.voice = this.crossfade(drone.voice, true)
      if (drone.releaseAt !== undefined) drone.voice.release(drone.releaseAt)
    }
  }

  playNote(midi: number, durationSec: number, timbre = this.timbre) {
    const start = this.context.currentTime
    const voice = this.createVoice(midi, timbre)
    this.transient.add(voice)
    voice.release(start + Math.max(0.04, durationSec) - 0.035, 0.035)
    return start
  }

  noteOn(midi: number, id = String(midi)) {
    this.noteOff(midi, id)
    const voice = this.createVoice(midi, this.timbre)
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

  startDrone(midi: number, timbre?: Timbre) {
    this.stopDrone()
    this.drone = { voice: this.createVoice(midi, timbre ?? this.timbre, true), timbre }
    return this.context.currentTime
  }

  glideTo(midi: number, durationSec: number, holdSec?: number) {
    if (!this.drone) return
    const { voice } = this.drone
    voice.glideTo(midi, durationSec)
    if (holdSec !== undefined) {
      this.drone.releaseAt = Math.min(this.drone.releaseAt ?? Infinity, voice.glideEnd + Math.max(0, holdSec))
      voice.release(this.drone.releaseAt)
    }
  }

  /** Transpose sustained notes without retriggering them. Pressed key IDs stay the same. */
  shiftHeldOctave(deltaSemitones: number) {
    if (!Number.isFinite(deltaSemitones) || deltaSemitones === 0) return
    for (const { voice } of this.voices.values()) voice.glideTo(voice.midi + deltaSemitones, 0.04)
    const voice = this.drone?.voice
    voice?.glideTo(voice.midi + deltaSemitones, 0.04)
  }

  /** Return the sounding fundamental closest to the detected pitch, including release tails. */
  soundingMidi(near: number, at: number): number | undefined {
    let closest: number | undefined
    const consider = (voice: Voice) => {
      if (!voice.soundsAt(at)) return
      const midi = voice.pitchAt(at)
      if (closest === undefined || Math.abs(midi - near) < Math.abs(closest - near)) closest = midi
    }
    if (this.drone) consider(this.drone.voice)
    for (const { voice } of this.voices.values()) consider(voice)
    for (const voice of this.transient) consider(voice)
    return closest
  }

  stopDrone() {
    if (this.drone) {
      this.drone.voice.release()
      this.transient.add(this.drone.voice)
    }
    this.drone = undefined
  }

  stopAll() {
    this.stopDrone()
    for (const { voice } of this.voices.values()) this.transient.add(voice)
    for (const voice of this.transient) voice.release()
    this.voices.clear()
  }

  private crossfade(oldVoice: Voice, sustained: boolean) {
    const now = this.context.currentTime
    const voice = this.createVoice(oldVoice.pitchAt(now), this.timbre, sustained, timbreFade)
    if (oldVoice.glideEnd > now) voice.glideTo(oldVoice.midi, oldVoice.glideEnd - now)
    this.transient.add(oldVoice)
    oldVoice.release(now, timbreFade)
    return voice
  }

  private createVoice(midi: number, timbre: Timbre, sustained = false, attack?: number): Voice {
    const now = this.context.currentTime
    const frequency = midiToHz(midi)
    const attackTime = attack ?? (timbre === 'softPad' ? 0.085 : 0.025)
    const lowNoteBoost = Math.min(1.38, Math.max(0.85, (440 / frequency) ** 0.15))
    const amplitude = voiceLevels[timbre] * lowNoteBoost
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
    const releaseGate = this.context.createGain()
    envelope.connect(releaseGate).connect(this.output)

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
    let glideStart = now
    let glideEnd = now
    let glideFrom = 0
    let glideTarget = 0
    const detuneAt = (at: number) => glideEnd > at
      ? glideFrom + (glideTarget - glideFrom) * (at - glideStart) / (glideEnd - glideStart)
      : glideTarget
    const voice: Voice = {
      get midi() { return midi + glideTarget / 100 },
      get glideEnd() { return glideEnd },
      pitchAt: at => midi + detuneAt(Math.max(at, glideStart)) / 100,
      soundsAt: at => at >= now && at < stopAt,
      glideTo: (target, durationSec) => {
        const at = this.context.currentTime
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        for (const { oscillator } of partials) {
          oscillator.detune.cancelScheduledValues(at)
          oscillator.detune.setValueAtTime(glideFrom, at)
          oscillator.detune.linearRampToValueAtTime(glideTarget, glideEnd)
        }
      },
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? 0.025 : 0.055) => {
        const end = at + Math.max(minRamp, fade)
        if (end >= stopAt) return
        // Keep attack and decay intact when a release interrupts either envelope segment.
        releaseGate.gain.cancelScheduledValues(at)
        if (at >= releaseAt) {
          releaseLevel *= (stopAt - at) / (stopAt - releaseAt)
          releaseGate.gain.linearRampToValueAtTime(releaseLevel, at)
        } else {
          releaseLevel = 1
          releaseGate.gain.setValueAtTime(releaseLevel, at)
        }
        releaseAt = at
        stopAt = end
        releaseGate.gain.linearRampToValueAtTime(0, end)
        for (const { oscillator } of partials) oscillator.stop(end)
      },
    }
    partials[0].oscillator.onended = () => {
      for (const { oscillator, gain } of partials) {
        oscillator.disconnect()
        gain.disconnect()
      }
      envelope.disconnect()
      releaseGate.disconnect()
      filter?.disconnect()
      this.transient.delete(voice)
      if (this.drone?.voice === voice) this.drone = undefined
    }
    return voice
  }
}
