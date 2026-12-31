import { renderOudString } from './oud'
import { midiToHz } from './pitchMath'
import { normalizeMorph, padFilterProfile, padHarmonicLevels, padPartialMultipliers } from './padTimbre'
import { PianoSampleBank, pianoSustainLoop } from './pianoSampler'
import { probeSettleSec, type AcousticProbe, type ReferenceAutomation } from './pitchProtocol'

export const timbres = ['warmPiano', 'softPad', 'organ', 'oud', 'sine'] as const
export type Timbre = typeof timbres[number]

interface Voice {
  readonly midi: number
  readonly oddBus?: GainNode
  readonly timbre: Timbre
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
  timbre?: Timbre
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
  softPad: [0.62, 0.31, 0.26, 0.055],
  warmPiano: [0.84, 0.28, 0.09, 0.025],
  organ: [0.62, 0.26, 0.20],
  oud: [0.67, 0.34, 0.19, 0.14, 0.07, 0.035],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.64, warmPiano: 0.66, softPad: 0.62, organ: 0.56, oud: 0.70 } satisfies Record<Timbre, number>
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

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly reverbSend?: GainNode
  private readonly hallSend?: GainNode
  private readonly pianoBank: PianoSampleBank
  private readonly pianoLoops = new WeakMap<AudioBuffer, ReturnType<typeof pianoSustainLoop>>()
  private readonly bassHarmonics: PeriodicWave
  private readonly oudBuffers = new Map<number, AudioBuffer>()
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
      new Float32Array([0, 1, 0.27, 0.18, 0.09, 0.04, 0.018, 0.009, 0.004]))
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
    for (const pressed of this.voices.values()) {
      if (pressed.timbre === undefined) pressed.voice = this.crossfade(pressed.voice, pressed.sustained)
    }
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

  noteOn(midi: number, id = String(midi), sustained = false, level = 1, morph?: number, timbre?: Timbre) {
    this.noteOff(midi, id)
    const instrument = timbre ?? this.timbre
    const voice = this.createVoice(midi, instrument, sustained, undefined, false, level, morph)
    const releaseAt = this.context.currentTime + (instrument === 'warmPiano' ? 0.075 : 0)
    this.voices.set(id, { voice, releaseAt, sustained, timbre })
  }

  updateVoicePitch(id: string, midi: number) {
    const pressed = this.voices.get(id)
    if (!pressed || !Number.isFinite(midi)) return
    pressed.voice = this.retargetPitch(pressed.voice, midi, pressed.sustained, pitchSettle, pitchSmoothing)
  }

  private retargetPitch(voice: Voice, midi: number, sustained: boolean, durationSec: number, timeConstant?: number) {
    if (voice.timbre === 'warmPiano') {
      const key = Math.round(midi)
      if (voice.midi === key) return voice
      this.transient.add(voice)
      voice.release(this.context.currentTime, timbreFade)
      return this.createVoice(key, voice.timbre, sustained, 0.012, Boolean(voice.oddBus), voice.level, voice.morph)
    }
    if (voice.midi !== midi) voice.glideTo(midi, durationSec, timeConstant)
    return voice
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

  noteOff(midi: number, id = String(midi), fade?: number) {
    const pressed = this.voices.get(id)
    if (!pressed) return
    this.transient.add(pressed.voice)
    const now = this.context.currentTime
    pressed.voice.release(fade === undefined ? Math.max(now, pressed.releaseAt) : now, fade)
    this.voices.delete(id)
  }

  startDrone(midi: number, timbre?: Timbre, channel: ReferenceChannel = 'studio', activeSustain = false) {
    if ((timbre ?? this.timbre) === 'warmPiano') midi = Math.round(midi)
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
    const voice = drone.voice = this.retargetPitch(drone.voice, midi, true, durationSec)
    if (holdSec !== undefined) {
      drone.releaseAt = Math.min(drone.releaseAt ?? Infinity, Math.max(this.context.currentTime, voice.glideEnd) + Math.max(0, holdSec))
      voice.release(drone.releaseAt)
    }
    return true
  }

  /** Transpose sustained notes without retriggering them. Pressed key IDs stay the same. */
  shiftHeldOctave(deltaSemitones: number, ids?: ReadonlySet<string>) {
    if (!Number.isFinite(deltaSemitones) || deltaSemitones === 0) return
    for (const [id, pressed] of this.voices) {
      if (ids && !ids.has(id)) continue
      pressed.voice = this.retargetPitch(pressed.voice, pressed.voice.midi + deltaSemitones, pressed.sustained, 0.04)
    }
    const drone = this.drone
    if (!ids && drone && drone.channel !== 'trainer' && drone.releaseAt === undefined) {
      drone.voice = this.retargetPitch(drone.voice, drone.voice.midi + deltaSemitones, true, 0.04)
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
    if (this.timbre !== 'warmPiano' && oldVoice.glideEnd > now) {
      voice.glideTo(oldVoice.midi, oldVoice.glideEnd - now, oldVoice.glideTimeConstant)
    }
    this.transient.add(oldVoice)
    oldVoice.release(now, timbreFade)
    return voice
  }

  private createSampledPianoVoice(
    midi: number, level: number, sustained: boolean, morph?: number, attackSec = 0.009,
  ): Voice | undefined {
    if (typeof this.context.createBufferSource !== 'function') return undefined
    const sample = this.pianoBank.pick(midi)
    if (!sample) return undefined
    const now = this.context.currentTime
    const referenceId = ++this.nextReferenceId
    if (sustained && !this.pianoLoops.has(sample.buffer)) {
      this.pianoLoops.set(sample.buffer, pianoSustainLoop(this.context, sample))
    }
    const loop = sustained ? this.pianoLoops.get(sample.buffer) : undefined
    const buffer = loop?.buffer ?? sample.buffer
    const source = this.context.createBufferSource()
    source.buffer = buffer
    if (loop) {
      source.loop = true
      source.loopStart = loop.start
      source.loopEnd = loop.end
    }
    const baseRate = 2 ** ((midi - sample.rootMidi) / 12)
    source.playbackRate.value = baseRate
    const envelope = this.context.createGain()
    // Gentle register balance for real grand piano samples: lift warm bass below C3 (+3 dB) for phone speakers
    // and gently tame piercing extremes above C6 (-2.5 dB).
    const bassLiftDb = Math.min(3.0, Math.max(0, (48 - midi) * 1.5 / 12))
    const trebleTrimDb = Math.min(2.5, Math.max(0, (midi - 84) * 1.5 / 12))
    const samplePeak = 0.88 * (10 ** ((bassLiftDb - trebleTrimDb) / 20))
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(samplePeak, now + Math.max(0.006, attackSec))
    const releaseGate = this.context.createGain()
    releaseGate.gain.value = 1
    const expression = this.context.createGain()
    let voiceLevel = Math.max(0, Math.min(1, level))
    expression.gain.value = voiceLevel
    source.connect(envelope).connect(releaseGate).connect(expression).connect(this.output)
    if (this.reverbSend) expression.connect(this.reverbSend)
    source.start(now)

    let stopAt = loop ? Infinity : now + buffer.duration / baseRate
    let releaseAt = Infinity
    let releaseLevel = 1
    const voice: Voice = {
      id: referenceId, midi, timbre: 'warmPiano', glideEnd: now, glideTimeConstant: 0,
      get stopAt() { return stopAt },
      get level() { return voiceLevel },
      get morph() { return morph },
      setMorph: () => {},
      setMotion: () => {},
      setLevel: value => {
        voiceLevel = Math.max(0, Math.min(1, value))
        expression.gain.setTargetAtTime(voiceLevel, this.context.currentTime, volumeSmoothing)
      },
      pitchAt: () => midi,
      soundsAt: at => at >= now && at < stopAt,
      reportReference: silenceAt => {
        if (!this.setReferenceFrequency || (!this.audible && silenceAt === undefined)) return
        this.setReferenceFrequency(midiToHz(midi), {
          id: referenceId, at: now, targetHz: midiToHz(midi), glideEnd: now, stopAt: Math.min(stopAt, silenceAt ?? Infinity),
        })
      },
      glideTo: () => {},
      release: (at = this.context.currentTime, fade = 0.22) => {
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
      this.transient.delete(voice)
      if (this.drone?.voice === voice) this.drone = undefined
    }
    voice.reportReference()
    return voice
  }

  private createOudSource(midi: number) {
    const root = Math.max(24, Math.min(96, Math.round(midi)))
    let buffer = this.oudBuffers.get(root)
    if (!buffer) {
      const rate = this.context.sampleRate
      const samples = renderOudString(root, rate)
      buffer = this.context.createBuffer(1, samples.length, rate)
      buffer.getChannelData(0).set(samples)
      if (this.oudBuffers.size >= 12) {
        const oldest = this.oudBuffers.keys().next()
        if (!oldest.done) this.oudBuffers.delete(oldest.value)
      }
      this.oudBuffers.set(root, buffer)
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = 2 ** ((midi - root) / 12)
    return source
  }

  private createVoice(midi: number, timbre: Timbre, sustained = false, attack?: number, activeSustain = false, level = 1, morph?: number): Voice {
    if (timbre === 'warmPiano') midi = Math.round(midi)
    const oud = timbre === 'oud' && !activeSustain && typeof this.context.createBufferSource === 'function'
    // Use real Yamaha C5 Salamander Grand Piano recordings whenever loaded & not in active speaker probe mode!
    if (timbre === 'warmPiano' && !activeSustain) {
      const sampled = this.createSampledPianoVoice(midi, level, sustained, morph, attack)
      if (sampled) return sampled
    }
    const now = this.context.currentTime
    const referenceId = ++this.nextReferenceId
    const frequency = midiToHz(midi)
    const isPad = morph !== undefined && !oud
    let morphValue = isPad ? normalizeMorph(morph!) : undefined
    let motionValue = 0
    const attackTime = attack ?? (isPad
      ? (timbre === 'softPad' ? 0.24 : timbre === 'organ' ? 0.018 : timbre === 'warmPiano' ? 0.010 : 0.022)
      : activeSustain ? 0.04 : oud ? 0.018 : timbre === 'softPad' ? 0.24 : timbre === 'organ' ? 0.018 : timbre === 'warmPiano' ? 0.010 : minRamp)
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
    // Fixed soundboard resonances sit behind the strings as their pitch slides.
    const body = oud ? this.context.createBiquadFilter() : undefined
    const wood = oud ? this.context.createBiquadFilter() : undefined
    if (body && wood) {
      body.type = wood.type = 'peaking'
      body.frequency.value = 215
      body.Q.value = 0.95
      body.gain.value = 7
      wood.frequency.value = 540
      wood.Q.value = 1.4
      wood.gain.value = 5.2
      body.connect(wood).connect(envelope)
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
      else if ((timbre === 'warmPiano' || oud) && this.reverbSend) expression.connect(this.reverbSend)
    }

    const oddBus = activeSustain ? this.context.createGain() : undefined
    const evenBus = activeSustain ? this.context.createGain() : undefined
    oddBus?.connect(envelope)
    evenBus?.connect(envelope)
    const spectrum = oud ? [] : isPad ? padHarmonicLevels(midi, morphValue!, timbre) : activeSustain ? [0.78, 0.30, 0.11, 0.04] : harmonics[timbre]
    const padMults = isPad ? padPartialMultipliers[timbre] : undefined
    const partials = spectrum.map((amplitude, i) => {
      const oscillator = this.context.createOscillator()
      const gain = this.context.createGain()
      if (!isPad && !activeSustain && timbre === 'softPad') {
        // Silky warm string/choir chorus: center + gentle ±5.0 ct warmth + soft airy octave shimmer.
        const ratios = [1, 2 ** (-3.5 / 1200), 2 ** (3.5 / 1200), 2 * (2 ** (2.5 / 1200))]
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
      oscillator.connect(gain).connect((i % 2 ? evenBus : oddBus) ?? filter ?? body ?? envelope)
      return { oscillator, gain }
    })
    const bass = isPad || activeSustain || oud ? undefined : this.context.createOscillator()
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
    const pluck = oud ? this.createOudSource(midi) : undefined
    if (pluck) {
      pluck.connect(body ?? envelope)
      pluck.start(now)
    }
    const sources = pluck ? [pluck] : oscillators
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
      id: referenceId, oddBus, timbre,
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
        for (const source of sources) retarget(source.detune, glideFrom, glideTarget, false)
        voice.reportReference()
      },
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? minRelease : timbre === 'softPad' ? 0.78 : timbre === 'organ' ? 0.18 : oud ? 0.16 : timbreFade) => {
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
        for (const source of sources) source.stop(stopAt)
        voice.reportReference()
      },
    }
    sources[0].onended = () => {
      if (pluck && stopAt > this.context.currentTime) {
        stopAt = this.context.currentTime
        voice.reportReference()
      }
      for (const source of sources) source.disconnect()
      for (const { gain } of partials) gain.disconnect()
      bassMix?.disconnect()
      oddBus?.disconnect()
      evenBus?.disconnect()
      envelope.disconnect()
      releaseGate.disconnect()
      registerGain.disconnect()
      expression.disconnect()
      filter?.disconnect()
      body?.disconnect()
      wood?.disconnect()
      this.transient.delete(voice)
      if (this.drone?.voice === voice) this.drone = undefined
    }
    voice.reportReference()
    return voice
  }
}
