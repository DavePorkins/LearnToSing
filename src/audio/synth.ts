import { midiToHz } from './pitchMath'
import { normalizeMorph, padFilterProfile, padHarmonicLevels } from './padTimbre'
import { probeSettleSec, type AcousticProbe, type ReferenceAutomation } from './pitchProtocol'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly oddBus?: GainNode
  readonly id: number
  readonly glideEnd: number
  readonly glideTimeConstant: number
  readonly stopAt: number
  readonly level: number
  readonly morph?: number
  setMorph(morph: number): void
  setMotion(motion: number): void
  setLevel(level: number): void
  pitchAt(at: number): number
  soundsAt(at: number): boolean
  release(at?: number, fade?: number): void
  glideTo(midi: number, durationSec: number, timeConstant?: number): void
  reportReference(silenceAt?: number): void
}

interface PressedVoice {
  voice: Voice
  releaseAt: number
  sustained: boolean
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
  warmPiano: [0.82, 0.23, 0.13, 0.045],
  organ: [0.82, 0.22, 0.13, 0.055],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.72, warmPiano: 0.64, softPad: 0.69, organ: 0.56 } satisfies Record<Timbre, number>
const masterGain = 1.08
const volumeSmoothing = 0.015
const minRamp = 0.025
const minRelease = 0.03
const cueRelease = 0.035
const stopPadding = 0.001
const timbreFade = 0.055
const pitchSmoothing = 0.012
const pitchSettle = 8 * pitchSmoothing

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

function bassLevel(midi: number) {
  // Reinforce bass with audible harmonics on small speakers; taper through F#3.
  return 0.85 * Math.sqrt(Math.max(0, Math.min(1, (54 - midi) / 18)))
}

