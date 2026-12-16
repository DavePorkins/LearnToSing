import { midiToHz } from './pitchMath'
import type { ReferenceAutomation } from './pitchProtocol'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly glideEnd: number
  pitchAt(at: number): number
  soundsAt(at: number): boolean
  release(at?: number, fade?: number): void
  glideTo(midi: number, durationSec: number): void
  reportReference(silenceAt?: number): void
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

type ReferenceChannel = 'piano' | 'trainer'

const harmonics = {
  sine: [1],
  softPad: [0.78, 0.24, 0.1, 0.035],
  warmPiano: [0.82, 0.29, 0.105, 0.045],
  organ: [0.86, 0.17, 0.16, 0.04],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.72, warmPiano: 0.64, softPad: 0.69, organ: 0.56 } satisfies Record<Timbre, number>
const masterGain = 1.08
const minRamp = 0.025
const timbreFade = 0.055

function holdAutomation(param: AudioParam, at: number, value: number, ramping: boolean) {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(at)
    if (ramping) return
  } else {
    param.cancelScheduledValues(at)
    // Recreate the truncated ramp up to the interruption on older engines.
    if (ramping) {
      param.linearRampToValueAtTime(value, at)
      return
    }
  }
  param.setValueAtTime(value, at)
}

function bassLevel(frequency: number) {
  return 0.6 * Math.max(0, Math.min(1, (135 - frequency) / 95))
}

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly bassHarmonics: PeriodicWave
  private readonly voices = new Map<string, PressedVoice>()
  private readonly transient = new Set<Voice>()
  private readonly drones = new Map<ReferenceChannel, Drone>()
  private timbre: Timbre = 'warmPiano'
  private nextReferenceId = 0
  private audible = true

  constructor(private readonly context: AudioContext, destination: AudioNode = context.destination,
    private readonly setReferenceFrequency?: (hz: number, automation: ReferenceAutomation) => void) {
    this.output = context.createGain()
    this.output.gain.value = 0.85 * masterGain
    const rumbleFilter = context.createBiquadFilter()
    rumbleFilter.type = 'highpass'
    rumbleFilter.frequency.value = 48
    rumbleFilter.Q.value = 1 / Math.SQRT2
    // Octave 0 stays audible on small speakers through its second to fourth harmonics.
    this.bassHarmonics = context.createPeriodicWave(new Float32Array(5),
      new Float32Array([0, 0, 0.44, 0.38, 0.28]), { disableNormalization: true })
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -9
    limiter.knee.value = 12
    limiter.ratio.value = 16
    limiter.attack.value = 0.001
    limiter.release.value = 0.12
    const headroom = context.createGain()
    // Leave room for the compressor's automatic makeup gain on stacked notes.
    headroom.gain.value = 0.86
    this.output.connect(rumbleFilter).connect(limiter).connect(headroom).connect(destination)
  }

  setVolume(volume: number) {
    const now = this.context.currentTime
    this.output.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * masterGain, now, minRamp)
    if (this.audible === (volume > 0)) return
    this.audible = volume > 0
    const silenceAt = this.audible ? undefined : now + 5 * minRamp
    for (const { voice } of this.voices.values()) voice.reportReference(silenceAt)
    for (const { voice } of this.drones.values()) voice.reportReference(silenceAt)
    for (const voice of this.transient) voice.reportReference(silenceAt)
  }

  setTimbre(timbre: Timbre) {
    if (timbre === this.timbre) return
    this.timbre = timbre
    for (const pressed of this.voices.values()) pressed.voice = this.crossfade(pressed.voice, false)
    for (const drone of this.drones.values()) {
      if (drone.timbre !== undefined || (drone.releaseAt ?? Infinity) <= this.context.currentTime) continue
      drone.voice = this.crossfade(drone.voice, true)
      if (drone.releaseAt !== undefined) drone.voice.release(drone.releaseAt)
    }
  }

  playNote(midi: number, durationSec: number, timbre = this.timbre, channel?: ReferenceChannel) {
    const start = this.context.currentTime
    const voice = this.createVoice(midi, timbre)
    const releaseAt = start + Math.max(minRamp, durationSec - 0.035)
    if (channel) {
      this.stopDrone(channel)
      this.drones.set(channel, { voice, timbre, releaseAt })
    } else {
      this.transient.add(voice)
    }
    voice.release(releaseAt, 0.035)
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

  startDrone(midi: number, timbre?: Timbre, channel: ReferenceChannel = 'piano') {
    this.stopDrone(channel)
    this.drones.set(channel, { voice: this.createVoice(midi, timbre ?? this.timbre, true), timbre })
    return this.context.currentTime
  }

  glideTo(midi: number, durationSec: number, holdSec?: number, channel: ReferenceChannel = 'piano') {
    const drone = this.drones.get(channel)
    if (!drone) return
    const { voice } = drone
    voice.glideTo(midi, durationSec)
    if (holdSec !== undefined) {
      drone.releaseAt = Math.min(drone.releaseAt ?? Infinity, voice.glideEnd + Math.max(0, holdSec))
      voice.release(drone.releaseAt)
    }
  }

  /** Transpose sustained notes without retriggering them. Pressed key IDs stay the same. */
  shiftHeldOctave(deltaSemitones: number) {
    if (!Number.isFinite(deltaSemitones) || deltaSemitones === 0) return
    for (const { voice } of this.voices.values()) voice.glideTo(voice.midi + deltaSemitones, 0.04)
    const voice = this.drones.get('piano')?.voice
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
    for (const { voice } of this.drones.values()) consider(voice)
    for (const { voice } of this.voices.values()) consider(voice)
    for (const voice of this.transient) consider(voice)
    return closest
  }

  stopDrone(channel: ReferenceChannel = 'piano') {
    const drone = this.drones.get(channel)
    if (drone) {
      drone.voice.release()
      this.transient.add(drone.voice)
    }
    this.drones.delete(channel)
  }

  stopAll() {
    for (const channel of this.drones.keys()) this.stopDrone(channel)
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
    const referenceId = ++this.nextReferenceId
    const frequency = midiToHz(midi)
    const attackTime = attack ?? (timbre === 'softPad' ? 0.085 : minRamp)
    const lowNoteBoost = Math.min(1.12, Math.max(0.85, (440 / frequency) ** 0.15))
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
    releaseGate.gain.value = 1
    envelope.connect(releaseGate).connect(this.output)

    const partials = harmonics[timbre].map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      oscillator.frequency.value = frequency * (i + 1) * (piano ? 1 + i * 0.0015 : 1)
      gain.gain.value = amplitude
      if (piano && i > 0) gain.gain.setTargetAtTime(amplitude * 0.22, now, 0.22 / i)
      oscillator.connect(gain).connect(filter ?? envelope)
      return { oscillator, gain }
    })
    const bass = this.context.createOscillator()
    const bassMix = this.context.createGain()
    bass.frequency.value = frequency
    bass.setPeriodicWave(this.bassHarmonics)
    bass.connect(bassMix).connect(envelope)
    let bassFrom = bassLevel(frequency)
    let bassTarget = bassFrom
    bassMix.gain.setValueAtTime(bassFrom, now)
    const oscillators = [...partials.map(({ oscillator }) => oscillator), bass]
    for (const oscillator of oscillators) {
      oscillator.detune.setValueAtTime(0, now)
      oscillator.start(now)
    }
    let stopAt = Infinity
    let releaseAt = Infinity
    let releaseLevel = 1
    let glideStart = now
    let glideEnd = now
    let glideFrom = 0
    let glideTarget = 0
    const glideProgress = (at: number) => at < glideEnd
      ? Math.max(0, (at - glideStart) / (glideEnd - glideStart)) : 1
    const detuneAt = (at: number) => glideFrom + (glideTarget - glideFrom) * glideProgress(at)
    const voice: Voice = {
      get midi() { return midi + glideTarget / 100 },
      get glideEnd() { return glideEnd },
      pitchAt: at => midi + detuneAt(at) / 100,
      soundsAt: at => at >= now && at < stopAt,
      reportReference: silenceAt => {
        if (!this.setReferenceFrequency || (!this.audible && silenceAt === undefined)) return
        this.setReferenceFrequency(midiToHz(midi + glideFrom / 100), {
          id: referenceId, at: glideStart, targetHz: midiToHz(midi + glideTarget / 100),
          glideEnd, stopAt: Math.min(stopAt, silenceAt ?? Infinity),
        })
      },
      glideTo: (target, durationSec) => {
        const at = this.context.currentTime
        const ramping = at > glideStart && at < glideEnd
        bassFrom += (bassTarget - bassFrom) * glideProgress(at)
        bassTarget = bassLevel(midiToHz(target))
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        holdAutomation(bassMix.gain, at, bassFrom, ramping)
        bassMix.gain.linearRampToValueAtTime(bassTarget, glideEnd)
        for (const oscillator of oscillators) {
          holdAutomation(oscillator.detune, at, glideFrom, ramping)
          oscillator.detune.linearRampToValueAtTime(glideTarget, glideEnd)
        }
        voice.reportReference()
      },
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? 0.025 : 0.055) => {
        const end = at + Math.max(minRamp, fade)
        if (end >= stopAt) return
        // The separate release gain leaves the attack and decay continuous.
        const ramping = at > releaseAt
        releaseLevel = ramping ? releaseLevel * (stopAt - at) / (stopAt - releaseAt) : 1
        holdAutomation(releaseGate.gain, at, releaseLevel, ramping)
        releaseAt = at
        stopAt = end
        releaseGate.gain.linearRampToValueAtTime(0, end)
        for (const oscillator of oscillators) oscillator.stop(end)
        voice.reportReference()
      },
    }
    partials[0].oscillator.onended = () => {
      for (const oscillator of oscillators) oscillator.disconnect()
      for (const { gain } of partials) gain.disconnect()
      bassMix.disconnect()
      envelope.disconnect()
      releaseGate.disconnect()
      filter?.disconnect()
      this.transient.delete(voice)
      for (const [channel, drone] of this.drones) {
        if (drone.voice === voice) this.drones.delete(channel)
      }
    }
    voice.reportReference()
    return voice
  }
}
