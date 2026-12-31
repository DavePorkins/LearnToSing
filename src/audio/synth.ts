import { midiToHz } from './pitchMath'
import { normalizeMorph, padFilterProfile, padHarmonicLevels, padPartialMultipliers } from './padTimbre'
import { PianoSampleBank, pianoSustainLoopStartSec } from './pianoSampler'
import { probeSettleSec, type AcousticProbe, type ReferenceAutomation } from './pitchProtocol'

export const timbres = ['warmPiano', 'softPad', 'organ', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly oddBus?: GainNode
  readonly sampleRootMidi?: number
  readonly id: number
  readonly glideEnd: number
  readonly glideTimeConstant: number
  readonly stopAt: number
  readonly level: number
  readonly morph?: number
  setMorph(morph: number): void
  setMotion(motion: number): void
  setTension?(offsetSemitones: number): void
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
  softPad: [0.56, 0.34, 0.34, 0.11],
  warmPiano: [0.84, 0.28, 0.09, 0.025],
  organ: [0.62, 0.26, 0.20],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.64, warmPiano: 0.66, softPad: 0.62, organ: 0.56 } satisfies Record<Timbre, number>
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
  // Smooth bass reinforcement for small speakers without an abrupt cliff at F#3.
  const t = Math.max(0, Math.min(1, (54 - midi) / 18))
  return 0.85 * (t ** 0.85)
}

function registerLevel(midi: number) {
  // Roll off 3.4 dB/oct above C4 (max -8.5 dB) + clean gentle +2.4 dB bass lift below G3
  // without ever pushing <100 Hz notes into limiter distortion/vibration!
  const trebleCut = Math.min(8.5, Math.max(0, (midi - 60) * 3.4 / 12))
  const bassLift = Math.min(2.4, Math.max(0, (55 - midi) * 1.4 / 12))
  return 10 ** ((bassLift - trebleCut) / 20)
}

/** Synthesize a velvety wooden soundboard / studio room or lush concert-hall impulse. */
function buildStudioImpulse(context: AudioContext, durationSec = 0.58, decayRate = 4.9, brightness = 0.26): AudioBuffer {
  const rate = context.sampleRate || 48000
  const length = Math.round(rate * durationSec)
  const buffer = context.createBuffer(2, length, rate)
  let seed = 0x51a7c3 ^ Math.round(durationSec * 1000)
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 0xffffffff) * 2 - 1
  }
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      // Gentle pre-delay swell into smooth exponential hall decay + progressive high-frequency damping.
      const env = Math.min(1, i / (rate * 0.010)) * Math.exp(-t * decayRate)
      const alpha = brightness - (brightness * 0.65) * t
      lp += alpha * (nextRand() - lp)
      data[i] = lp * env * 0.92
    }
  }
  return buffer
}

/**
 * Expressive guitar-like "elastic string bend & warm tube overdrive" when sliding a finger
 * away from a piano note's center toward the neighboring key:
 * - Dead-center (±0.08 st): 100% pure untouched Yamaha C5 (0 ct, 0% drive, full dry).
 * - Stretching toward ±0.68 st: smooth guitar string bend (up to ±44 ct) + clearly audible
 *   warm tube overdrive bloom (up to 92% drive) with gentle dry ducking so loudness stays balanced.
 */
export function pianoTensionForOffset(offsetSemitones: number): { detuneCents: number; driveMix: number; dryGain: number } {
  const abs = Math.abs(offsetSemitones)
  if (!Number.isFinite(abs) || abs <= 0.08) return { detuneCents: 0, driveMix: 0, dryGain: 1 }
  const norm = Math.min(1, (abs - 0.08) / 0.60)
  const curve = norm ** 1.35
  return {
    detuneCents: Math.sign(offsetSemitones) * curve * 44,
    driveMix: curve * 0.92,
    dryGain: 1 - curve * 0.32,
  }
}