function registerLevel(midi: number) {
  // Roll off 3.4 dB per octave above C4, with a ceiling of 8.5 dB of attenuation.
  const attenuation = Math.min(8.5, Math.max(0, (midi - 60) * 3.4 / 12))
  return 10 ** (-attenuation / 20)
}

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly padSpace?: GainNode
  private readonly bassHarmonics: PeriodicWave
  private readonly voices = new Map<string, PressedVoice>()
  private readonly transient = new Set<Voice>()
  private drone?: Drone
  private timbre: Timbre = 'warmPiano'
  private probeUntil = 0
  private nextReferenceId = 0
  private audible = true
  private volume = 0.85

  constructor(private readonly context: AudioContext, destination: AudioNode = context.destination,
    private readonly setReferenceFrequency?: (hz: number, automation: ReferenceAutomation) => void,
    private readonly reportProbe?: (probe: AcousticProbe) => void) {
    this.output = context.createGain()
    this.output.gain.value = this.volume * masterGain
    const rumbleFilter = context.createBiquadFilter()
    rumbleFilter.type = 'highpass'
    rumbleFilter.frequency.value = 48
    rumbleFilter.Q.value = 1 / Math.SQRT2
    // The added harmonics keep low notes audible on small speakers.
    this.bassHarmonics = context.createPeriodicWave(new Float32Array(6),
      new Float32Array([0, 0, 0.52, 0.43, 0.20, 0.08]), { disableNormalization: true })
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -2
    limiter.knee.value = 14
    limiter.ratio.value = 8
    limiter.attack.value = 0.005
    limiter.release.value = 0.14
    const headroom = context.createGain()
    // Keep single notes clean and loud while preventing chord clipping.
    headroom.gain.value = 0.94
    this.output.connect(rumbleFilter).connect(limiter).connect(headroom).connect(destination)
    // Subtle diffused studio air on Pad voices only (keeps Piano & Trainer speaker probes dry and phase-exact).
    if (typeof context.createDelay === 'function') {
      const send = context.createGain()
      send.gain.value = 0.2
      const damp = context.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 2400
      damp.Q.value = 0.5
      const delayA = context.createDelay(0.1)
      delayA.delayTime.value = 0.023
      const delayB = context.createDelay(0.1)
      delayB.delayTime.value = 0.037
      const feedbackA = context.createGain()
      feedbackA.gain.value = 0.22
      const feedbackB = context.createGain()
      feedbackB.gain.value = 0.18
      send.connect(damp)
      damp.connect(delayA)
      damp.connect(delayB)
      delayA.connect(feedbackA).connect(delayB)
      delayB.connect(feedbackB).connect(damp)
      delayA.connect(this.output)
      delayB.connect(this.output)
      this.padSpace = send
    }
  }

  setVolume(volume: number) {
    const target = Math.max(0, Math.min(1, volume))
    if (target === this.volume) return
    this.volume = target
    const now = this.context.currentTime
    this.output.gain.setTargetAtTime(target * masterGain, now, volumeSmoothing)
    if (this.audible === (target > 0)) return
    this.audible = target > 0
    const silenceAt = this.audible ? undefined : now + 5 * volumeSmoothing
    for (const { voice } of this.voices.values()) voice.reportReference(silenceAt)
    this.drone?.voice.reportReference(silenceAt)
    for (const voice of this.transient) voice.reportReference(silenceAt)
  }

  setTimbre(timbre: Timbre) {
    if (timbre === this.timbre) return
    this.timbre = timbre
    for (const pressed of this.voices.values()) pressed.voice = this.crossfade(pressed.voice, pressed.sustained)
    const drone = this.drone
    if (drone && !drone.voice.oddBus && drone.timbre === undefined && (drone.releaseAt ?? Infinity) > this.context.currentTime) {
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

  noteOn(midi: number, id = String(midi), sustained = false, level = 1, morph?: number) {
    this.noteOff(midi, id)
    const voice = this.createVoice(midi, this.timbre, sustained, undefined, false, level, morph)
    const releaseAt = this.context.currentTime + (this.timbre === 'warmPiano' ? 0.16 : 0)
    this.voices.set(id, { voice, releaseAt, sustained })
  }

  /** Retarget a pressed voice without restarting its envelope or changing its ID. */
  updateVoicePitch(id: string, midi: number) {
    const voice = this.voices.get(id)?.voice
    if (voice && Number.isFinite(midi) && voice.midi !== midi) voice.glideTo(midi, pitchSettle, pitchSmoothing)
  }

  updateVoiceLevel(id: string, level: number) {
    if (Number.isFinite(level)) this.voices.get(id)?.voice.setLevel(level)
  }

  updateVoiceMorph(id: string, morph: number) {
    this.voices.get(id)?.voice.setMorph(morph)
  }

  updateVoiceMotion(id: string, motion: number) {
    this.voices.get(id)?.voice.setMotion(motion)
  }

  noteOff(midi: number, id = String(midi)) {
    const pressed = this.voices.get(id)
    if (!pressed) return
    this.transient.add(pressed.voice)
    pressed.voice.release(Math.max(this.context.currentTime, pressed.releaseAt))
    this.voices.delete(id)
  }

  startDrone(midi: number, timbre?: Timbre, channel: ReferenceChannel = 'studio', activeSustain = false) {
    const now = this.context.currentTime
    const drone = this.drone
    if (drone && Boolean(drone.voice.oddBus) === activeSustain && drone.releaseAt === undefined
      && drone.voice.glideEnd <= now && drone.voice.midi === midi
      && (drone.timbre ?? this.timbre) === (timbre ?? this.timbre)) {
      // Hand over unison without restarting its phase.
      drone.channel = studioOwner(channel)
      drone.timbre = timbre
    } else {
      this.releaseDrone()
      this.drone = {
        channel: studioOwner(channel),
        voice: this.createVoice(midi, timbre ?? this.timbre, true, drone ? timbreFade : undefined, activeSustain),
        timbre,
      }
    }
    return now
  }

  /** Keep H2/H4 ringing. Publish the exact AudioParam schedule on the same clock. */
  scheduleProbe(kind: AcousticProbe['kind']) {
    const voice = this.drone?.voice
    const now = this.context.currentTime
    if (!voice?.oddBus || !this.audible || now < this.probeUntil || now < voice.glideEnd) return
    const start = now + 0.024
    const plateau = start + 0.030
    const restore = plateau + (kind === 'octave' ? 0.440 : 0.320)
    const end = restore + 0.030
    const gain = voice.oddBus.gain
    gain.setValueAtTime(1, start)
    gain.linearRampToValueAtTime(kind === 'phase' ? -1 : 0, plateau)
    gain.setValueAtTime(kind === 'phase' ? -1 : 0, restore)
    gain.linearRampToValueAtTime(1, end)
    this.probeUntil = end + probeSettleSec
    const probe = { id: voice.id, kind, start, plateau, restore, end }
    this.reportProbe?.(probe)
    return probe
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
    const voice = this.createVoice(oldVoice.pitchAt(now), this.timbre, sustained, timbreFade, false, oldVoice.level, oldVoice.morph)
    if (oldVoice.glideEnd > now) {
      voice.glideTo(oldVoice.midi, oldVoice.glideEnd - now, oldVoice.glideTimeConstant)
    }
    this.transient.add(oldVoice)
    oldVoice.release(now, timbreFade)
    return voice
  }

  private createVoice(midi: number, timbre: Timbre, sustained = false, attack?: number, activeSustain = false, level = 1, morph?: number): Voice {
    const now = this.context.currentTime
    const referenceId = ++this.nextReferenceId
    const frequency = midiToHz(midi)
    const isPad = morph !== undefined
    let morphValue = isPad ? normalizeMorph(morph!) : undefined
    let motionValue = 0
    const attackTime = attack ?? (isPad ? .022 : activeSustain ? 0.04 : timbre === 'softPad' ? 0.085 : minRamp)
    const amplitude = isPad ? .74 : activeSustain ? 0.56 : voiceLevels[timbre]
    const piano = !isPad && !activeSustain && timbre === 'warmPiano'
    const pianoDecay = piano && !sustained
    const envelope = this.context.createGain()
    envelope.gain.value = 0
    envelope.gain.setValueAtTime(0, now)
    // Short silence cushion keeps the ramp starting strictly at 0 even under audio-thread jitter.
    const rampStart = now + Math.min(0.008, attackTime * 0.35)
    envelope.gain.setValueAtTime(0, rampStart)
    envelope.gain.linearRampToValueAtTime(amplitude, now + attackTime)
    if (pianoDecay) envelope.gain.exponentialRampToValueAtTime(0.018, now + attackTime + 1.65)
    const padProfile = isPad ? padFilterProfile(midi, morphValue!, motionValue, timbre) : undefined
    const filter = isPad
      ? this.context.createBiquadFilter()
      : !activeSustain && timbre === 'softPad' ? this.context.createBiquadFilter() : undefined
    if (filter) {
      filter.type = 'lowpass'
      filter.frequency.value = padProfile ? padProfile.cutoff : Math.max(650, frequency * 2.4)
      filter.Q.value = padProfile ? padProfile.q : 0.4
      filter.connect(envelope)
    }
    const releaseGate = this.context.createGain()
    releaseGate.gain.value = 1
    const registerGain = this.context.createGain()
    let registerFrom = registerLevel(midi)
    let registerTarget = registerFrom
    registerGain.gain.value = registerFrom
    registerGain.gain.setValueAtTime(registerFrom, now)
    const expression = this.context.createGain()
    let voiceLevel = Math.max(0, Math.min(1, level))
    expression.gain.value = voiceLevel * (padProfile?.motionLift ?? 1)
    envelope.connect(releaseGate).connect(registerGain).connect(expression).connect(this.output)
    if (isPad && this.padSpace) expression.connect(this.padSpace)

    const oddBus = activeSustain ? this.context.createGain() : undefined
    const evenBus = activeSustain ? this.context.createGain() : undefined
    oddBus?.connect(envelope)
    evenBus?.connect(envelope)
    const spectrum = isPad ? padHarmonicLevels(midi, morphValue!, timbre) : activeSustain ? [0.78, 0.30, 0.11, 0.04] : harmonics[timbre]
    const partials = spectrum.map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      oscillator.frequency.value = frequency * (i + 1) * (piano ? 1 + i * 0.0015 : 1)
      gain.gain.value = amplitude
      if (pianoDecay && i > 0) gain.gain.setTargetAtTime(amplitude * 0.22, now, 0.22 / i)
      oscillator.connect(gain).connect((i % 2 ? evenBus : oddBus) ?? filter ?? envelope)
      return { oscillator, gain }
    })
    // Warm, subtly detuned sawtooth companion gives Pad morph rich analog body on the right half.
    const padSaw = isPad ? this.context.createOscillator() : undefined
    const padSawGain = isPad ? this.context.createGain() : undefined
    if (padSaw && padSawGain && padProfile) {
      padSaw.type = 'sawtooth'
      padSaw.frequency.value = frequency * 1.00318
      padSawGain.gain.value = padProfile.sawGain
      padSaw.connect(padSawGain).connect(filter ?? envelope)
    }
    const bass = isPad || activeSustain ? undefined : this.context.createOscillator()
    const bassMix = bass ? this.context.createGain() : undefined
    if (bass && bassMix) {
      bass.frequency.value = frequency
      bass.setPeriodicWave(this.bassHarmonics)
      bass.connect(bassMix).connect(envelope)
    }
    let bassFrom = bassLevel(midi)
    let bassTarget = bassFrom
    let cutoffFrom = padProfile ? padProfile.cutoff : Math.max(650, frequency * 2.4)
    let cutoffTarget = cutoffFrom
    if (bassMix) {
      bassMix.gain.value = bassFrom
      bassMix.gain.setValueAtTime(bassFrom, now)
    }
    const oscillators = partials.map(({ oscillator }) => oscillator)
    if (padSaw) oscillators.push(padSaw)
    if (bass) oscillators.push(bass)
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
    let glideTimeConstant = 0
    const glideProgress = (at: number) => {
      if (at >= glideEnd) return 1
      const elapsed = Math.max(0, at - glideStart)
      return glideTimeConstant > 0 ? -Math.expm1(-elapsed / glideTimeConstant) : elapsed / (glideEnd - glideStart)
    }
    const detuneAt = (at: number) => glideFrom + (glideTarget - glideFrom) * glideProgress(at)
    const applyPadSculpt = (targetMidi: number, at: number, tau = 0.025) => {
      if (!isPad || morphValue === undefined) return
      const levels = padHarmonicLevels(targetMidi, morphValue, timbre)
      for (let i = 0; i < partials.length; i++) partials[i].gain.gain.setTargetAtTime(levels[i], at, tau)
      const profile = padFilterProfile(targetMidi, morphValue, motionValue, timbre)
      if (filter) {
        cutoffFrom = cutoffTarget = profile.cutoff
        filter.frequency.setTargetAtTime(profile.cutoff, at, tau)
        filter.Q.setTargetAtTime(profile.q, at, tau)
      }
      if (padSawGain) padSawGain.gain.setTargetAtTime(profile.sawGain, at, tau)
      expression.gain.setTargetAtTime(Math.min(1.25, voiceLevel * profile.motionLift), at, tau)
    }
    const voice: Voice = {
      id: referenceId, oddBus,
      get midi() { return midi + glideTarget / 100 },
      get glideEnd() { return glideEnd },
      get glideTimeConstant() { return glideTimeConstant },
      get stopAt() { return stopAt },
      get level() { return voiceLevel },
      get morph() { return morphValue },
      setMorph: value => {
        if (!isPad) return
        morphValue = normalizeMorph(value)
        applyPadSculpt(voice.midi, this.context.currentTime, 0.025)
      },
      setMotion: value => {
        if (!isPad) return
        motionValue = normalizeMorph(value)
        applyPadSculpt(voice.midi, this.context.currentTime, 0.04)
      },
      setLevel: value => {
        voiceLevel = Math.max(0, Math.min(1, value))
        const lift = isPad && morphValue !== undefined
          ? padFilterProfile(voice.midi, morphValue, motionValue, timbre).motionLift : 1
        expression.gain.setTargetAtTime(Math.min(1.25, voiceLevel * lift), this.context.currentTime, volumeSmoothing)
      },
      pitchAt: at => midi + detuneAt(at) / 100,
      soundsAt: at => at >= now && at < stopAt,
      reportReference: silenceAt => {
        if (!this.setReferenceFrequency || (!this.audible && silenceAt === undefined)) return
        this.setReferenceFrequency(midiToHz(midi + glideFrom / 100), {
          id: referenceId, ...(activeSustain && { activeSustain }), at: glideStart, targetHz: midiToHz(midi + glideTarget / 100),
          glideEnd, stopAt: Math.min(stopAt, silenceAt ?? Infinity),
        })
      },
      glideTo: (target, durationSec, timeConstant = 0) => {
        const at = this.context.currentTime
        const ramping = glideTimeConstant === 0 && at > glideStart && at <= glideEnd
        const progress = glideProgress(at)
        const targetHz = midiToHz(target)
        if (isPad && morphValue !== undefined) {
          applyPadSculpt(target, at, 0.025)
        }
        bassFrom += (bassTarget - bassFrom) * progress
        bassTarget = bassLevel(target)
        registerFrom += (registerTarget - registerFrom) * progress
        registerTarget = registerLevel(target)
        cutoffFrom += (cutoffTarget - cutoffFrom) * progress
        cutoffTarget = isPad && morphValue !== undefined
          ? padFilterProfile(target, morphValue, motionValue, timbre).cutoff
          : Math.max(650, targetHz * 2.4)
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        glideTimeConstant = timeConstant
        const retarget = (param: AudioParam, from: number, to: number) => {
          holdAutomation(param, at, from, ramping)
          if (timeConstant > 0) {
            param.setTargetAtTime(to, at, timeConstant)
            param.setValueAtTime(to, glideEnd)
          } else {
            param.linearRampToValueAtTime(to, glideEnd)
          }
        }
        if (bassMix) retarget(bassMix.gain, bassFrom, bassTarget)
        retarget(registerGain.gain, registerFrom, registerTarget)
        if (filter && !isPad) retarget(filter.frequency, cutoffFrom, cutoffTarget)
        for (const oscillator of oscillators) retarget(oscillator.detune, glideFrom, glideTarget)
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
      padSawGain?.disconnect()
      bassMix?.disconnect()
      oddBus?.disconnect()
      evenBus?.disconnect()
      envelope.disconnect()
      releaseGate.disconnect()
      registerGain.disconnect()
      expression.disconnect()
      filter?.disconnect()
      this.transient.delete(voice)
      if (this.drone?.voice === voice) this.drone = undefined
    }
    voice.reportReference()
    return voice
  }
}
