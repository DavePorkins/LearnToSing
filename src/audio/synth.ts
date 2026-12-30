import { midiToHz } from './pitchMath'
import { normalizeMorph, padFilterProfile, padHarmonicLevels, padPartialMultipliers } from './padTimbre'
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
  softPad: [0.92, 0.05, 0.12, 0.01],
  warmPiano: [0.84, 0.30, 0.11, 0.035],
  organ: [0.64, 0.44, 0.30, 0.22],
} satisfies Record<Timbre, number[]>

const voiceLevels = { sine: 0.46, warmPiano: 0.48, softPad: 0.46, organ: 0.36 } satisfies Record<Timbre, number>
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
  // Roll off 3.4 dB per octave above C4, with a ceiling of 8.5 dB of attenuation.
  const attenuation = Math.min(8.5, Math.max(0, (midi - 60) * 3.4 / 12))
  return 10 ** (-attenuation / 20)
}

/** Synthesize a velvety 0.42s wooden soundboard / studio room impulse (zero comb resonance). */
function buildStudioImpulse(context: AudioContext): AudioBuffer {
  const rate = context.sampleRate || 48000
  const length = Math.round(rate * 0.42)
  const buffer = context.createBuffer(2, length, rate)
  let seed = 0x51a7c3
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 0xffffffff) * 2 - 1
  }
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      // Gentle pre-delay swell into smooth exponential studio decay + progressive high-frequency damping.
      const env = Math.min(1, i / (rate * 0.006)) * Math.exp(-t * 5.8)
      const alpha = 0.24 - 0.16 * t
      lp += alpha * (nextRand() - lp)
      data[i] = lp * env * 0.9
    }
  }
  return buffer
}

/** Synthesize a subtle 22ms felt-hammer wooden strike impulse for realistic acoustic piano attack. */
function buildHammerBuffer(context: AudioContext): AudioBuffer {
  const rate = context.sampleRate || 48000
  const length = Math.round(rate * 0.022)
  const buffer = context.createBuffer(1, length, rate)
  const data = buffer.getChannelData(0)
  let seed = 0x2b7e15
  let lp = 0
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const white = (seed / 0xffffffff) * 2 - 1
    lp += 0.32 * (white - lp)
    const t = i / length
    const thump = Math.sin(Math.PI * Math.min(1, t * 2.4)) * Math.exp(-t * 6.5)
    data[i] = (lp * 0.72 + thump * 0.55) * Math.exp(-t * 5.2)
  }
  return buffer
}

export class ReferenceSynth {
  private readonly output: GainNode
  private readonly reverbSend?: GainNode
  private readonly hammerBuffer?: AudioBuffer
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
    // Warm 2nd & 3rd bass harmonics (trimmed 4th/5th prevents rattle on low chords).
    this.bassHarmonics = context.createPeriodicWave(new Float32Array(6),
      new Float32Array([0, 0, 0.52, 0.41, 0.06, 0.01]), { disableNormalization: true })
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