function buildWarmDriveCurve(size = 513) {
  const curve = new Float32Array(size)
  const norm = Math.tanh(6.2 + 0.35)
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1
    // Asymmetric guitar-tube saturation adds warm even + odd harmonics without harsh digital fizz.
    curve[i] = Math.tanh(6.2 * x + 0.35 * x * x) / norm
  }
  return curve
}

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly reverbSend?: GainNode
  private readonly hallSend?: GainNode
  private readonly warmDriveSend?: GainNode
  private readonly pianoBank: PianoSampleBank
  private readonly bassHarmonics: PeriodicWave
  private readonly padWave: PeriodicWave
  private readonly organWave: PeriodicWave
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
    // Warm 2nd & 3rd bass harmonics (trimmed 4th/5th prevents rattle on low chords).
    this.bassHarmonics = context.createPeriodicWave(new Float32Array(6),
      new Float32Array([0, 0, 0.52, 0.41, 0.06, 0.01]), { disableNormalization: true })
    // Warm velvety cello/choir pad waveform (silky harmonic rolloff — zero harsh sawtooth buzz!).
    this.padWave = context.createPeriodicWave(new Float32Array(9),
      new Float32Array([0, 1.0, 0.42, 0.22, 0.12, 0.065, 0.035, 0.018, 0.008]))
    // Noble cathedral pipe-organ drawbars (warm 8'/4'/2 2/3'/2' principal & flute blend, no shrill screech).
    this.organWave = context.createPeriodicWave(new Float32Array(9),
      new Float32Array([0, 0.85, 0.52, 0.28, 0.30, 0.09, 0.11, 0.015, 0.07]))
    const limiter = context.createDynamicsCompressor()
    // Transparent safety ceiling only — never squash single notes or low bass cycles into a "motor" buzz!
    limiter.threshold.value = -1
    limiter.knee.value = 6
    limiter.ratio.value = 4
    limiter.attack.value = 0.004
    limiter.release.value = 0.18
    const headroom = context.createGain()
    headroom.gain.value = 0.86
    this.output.connect(rumbleFilter).connect(limiter).connect(headroom).connect(destination)

    // Studio recital-room soundboard reverb (Piano) + lush 1.15 s stereo cathedral hall (Strings Pad & Pipe Organ).
    if (typeof context.createConvolver === 'function' && typeof context.createBuffer === 'function'
      && typeof context.createBufferSource === 'function') {
      const convolver = context.createConvolver()
      convolver.buffer = buildStudioImpulse(context, 0.58, 4.9, 0.26)
      const reverbSend = context.createGain()
      reverbSend.gain.value = 0.14
      reverbSend.connect(convolver).connect(this.output)
      this.reverbSend = reverbSend

      const hallConvolver = context.createConvolver()
      hallConvolver.buffer = buildStudioImpulse(context, 1.15, 4.2, 0.30)
      const hallSend = context.createGain()
      hallSend.gain.value = 0.34
      hallSend.connect(hallConvolver).connect(this.output)
      this.hallSend = hallSend
    }
    if (typeof context.createWaveShaper === 'function') {
      const driveSend = context.createGain()
      driveSend.gain.value = 1.65
      const preHp = context.createBiquadFilter()
      preHp.type = 'highpass'
      preHp.frequency.value = 140
      preHp.Q.value = 0.7
      const shaper = context.createWaveShaper()
      shaper.curve = buildWarmDriveCurve()
      shaper.oversample = '2x'
      const presence = context.createBiquadFilter()
      presence.type = 'peaking'
      presence.frequency.value = 1350
      presence.Q.value = 0.85
      presence.gain.value = 3.5
      const warmth = context.createBiquadFilter()
      warmth.type = 'lowpass'
      warmth.frequency.value = 3900
      warmth.Q.value = 0.65
      const postGain = context.createGain()
      postGain.gain.value = 0.72
      driveSend.connect(preHp).connect(shaper).connect(presence).connect(warmth).connect(postGain).connect(this.output)
      this.warmDriveSend = driveSend
    }
    this.pianoBank = new PianoSampleBank(context)
    this.pianoBank.ensureLoaded()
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

  playNote(midi: number, durationSec: number, timbre = this.timbre, channel?: ReferenceChannel, level = 1) {
    const start = this.context.currentTime
    if (channel) {
      this.playCue(midi, durationSec, channel, timbre)
      return start
    }
    const voice = this.createVoice(midi, timbre, false, undefined, false, level)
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
    const releaseAt = this.context.currentTime + (this.timbre === 'warmPiano' ? 0.26 : 0)
    this.voices.set(id, { voice, releaseAt, sustained })
  }

  /** Retarget a pressed voice without restarting its envelope or changing its ID. */
  updateVoicePitch(id: string, midi: number) {
    const pressed = this.voices.get(id)
    const voice = pressed?.voice
    if (!voice || !Number.isFinite(midi) || voice.midi === midi) return
    // Expressive guitar-like piano string bend + clean glissando: pushing away from note center bends
    // the string & blooms into warm tube overdrive, then cleanly strikes the next Yamaha C5 key at ±0.68 st!
    if (voice.sampleRootMidi !== undefined) {
      const currentKey = Math.round(voice.midi)
      const targetKey = Math.round(midi)
      const offset = midi - currentKey
      if (targetKey !== currentKey && Math.abs(offset) >= 0.68) {
        const replacement = this.createSampledPianoVoice(targetKey, pressed.sustained, voice.level, voice.morph, 0, 0.010)
        if (replacement) {
          voice.setTension?.(0)
          this.transient.add(voice)
          // Lush 0.95 s grand-piano sustain tail lets glissando notes bloom warmly into each other!
          voice.release(this.context.currentTime, 0.95)
          pressed.voice = replacement
        }
      } else {
        voice.setTension?.(offset)
      }
      return
    }
    voice.glideTo(midi, pitchSettle, pitchSmoothing)
  }

  /** Apply expressive guitar-like string bend & warm overdrive to a pressed piano voice (e.g. keyboard swipe). */
  updateVoiceTension(id: string, offsetSemitones: number) {
    if (Number.isFinite(offsetSemitones)) this.voices.get(id)?.voice.setTension?.(offsetSemitones)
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

  private createSampledPianoVoice(
    midi: number, sustained: boolean, level: number, morph?: number, startOffsetSec = 0, attackSec = 0.006,
  ): Voice | undefined {
    if (typeof this.context.createBufferSource !== 'function') return undefined
    const sample = this.pianoBank.pick(midi)
    if (!sample) return undefined
    const now = this.context.currentTime
    const referenceId = ++this.nextReferenceId
    const useLoop = sustained && Boolean(sample.sustainBuffer)
    const buffer = useLoop ? sample.sustainBuffer! : sample.buffer
    const source = this.context.createBufferSource()
    source.buffer = buffer
    const baseRate = 2 ** ((midi - sample.rootMidi) / 12)
    source.playbackRate.value = baseRate
    if (useLoop) {
      source.loop = true
      source.loopStart = sample.loopStartSec ?? pianoSustainLoopStartSec
      source.loopEnd = buffer.duration
    }
    const envelope = this.context.createGain()
    // Gentle register balance for real grand piano samples: lift warm bass below C3 (+3 dB) for phone speakers
    // and gently tame piercing extremes above C6 (-2.5 dB).
    const bassLiftDb = Math.min(3.0, Math.max(0, (48 - midi) * 1.5 / 12))
    const trebleTrimDb = Math.min(2.5, Math.max(0, (midi - 84) * 1.5 / 12))
    const samplePeak = 1.18 * (10 ** ((bassLiftDb - trebleTrimDb) / 20))
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(samplePeak, now + Math.max(0.006, attackSec))
    const releaseGate = this.context.createGain()
    releaseGate.gain.value = 1
    const expression = this.context.createGain()
    let voiceLevel = Math.max(0, Math.min(1, level))
    expression.gain.value = voiceLevel
    const dryTap = this.context.createGain()
    dryTap.gain.value = 1
    source.connect(envelope).connect(releaseGate).connect(expression)
    expression.connect(dryTap).connect(this.output)
    if (this.reverbSend) expression.connect(this.reverbSend)
    const driveTap = this.warmDriveSend ? this.context.createGain() : undefined
    if (driveTap && this.warmDriveSend) {
      driveTap.gain.value = 0
      expression.connect(driveTap).connect(this.warmDriveSend)
    }
    source.start(now, Math.min(startOffsetSec, Math.max(0, buffer.duration - 0.1)))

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

    const voice: Voice = {
      id: referenceId,
      sampleRootMidi: sample.rootMidi,
      get midi() { return midi + glideTarget / 100 },
      get glideEnd() { return glideEnd },
      get glideTimeConstant() { return glideTimeConstant },
      get stopAt() { return stopAt },
      get level() { return voiceLevel },
      get morph() { return morph },
      setMorph: () => {},
      setMotion: () => {},
      setTension: offsetSemitones => {
        const { detuneCents, driveMix, dryGain } = pianoTensionForOffset(offsetSemitones)
        const at = this.context.currentTime
        source.detune.setTargetAtTime(detuneCents, at, 0.016)
        dryTap.gain.setTargetAtTime(dryGain, at, 0.018)
        driveTap?.gain.setTargetAtTime(driveMix, at, 0.016)
      },
      setLevel: value => {
        voiceLevel = Math.max(0, Math.min(1, value))
        expression.gain.setTargetAtTime(voiceLevel, this.context.currentTime, volumeSmoothing)
      },
      pitchAt: at => midi + detuneAt(at) / 100,
      soundsAt: at => at >= now && at < stopAt,
      reportReference: silenceAt => {
        if (!this.setReferenceFrequency || (!this.audible && silenceAt === undefined)) return
        this.setReferenceFrequency(midiToHz(midi + glideFrom / 100), {
          id: referenceId, at: glideStart, targetHz: midiToHz(midi + glideTarget / 100),
          glideEnd, stopAt: Math.min(stopAt, silenceAt ?? Infinity),
        })
      },
      glideTo: (target, durationSec, timeConstant = 0) => {
        const at = this.context.currentTime
        const ramping = glideTimeConstant === 0 && at > glideStart && at <= glideEnd
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        glideTimeConstant = timeConstant
        holdAutomation(source.detune, at, glideFrom, ramping)
        if (timeConstant > 0) {
          source.detune.setTargetAtTime(glideTarget, at, timeConstant)
          source.detune.setValueAtTime(glideTarget, glideEnd)
        } else {
          source.detune.linearRampToValueAtTime(glideTarget, glideEnd)
        }
        voice.reportReference()
      },
      release: (at = this.context.currentTime, fade = 0.95) => {
        const dur = Math.max(minRelease, fade)
        const end = at + dur
        if (end + stopPadding >= stopAt) return
        const ramping = at > releaseAt
        const previousEnd = stopAt - stopPadding
        releaseLevel = ramping ? releaseLevel * (previousEnd - at) / (previousEnd - releaseAt) : 1
        holdAutomation(releaseGate.gain, at, releaseLevel, ramping)
        releaseAt = at
        stopAt = end + stopPadding
        // Natural acoustic grand-piano string decay curve (smooth exponential feel, never an abrupt chop).
        if (dur >= 0.20) {
          releaseGate.gain.linearRampToValueAtTime(releaseLevel * 0.34, at + dur * 0.35)
        }
        releaseGate.gain.linearRampToValueAtTime(0, end)
        try { source.stop(stopAt) } catch { /* already stopped */ }
        voice.reportReference()
      },
    }
    source.onended = () => {
      source.disconnect()
      envelope.disconnect()
      releaseGate.disconnect()
      expression.disconnect()
      dryTap.disconnect()
      driveTap?.disconnect()
      this.transient.delete(voice)
      if (this.drone?.voice === voice) this.drone = undefined
    }
    voice.reportReference()
    return voice
  }

  private createVoice(midi: number, timbre: Timbre, sustained = false, attack?: number, activeSustain = false, level = 1, morph?: number): Voice {
    // Use real Yamaha C5 Salamander Grand Piano recordings whenever loaded & not in active speaker probe mode!
    if (timbre === 'warmPiano' && !activeSustain) {
      const sampled = this.createSampledPianoVoice(midi, sustained, level, morph)
      if (sampled) return sampled
    }
    const now = this.context.currentTime
    const referenceId = ++this.nextReferenceId
    const frequency = midiToHz(midi)
    const isPad = morph !== undefined
    let morphValue = isPad ? normalizeMorph(morph!) : undefined
    let motionValue = 0
    const attackTime = attack ?? (isPad
      ? (timbre === 'softPad' ? 0.24 : timbre === 'organ' ? 0.018 : timbre === 'warmPiano' ? 0.010 : 0.022)
      : activeSustain ? 0.04 : timbre === 'softPad' ? 0.24 : timbre === 'organ' ? 0.018 : timbre === 'warmPiano' ? 0.010 : minRamp)
    const amplitude = isPad ? voiceLevels[timbre] * 0.82 : activeSustain ? 0.48 : voiceLevels[timbre]
    const piano = !isPad && !activeSustain && timbre === 'warmPiano'
    const pianoDecay = piano && !sustained
    const envelope = this.context.createGain()
    envelope.gain.value = 0
    envelope.gain.setValueAtTime(0, now)
    // Short silence cushion keeps the ramp starting strictly at 0 even under audio-thread jitter.
    const rampStart = now + Math.min(0.005, attackTime * 0.35)
    envelope.gain.setValueAtTime(0, rampStart)
    if (timbre === 'warmPiano' && !activeSustain && !attack) {
      // Smooth warm piano bloom into singing sustain — zero percussive crackle or speaker rattle.
      envelope.gain.linearRampToValueAtTime(amplitude * 1.15, now + attackTime)
      if (pianoDecay) {
        envelope.gain.exponentialRampToValueAtTime(0.018, now + attackTime + 2.2)
      } else {
        envelope.gain.setTargetAtTime(amplitude * 0.88, now + attackTime, 0.45)
      }
    } else {
      envelope.gain.linearRampToValueAtTime(amplitude, now + attackTime)
      if (pianoDecay) envelope.gain.exponentialRampToValueAtTime(0.018, now + attackTime + 1.65)
    }
    const padProfile = isPad ? padFilterProfile(midi, morphValue!, motionValue, timbre) : undefined
    const filter = isPad
      ? this.context.createBiquadFilter()
      : !activeSustain && timbre === 'softPad' ? this.context.createBiquadFilter() : undefined
    if (filter) {
      filter.type = 'lowpass'
      filter.frequency.value = padProfile ? padProfile.cutoff : Math.min(3400, Math.max(650, frequency * 2.4))
      filter.Q.value = padProfile ? padProfile.q : 0.62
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
    // Route Strings Pad & Cathedral Organ into the lush 1.15 s stereo hall; Piano into recital room; keep Sine 100% dry!
    if (!activeSustain) {
      if ((timbre === 'softPad' || timbre === 'organ') && this.hallSend) expression.connect(this.hallSend)
      else if (timbre === 'warmPiano' && this.reverbSend) expression.connect(this.reverbSend)
    }

    const oddBus = activeSustain ? this.context.createGain() : undefined
    const evenBus = activeSustain ? this.context.createGain() : undefined
    oddBus?.connect(envelope)
    evenBus?.connect(envelope)
    const spectrum = isPad ? padHarmonicLevels(midi, morphValue!, timbre) : activeSustain ? [0.78, 0.30, 0.11, 0.04] : harmonics[timbre]
    const padMults = isPad ? padPartialMultipliers[timbre] : undefined
    const partials = spectrum.map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      if (!isPad && !activeSustain && timbre === 'softPad') {
        // Silky warm string/choir chorus: center + gentle ±5.0 ct warmth + soft airy octave shimmer.
        const ratios = [1, 2 ** (-5.0 / 1200), 2 ** (5.0 / 1200), 2 * (2 ** (2.5 / 1200))]
        oscillator.frequency.value = frequency * (ratios[i] ?? (i + 1))
        if (i < 3) oscillator.setPeriodicWave(this.padWave)
      } else if (!isPad && !activeSustain && timbre === 'organ') {
        // Warm cathedral pipe organ: Principal+Flute chest + subtle Voix Céleste (+3.5 ct) + 16' Bourdon sub-rank.
        const subRatio = midi >= 48 ? 0.5 : 2
        const ratios = [1, 2 ** (3.5 / 1200), subRatio]
        oscillator.frequency.value = frequency * (ratios[i] ?? (i + 1))
        if (i < 2) oscillator.setPeriodicWave(this.organWave)
      } else {
        // Exact harmonic multiples prevent artificial beating ("Wummern") against the bass oscillator.
        oscillator.frequency.value = frequency * (padMults ? padMults[i] : i + 1)
      }
      if (isPad && timbre === 'warmPiano' && i > 0) {
        const bloom = Math.min(1, amplitude * 1.55 + 0.04 / i)
        gain.gain.value = bloom
        gain.gain.setValueAtTime(bloom, now)
        gain.gain.setTargetAtTime(amplitude, now + 0.012, 0.14)
      } else {
        gain.gain.value = amplitude
        if (pianoDecay && i > 0) gain.gain.setTargetAtTime(amplitude * 0.22, now, 0.22 / i)
      }
      oscillator.connect(gain).connect((i % 2 ? evenBus : oddBus) ?? filter ?? envelope)
      return { oscillator, gain }
    })
    const bass = isPad || activeSustain ? undefined : this.context.createOscillator()
    const bassMix = bass ? this.context.createGain() : undefined
    if (bass && bassMix) {
      bass.frequency.value = frequency
      bass.setPeriodicWave(this.bassHarmonics)
      // Connect directly to envelope (no sweeping filter phase shift!) so bass below F3 stays loud & 100% phase-locked!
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
      expression.gain.setTargetAtTime(Math.min(1.12, voiceLevel * profile.motionLift), at, tau)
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
          : Math.min(3400, Math.max(650, targetHz * 2.4))
        glideFrom = detuneAt(at)
        glideTarget = (target - midi) * 100
        glideStart = at
        glideEnd = at + Math.max(minRamp, durationSec)
        glideTimeConstant = timeConstant
        const retarget = (param: AudioParam, from: number, to: number, smoothOnly = false) => {
          if (smoothOnly && timeConstant > 0) {
            // Avoid 60 Hz setValueAtTime zipper-noise clicks on gain & filter params during continuous finger slides!
            param.setTargetAtTime(to, at, 0.028)
            return
          }
          holdAutomation(param, at, from, ramping)
          if (timeConstant > 0) {
            param.setTargetAtTime(to, at, timeConstant)
            param.setValueAtTime(to, glideEnd)
          } else {
            param.linearRampToValueAtTime(to, glideEnd)
          }
        }
        if (bassMix) retarget(bassMix.gain, bassFrom, bassTarget, true)
        retarget(registerGain.gain, registerFrom, registerTarget, true)
        if (filter && !isPad) retarget(filter.frequency, cutoffFrom, cutoffTarget, true)
        for (const oscillator of oscillators) retarget(oscillator.detune, glideFrom, glideTarget, false)
        voice.reportReference()
      },
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? minRelease : timbre === 'softPad' ? 0.78 : timbre === 'organ' ? 0.18 : timbreFade) => {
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
