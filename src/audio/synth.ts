import { midiToHz } from './pitchMath'
import type { ReferenceAutomation } from './pitchProtocol'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly glideEnd: number
  readonly stopAt: number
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
  channel: StudioOwner
  voice: Voice
  timbre?: Timbre
  releaseAt?: number
}

type StudioOwner = 'studio' | 'trainer'
type ReferenceChannel = StudioOwner | 'piano'

function studioOwner(channel: ReferenceChannel): StudioOwner {
  return channel === 'piano' ? 'studio' : channel
}

const harmonics = {
  sine: [1],
  softPad: [0.78, 0.24, 0.1, 0.035],
  warmPiano: [0.82, 0.29, 0.105, 0.045],
  organ: [0.86, 0.17, 0.16, 0.04],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.72, warmPiano: 0.64, softPad: 0.69, organ: 0.56 } satisfies Record<Timbre, number>
const masterGain = 1.08
const minRamp = 0.025
const minRelease = 0.03
const cueRelease = 0.035
const stopPadding = 0.001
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
  private drone?: Drone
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
    this.drone?.voice.reportReference(silenceAt)
    for (const voice of this.transient) voice.reportReference(silenceAt)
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

  playNote(midi: number, durationSec: number, timbre = this.timbre, channel?: ReferenceChannel) {
    const start = this.context.currentTime
    if (channel) {
      this.playCue(midi, durationSec, channel, timbre)
      return start
    }
    const voice = this.createVoice(midi, timbre)
    this.transient.add(voice)
    voice.release(start + Math.max(minRamp, durationSec - cueRelease - stopPadding), cueRelease)
    return start
  }

  /** Play an exclusive one-shot studio reference. Returns the AudioContext time at silence. */
  playCue(midi: number, durationSec: number, channel: ReferenceChannel = 'studio', timbre = this.timbre) {
    const now = this.context.currentTime
    this.releaseDrone()
    const voice = this.createVoice(midi, timbre, true, minRelease)
    const releaseAt = now + Math.max(minRelease, durationSec - cueRelease - stopPadding)
    this.drone = { channel: studioOwner(channel), voice, timbre, releaseAt }
    voice.release(releaseAt, cueRelease)
    return voice.stopAt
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

  startDrone(midi: number, timbre?: Timbre, channel: ReferenceChannel = 'studio') {
    const now = this.context.currentTime
    const drone = this.drone
    if (drone && drone.releaseAt === undefined && drone.voice.glideEnd <= now && drone.voice.midi === midi
      && (drone.timbre ?? this.timbre) === (timbre ?? this.timbre)) {
      // Hand over unison without restarting its phase.
      drone.channel = studioOwner(channel)
      drone.timbre = timbre
    } else {
      this.releaseDrone()
      this.drone = {
        channel: studioOwner(channel),
        voice: this.createVoice(midi, timbre ?? this.timbre, true, drone ? timbreFade : undefined),
        timbre,
      }
    }
    return now
  }

  glideTo(midi: number, durationSec: number, holdSec?: number, channel: ReferenceChannel = 'studio') {
    const drone = this.drone
    if (drone?.channel !== studioOwner(channel) || (drone.releaseAt ?? Infinity) <= this.context.currentTime) return false
    const { voice } = drone
    voice.glideTo(midi, durationSec)
    if (holdSec !== undefined) {
      drone.releaseAt = Math.min(drone.releaseAt ?? Infinity, voice.glideEnd + Math.max(0, holdSec))
      voice.release(drone.releaseAt)
    }
    return true
  }

  /** Transpose sustained notes without retriggering them. Pressed key IDs stay the same. */
  shiftHeldOctave(deltaSemitones: number) {
    if (!Number.isFinite(deltaSemitones) || deltaSemitones === 0) return
    for (const { voice } of this.voices.values()) voice.glideTo(voice.midi + deltaSemitones, 0.04)
    const drone = this.drone
    if (drone && drone.channel !== 'trainer' && drone.releaseAt === undefined) {
      drone.voice.glideTo(drone.voice.midi + deltaSemitones, 0.04)
    }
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

  stopDrone(channel: ReferenceChannel = 'studio') {
    if (this.drone?.channel === studioOwner(channel)) this.releaseDrone()
  }

  private releaseDrone() {
    if (!this.drone) return
    const { voice } = this.drone
    voice.release(this.context.currentTime, timbreFade)
    this.transient.add(voice)
    this.drone = undefined
  }

  stopAll() {
    this.releaseDrone()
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
    let cutoffFrom = Math.max(650, frequency * 2.4)
    let cutoffTarget = cutoffFrom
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
      get stopAt() { return stopAt },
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
        const ramping = at > glideStart && at <= glideEnd
        const progress = glideProgress(at)
        const targetHz = midiToHz(target)
        bassFrom += (bassTarget - bassFrom) * progress
        bassTarget = bassLevel(targetHz)
        cutoffFrom += (cutoffTarget - cutoffFrom) * progress
        cutoffTarget = Math.max(650, targetHz * 2.4)
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        holdAutomation(bassMix.gain, at, bassFrom, ramping)
        bassMix.gain.linearRampToValueAtTime(bassTarget, glideEnd)
        if (filter) {
          holdAutomation(filter.frequency, at, cutoffFrom, ramping)
          filter.frequency.linearRampToValueAtTime(cutoffTarget, glideEnd)
        }
        for (const oscillator of oscillators) {
          holdAutomation(oscillator.detune, at, glideFrom, ramping)
          oscillator.detune.linearRampToValueAtTime(glideTarget, glideEnd)
        }
        voice.reportReference()
      },
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? minRelease : timbreFade) => {
        const end = at + Math.max(minRelease, fade)
        if (end + stopPadding >= stopAt) return
        // The separate release gain leaves the attack and decay continuous.
        const ramping = at > releaseAt
        const previousEnd = stopAt - stopPadding
        releaseLevel = ramping ? releaseLevel * (previousEnd - at) / (previousEnd - releaseAt) : 1
        holdAutomation(releaseGate.gain, at, releaseLevel, ramping)
        releaseAt = at
        stopAt = end + stopPadding
        releaseGate.gain.linearRampToValueAtTime(0, end)
        for (const oscillator of oscillators) oscillator.stop(stopAt)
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
      if (this.drone?.voice === voice) this.drone = undefined
    }
    voice.reportReference()
    return voice
  }
}