    // Optional studio soundboard convolution + felt-hammer buffer (active in all real browsers; safely skipped in minimal mock contexts).
    if (typeof context.createConvolver === 'function' && typeof context.createBuffer === 'function'
      && typeof context.createBufferSource === 'function') {
      const convolver = context.createConvolver()
      convolver.buffer = buildStudioImpulse(context)
      const reverbSend = context.createGain()
      reverbSend.gain.value = 0.18
      reverbSend.connect(convolver).connect(this.output)
      this.reverbSend = reverbSend
      this.hammerBuffer = buildHammerBuffer(context)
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
    const attackTime = attack ?? (isPad
      ? (timbre === 'softPad' ? 0.18 : timbre === 'organ' ? 0.010 : timbre === 'warmPiano' ? 0.005 : 0.022)
      : activeSustain ? 0.04 : timbre === 'softPad' ? 0.18 : timbre === 'organ' ? 0.010 : timbre === 'warmPiano' ? 0.005 : minRamp)
    const amplitude = isPad ? voiceLevels[timbre] * 0.82 : activeSustain ? 0.48 : voiceLevels[timbre]
    const piano = !isPad && !activeSustain && timbre === 'warmPiano'
    const pianoDecay = piano && !sustained
    const envelope = this.context.createGain()
    envelope.gain.value = 0
    envelope.gain.setValueAtTime(0, now)
    // Short silence cushion keeps the ramp starting strictly at 0 even under audio-thread jitter.
    const rampStart = now + Math.min(0.004, attackTime * 0.35)
    envelope.gain.setValueAtTime(0, rampStart)
    if (timbre === 'warmPiano' && !activeSustain && !attack) {
      // Authentic struck-string grand piano strike peak -> lush singing decay -> warm audible sustain.
      envelope.gain.linearRampToValueAtTime(amplitude * 1.28, now + attackTime)
      if (pianoDecay) {
        envelope.gain.exponentialRampToValueAtTime(0.018, now + attackTime + 1.65)
      } else {
        envelope.gain.setTargetAtTime(amplitude * 0.68, now + attackTime, 0.32)
      }
    } else {
      envelope.gain.linearRampToValueAtTime(amplitude, now + attackTime)
      if (pianoDecay) envelope.gain.exponentialRampToValueAtTime(0.018, now + attackTime + 1.65)
    }
    const padProfile = isPad ? padFilterProfile(midi, morphValue!, motionValue, timbre) : undefined
    const filter = isPad
      ? this.context.createBiquadFilter()
      : !activeSustain && (timbre === 'softPad' || timbre === 'warmPiano') ? this.context.createBiquadFilter() : undefined
    if (filter) {
      filter.type = 'lowpass'
      if (padProfile) {
        filter.frequency.value = padProfile.cutoff
        filter.Q.value = padProfile.q
      } else if (timbre === 'warmPiano') {
        // Real struck piano string opens bright on impact (~7.5x f0) then mellows to warm wood (~2.2x f0).
        const bright = Math.min(7200, Math.max(1600, frequency * 7.5))
        const warm = Math.min(2800, Math.max(680, frequency * 2.2))
        filter.frequency.value = bright
        filter.frequency.setValueAtTime(bright, now)
        filter.frequency.setTargetAtTime(warm, now + 0.008, 0.34)
        filter.Q.value = 0.55
      } else {
        filter.frequency.value = Math.max(650, frequency * 2.4)
        filter.Q.value = 0.4
      }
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
    // Route acoustic instruments gently into the studio soundboard reverb; keep pure sine 100% dry!
    if (this.reverbSend && timbre !== 'sine' && !activeSustain) {
      expression.connect(this.reverbSend)
    }
    // Tactile felt-hammer strike + bell-like Rhodes tine shimmer on Piano notes (natural acoustic warmth).
    if (this.hammerBuffer && timbre === 'warmPiano' && !activeSustain && !attack) {
      const hammer = this.context.createBufferSource()
      hammer.buffer = this.hammerBuffer
      const hammerFilter = this.context.createBiquadFilter()
      hammerFilter.type = 'bandpass'
      hammerFilter.frequency.value = Math.max(360, Math.min(3400, frequency * 2.6))
      hammerFilter.Q.value = 1.0
      const hammerGain = this.context.createGain()
      hammerGain.gain.value = 0.22 * voiceLevel * registerFrom
      hammer.connect(hammerFilter).connect(hammerGain).connect(this.output)
      if (this.reverbSend) hammerGain.connect(this.reverbSend)
      hammer.onended = () => { hammer.disconnect(); hammerFilter.disconnect(); hammerGain.disconnect() }
      hammer.start(now)
    }
    // Subtle lush bowed-string ensemble warmth exclusively on softPad (makes Pad sound like real strings/choir!).
    const ensemble: OscillatorNode[] = []
    if (this.reverbSend && timbre === 'softPad' && !activeSustain) {
      for (const cents of [-4.5, 4.5]) {
        const osc = this.context.createOscillator()
        const g = this.context.createGain()
        osc.frequency.value = frequency
        osc.detune.setValueAtTime(cents, now)
        g.gain.value = 0.24
        osc.connect(g).connect(filter ?? envelope)
        osc.start(now)
        ensemble.push(osc)
      }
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
      // Exact harmonic multiples prevent artificial beating ("Wummern") against the bass oscillator.
      oscillator.frequency.value = frequency * (padMults ? padMults[i] : i + 1)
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
    for (const osc of ensemble) oscillators.push(osc)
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
      release: (at = this.context.currentTime, fade = timbre === 'sine' ? minRelease : timbre === 'softPad' ? 0.22 : timbreFade) => {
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
