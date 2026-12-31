import { audioFrameAt, audioFrameTimeMs } from './livePcm'
import pitchWorkletUrl from './worklets/pitchWorklet.ts?worker&url'
import { speakerReferenceGuardSec } from './pitchProtocol'
import type { AcousticProbe, PcmSnapshot, PitchCommand, PitchFrame, PitchMessage, ReferenceAutomation, ReferenceTone } from './pitchProtocol'

import { dbFromGain, defaultMicOptions, gainFromDb } from './micOptions'
import type { MicOptions } from './micOptions'
import { VoiceAnalyzer } from './voiceAnalysis'
import type { VoiceAnalysisFrame } from './voiceAnalysis'

export const micFftSize = 8192
const voiceAnalysisSize = 2048
export const musicModeGainBoostDb = 8

export interface RecordingInput {
  stream: MediaStream
  port: MessagePort
  sampleRate: number
}

interface MicSession extends RecordingInput {
  track: MediaStreamTrack
  source: MediaStreamAudioSourceNode
  input: GainNode
  leveler: GainNode
  gate: GainNode
  limiter: DynamicsCompressorNode
  worklet: AudioWorkletNode
  recorder: AudioWorkletNode
  analyser: AnalyserNode
  analysisBuffer: Float32Array<ArrayBuffer>
  analysisTail: Float32Array<ArrayBuffer>
  analyzer: VoiceAnalyzer
  sink: GainNode
}

type MicState = 'off' | 'starting' | 'on' | 'interrupted'
type OutputRouting = { setSinkId?: (id: string) => Promise<void> }

export interface AudioDevices {
  inputs: MediaDeviceInfo[]
  outputs: MediaDeviceInfo[]
  supportsOutputSelect: boolean
}

export class AudioEngine {
  private context?: AudioContext
  private referenceBus?: GainNode
  private moduleLoad?: Promise<void>
  private session?: MicSession
  private generation = 0
  private boostDb = 0
  private previousFrame = 0
  private outputSelection = Promise.resolve(false)
  private requestId = 0
  private readonly snapshots = new Map<number, (snapshot?: Extract<PitchMessage, { type: 'snapshot' }>) => void>()
  private readonly frameListeners = new Set<(frame: PitchFrame) => void>()
  private readonly analysisListeners = new Set<(frame: VoiceAnalysisFrame) => void>()
  private readonly stateListeners = new Set<(state: MicState) => void>()
  private lastAnalysisAt = -Infinity
  private readonly referenceTones = new Map<number, ReferenceTone>()
  private options = { ...defaultMicOptions }
  private musicMode = false
  private calibrating = false
  private state: MicState = 'off'

  get isMusicMode() { return this.musicMode }

  setMusicMode(enabled: boolean) {
    if (this.musicMode === enabled) return
    this.musicMode = enabled
    this.resetLeveler()
    this.session?.analyzer.reset()
    this.lastAnalysisAt = -Infinity
    const session = this.session
    if (!session) return
    session.input.gain.setTargetAtTime(gainFromDb(this.effectiveInputGainDb()), this.currentTime, 0.03)
  }

  setCalibrating(active: boolean) {
    this.calibrating = active
    if (active) this.resetLeveler()
  }

  private resetLeveler() {
    this.boostDb = 0
    const gain = this.session?.leveler.gain
    if (!gain) return
    const now = this.currentTime
    gain.cancelScheduledValues(now)
    gain.setTargetAtTime(1, now, 0.01)
  }

  private effectiveInputGainDb() {
    return Math.min(32, this.options.gainDb + (this.musicMode ? musicModeGainBoostDb : 0))
  }

  get currentTime() {
    return this.context?.currentTime ?? 0
  }

  get referenceOutput() { return this.referenceBus }

  /** Use 0 to clear a manual reference. A synth can also send sample-clock automation. */
  setReferenceFrequency(hz: number, automation?: ReferenceAutomation) {
    const at = this.currentTime
    const referenceHz = Number.isFinite(hz) && hz > 0 ? hz : 0
    const tone = { referenceHz, ...(automation ?? { id: 0, at, targetHz: referenceHz, glideEnd: at, stopAt: Infinity }) }
    for (const [id, active] of this.referenceTones) {
      if (active.stopAt + speakerReferenceGuardSec <= at) this.referenceTones.delete(id)
    }
    if (referenceHz > 0) this.referenceTones.set(tone.id, tone)
    else this.referenceTones.delete(tone.id)
    this.session?.worklet.port.postMessage({ type: 'reference-tone', ...tone } satisfies PitchCommand)
  }

  get activeMicLabel() { return this.session?.track.label }

  get trackSettings(): MediaTrackSettings | undefined {
    return this.session?.track.getSettings()
  }

  get recordingInput(): RecordingInput | undefined {
    return this.session
  }

  reportProbe(probe: AcousticProbe) {
    this.session?.worklet.port.postMessage({ type: 'reference-probe', ...probe } satisfies PitchCommand)
  }

  onFrame(listener: (frame: PitchFrame) => void) {
    this.frameListeners.add(listener)
    return () => { this.frameListeners.delete(listener) }
  }

  onAnalysis(listener: (frame: VoiceAnalysisFrame) => void) {
    this.analysisListeners.add(listener)
    return () => { this.analysisListeners.delete(listener) }
  }

  /** Pulls mic FFT bins into a caller-owned buffer. Time shares the canvas's performance clock. */
  readSpectrum(targetDb: Float32Array<ArrayBuffer>) {
    const session = this.session
    if (!session || this.context?.state !== 'running' || targetDb.length !== session.analyser.frequencyBinCount) return
    session.analyser.getFloatFrequencyData(targetDb)
    return { sampleRate: session.sampleRate, time: performance.now() }
  }

  onMicState(listener: (state: MicState) => void) {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  async listAudioDevices(): Promise<AudioDevices> {
    const devices = await navigator.mediaDevices?.enumerateDevices?.() ?? []
    const routing = (this.context ?? globalThis.AudioContext?.prototype) as (AudioContext & OutputRouting) | undefined
    return {
      inputs: devices.filter(device => device.kind === 'audioinput'),
      outputs: devices.filter(device => device.kind === 'audiooutput'),
      supportsOutputSelect: typeof routing?.setSinkId === 'function',
    }
  }

  /** Empty ID selects the system default. A selection made before startup is applied on creation. */
  setOutputDevice(deviceId: string): Promise<boolean> {
    this.options.outputDeviceId = deviceId || undefined
    const context: (AudioContext & OutputRouting) | undefined = this.context
    const setSinkId = context?.setSinkId
    if (!setSinkId) return Promise.resolve(false)
    const route = () => setSinkId.call(context, deviceId)
    this.outputSelection = this.outputSelection.then(route).then(() => true, () => false)
    return this.outputSelection
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' })
      this.referenceBus = this.context.createGain()
      this.referenceBus.connect(this.context.destination)
      this.context.addEventListener('statechange', () => {
        if (this.context?.state !== 'running' && this.state === 'on') this.stopMic('interrupted')
      })
      if (this.options.outputDeviceId) void this.setOutputDevice(this.options.outputDeviceId)
    }
    return this.context
  }

  /** Call synchronously in a click, pointer or keyboard handler. */
  async resumeFromGesture(): Promise<AudioContext> {
    const context = this.ensureContext()
    if (context.state !== 'running') await context.resume()
    return context
  }

  /** Entry auto-start that never prompts for permission and never waits on blocked autoplay. */
  async startMicIfAlreadyPermitted(): Promise<'started' | 'gesture-needed' | 'not-permitted'> {
    const generation = this.generation
    const permission = await navigator.permissions?.query({ name: 'microphone' }).catch(() => undefined)
    if (permission?.state !== 'granted' || generation !== this.generation || document.hidden) return 'not-permitted'
    try {
      const context = this.ensureContext()
      if (context.state !== 'running') return 'gesture-needed'
      return await this.startMic(true) ? 'started' : 'not-permitted'
    } catch { return 'not-permitted' }
  }

  /**
   * Entry auto-start: asks for microphone permission immediately on first visit / Incognito
   * (unless already explicitly denied), activates right away when audio playback is unlocked,
   * or arms seamless first-tap activation on strict autoplay-blocked browsers.
   */
  async startMicOnEntry(): Promise<'started' | 'gesture-needed' | 'denied' | 'unavailable'> {
    if (this.state === 'on') return 'started'
    if (this.state === 'starting' || document.hidden) return 'gesture-needed'
    if (!navigator.mediaDevices?.getUserMedia) return 'unavailable'
    const permission = await navigator.permissions?.query({ name: 'microphone' }).catch(() => undefined)
    if (permission?.state === 'denied') return 'denied'
    if (document.hidden) return 'gesture-needed'
    const generation = ++this.generation
    const { referenceFilter, inputDeviceId } = this.options
    this.emitState('starting')
    const abortStart = (media?: MediaStream) => {
      media?.getTracks().forEach(track => track.stop())
      if (generation === this.generation) this.emitState('off')
    }
    let stream: MediaStream | undefined
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: referenceFilter === 'aec',
          noiseSuppression: false,
          autoGainControl: false,
          ...(inputDeviceId ? { deviceId: { ideal: inputDeviceId } } : {}),
        },
      })
      if (generation !== this.generation || document.hidden) {
        abortStart(media)
        return 'gesture-needed'
      }
      stream = media
      const context = this.ensureContext()
      if (context.state !== 'running') {
        await Promise.race([
          context.resume().catch(() => undefined),
          new Promise<void>(resolve => setTimeout(resolve, 400)),
        ])
      }
      if (generation !== this.generation || document.hidden || context.state !== 'running') {
        abortStart(stream)
        return 'gesture-needed'
      }
      this.moduleLoad ??= context.audioWorklet.addModule(pitchWorkletUrl).catch(error => {
        this.moduleLoad = undefined
        throw error
      })
      await this.moduleLoad
      if (generation !== this.generation || document.hidden) {
        abortStart(stream)
        return 'gesture-needed'
      }
      const track = media.getAudioTracks()[0]
      if (!track || track.readyState !== 'live' || context.state !== 'running') {
        abortStart(stream)
        return 'gesture-needed'
      }
      this.connectMic(context, media, track)
      this.emitState('on')
      return 'started'
    } catch (error) {
      abortStart(stream)
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')) {
        return 'denied'
      }
      return 'gesture-needed'
    }
  }

  /** Call from the user gesture, before awaiting media permission or any other work. */
  startMicFromGesture(): Promise<boolean> {
    return this.startMic(false)
  }

  /** Call on return to the foreground. An explicit stop always disables automatic reconnection. */
  resumeMicIfPermitted(): Promise<boolean> {
    if (this.state === 'on') return Promise.resolve(true)
    if (this.state !== 'interrupted' || !this.context) return Promise.resolve(false)
    return this.startMic(true)
  }

  private async startMic(reconnecting: boolean): Promise<boolean> {
    if (this.state === 'on') return true
    if (this.state === 'starting') return false
    const generation = ++this.generation
    const { referenceFilter, inputDeviceId } = this.options
    this.emitState('starting')
    let stream: MediaStream | undefined
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('getUserMedia unavailable', 'NotSupportedError')
      let contextReady: Promise<AudioContext>
      if (reconnecting) {
        const context = this.context
        if (!context || !await this.canReconnect(context)) throw new DOMException('Microphone interrupted', 'AbortError')
        if (generation !== this.generation) return false
        contextReady = Promise.resolve(context)
      } else {
        contextReady = this.resumeFromGesture()
      }
      const contextPromise = contextReady.then(async context => {
        this.moduleLoad ??= context.audioWorklet.addModule(pitchWorkletUrl).catch(error => {
          this.moduleLoad = undefined
          throw error
        })
        await this.moduleLoad
        return context
      })
      const streamPromise = navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: referenceFilter === 'aec',
          noiseSuppression: false,
          autoGainControl: false,
          ...(inputDeviceId ? { deviceId: { ideal: inputDeviceId } } : {}),
        },
      }).then(media => {
        if (generation !== this.generation) media.getTracks().forEach(track => track.stop())
        else stream = media
        return media
      })
      const [context, media] = await Promise.all([contextPromise, streamPromise])
      if (generation !== this.generation) return false
      const track = media.getAudioTracks()[0]
      if (!track || track.readyState !== 'live' || context.state !== 'running') {
        throw new DOMException('Microphone interrupted', 'AbortError')
      }
      this.connectMic(context, media, track)
      this.emitState('on')
      return true
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop())
      if (generation !== this.generation) return false
      ++this.generation
      this.emitState(reconnecting ? 'interrupted' : 'off')
      if (reconnecting) return false
      throw error
    }
  }

  private async canReconnect(context: AudioContext) {
    const permission = await navigator.permissions?.query({ name: 'microphone' }).catch(() => undefined)
    if (permission?.state !== 'granted') return false
    if (context.state === 'running') return true
    // A browser can leave resume() pending until the next gesture.
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        context.resume().then(() => context.state === 'running'),
        new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), 500) }),
      ])
    } finally {
      clearTimeout(timeout)
    }
  }

  updateOptions(options: MicOptions) {
    const filterChanged = this.options.referenceFilter !== options.referenceFilter
    const gainChanged = this.options.gainDb !== options.gainDb
    const outputChanged = this.options.outputDeviceId !== options.outputDeviceId
    this.options = {
      ...options,
      gainDb: Math.max(-12, Math.min(30, options.gainDb)),
      gateDb: Math.max(-80, Math.min(0, options.gateDb)),
    }
    if (outputChanged) void this.setOutputDevice(options.outputDeviceId ?? '')
    const session = this.session
    if (!session) return
    if (filterChanged || (gainChanged && options.referenceFilter !== 'off')) this.setReferenceFilter(session.worklet, gainChanged)
    session.input.gain.setTargetAtTime(gainFromDb(this.effectiveInputGainDb()), this.currentTime, 0.025)
    if (!this.options.autoLevel) {
      this.boostDb = 0
      session.leveler.gain.setTargetAtTime(1, this.currentTime, 0.12)
    }
  }

  handleVisibility(hidden: boolean) {
    if (hidden && this.state !== 'off' && this.state !== 'interrupted') this.stopMic('interrupted')
  }

  stopMic(state: MicState = 'off') {
    ++this.generation
    this.calibrating = false
    this.emitState(state)
    const session = this.session
    this.session = undefined
    if (session) {
      session.track.stop()
      session.source.disconnect()
      session.input.disconnect()
      session.leveler.disconnect()
      session.gate.disconnect()
      session.limiter.disconnect()
      this.referenceBus?.disconnect(session.worklet)
      session.worklet.disconnect()
      session.recorder.disconnect()
      session.analyser.disconnect()
      session.analyzer.reset()
      session.sink.disconnect()
    }
    this.lastAnalysisAt = -Infinity
    for (const resolve of this.snapshots.values()) resolve()
  }

  snapshot(startMs: number, endMs: number): Promise<PcmSnapshot> {
    const port = this.session?.worklet.port
    const context = this.context
    if (!port || !context) return Promise.reject(new Error('Microphone unavailable'))
    const clock = { sampleRate: context.sampleRate, audioTime: context.currentTime, performanceMs: performance.now() }
    const startFrame = audioFrameAt(clock, startMs)
    const endFrame = audioFrameAt(clock, endMs)
    const id = ++this.requestId
    return new Promise((resolve, reject) => {
      const finish = (snapshot?: Extract<PitchMessage, { type: 'snapshot' }>) => {
        clearTimeout(timeout)
        this.snapshots.delete(id)
        if (snapshot?.samples.length) {
          resolve({ samples: snapshot.samples, sampleRate: clock.sampleRate, capturedAtMs: audioFrameTimeMs(clock, snapshot.endFrame) })
        } else reject(new Error('No PCM snapshot available'))
      }
      const timeout = setTimeout(finish, 2000)
      this.snapshots.set(id, finish)
      port.postMessage({ type: 'snapshot', id, startFrame, endFrame } satisfies PitchCommand)
    })
  }

  private connectMic(context: AudioContext, stream: MediaStream, track: MediaStreamTrack) {
    const source = context.createMediaStreamSource(stream)
    const input = context.createGain()
    input.channelCount = 1
    input.channelCountMode = 'explicit'
    input.gain.value = gainFromDb(this.effectiveInputGainDb())
    const leveler = context.createGain()
    const gate = context.createGain()
    gate.gain.value = this.options.gateDb <= -80 ? 1 : 0
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -1.5
    limiter.knee.value = 2
    limiter.ratio.value = 12
    limiter.attack.value = 0.002
    limiter.release.value = 0.10
    const destination = context.createMediaStreamDestination()
    destination.channelCount = 1
    const worklet = new AudioWorkletNode(context, 'learn-to-sing-pitch', {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    })
    const sink = context.createGain()
    const recorder = new AudioWorkletNode(context, 'learn-to-sing-recorder', {
      channelCount: 1,
      channelCountMode: 'explicit',
    })
    const analyser = context.createAnalyser()
    analyser.fftSize = micFftSize
    analyser.smoothingTimeConstant = 0.25
    const analysisBuffer = new Float32Array(analyser.fftSize)
    const analysisTail = analysisBuffer.subarray(analyser.fftSize - voiceAnalysisSize)
    const analyzer = new VoiceAnalyzer(context.sampleRate, voiceAnalysisSize)
    sink.gain.value = 0
    source.connect(input).connect(leveler)
    leveler.connect(worklet, 0, 0)
    leveler.connect(analyser)
    leveler.connect(gate).connect(limiter)
    limiter.connect(destination)
    limiter.connect(recorder).connect(sink)
    this.referenceBus?.connect(worklet, 0, 1)
    worklet.connect(sink).connect(context.destination)
    this.setReferenceFilter(worklet)
    for (const tone of this.referenceTones.values()) {
      if (tone.stopAt + speakerReferenceGuardSec > this.currentTime) {
        worklet.port.postMessage({ type: 'reference-tone', ...tone } satisfies PitchCommand)
      }
    }

    this.boostDb = 0
    this.previousFrame = 0
    this.lastAnalysisAt = -Infinity
    const session = { stream: destination.stream, track, source, input, leveler, gate, limiter, worklet, recorder,
      analyser, analysisBuffer, analysisTail, analyzer, sink, sampleRate: context.sampleRate, port: recorder.port }
    this.session = session
    track.addEventListener('ended', () => {
      if (this.session === session) this.stopMic('interrupted')
    }, { once: true })
    const interrupt = () => {
      if (this.session === session) this.stopMic('interrupted')
    }
    worklet.addEventListener('processorerror', interrupt, { once: true })
    recorder.addEventListener('processorerror', interrupt, { once: true })
    worklet.port.onmessage = ({ data }: MessageEvent<PitchMessage>) => {
      if (this.session !== session) return
      if (data.type === 'snapshot') this.snapshots.get(data.id)?.(data)
      if (data.type === 'frame') {
        this.updateDynamics(session, data.frame)
        for (const listener of this.frameListeners) listener(data.frame)
        if (!this.musicMode && this.analysisListeners.size > 0 && data.frame.timestamp - this.lastAnalysisAt >= 0.032) {
          this.lastAnalysisAt = data.frame.timestamp
          session.analyser.getFloatTimeDomainData(session.analysisBuffer)
          const frequency = data.frame.isLikelyReference ? 0 : data.frame.frequency
          const analysis = session.analyzer.analyze(session.analysisTail, frequency, data.frame.clarity, data.frame.timestamp)
          for (const listener of this.analysisListeners) listener(analysis)
        }
      }
    }
  }

  private setReferenceFilter(worklet: AudioWorkletNode, reset = false) {
    worklet.port.postMessage({ type: 'reference-filter', mode: this.options.referenceFilter, reset } satisfies PitchCommand)
  }

  private updateDynamics(session: MicSession, frame: PitchFrame) {
    const { rms, peak, frequency, clarity, timestamp } = frame
    const now = this.currentTime
    const elapsed = this.previousFrame ? Math.min(0.1, timestamp - this.previousFrame) : 0.016
    this.previousFrame = timestamp
    const levelDb = dbFromGain(rms)
    if (this.options.autoLevel && !this.calibrating) {
      // Adaptive smart preamp: smoothly lifts quiet raw phone mics (e.g. Android UNPROCESSED)
      // up to a healthy -16 dBFS without pumping noise in silence or distorting loud voices.
      let nextBoost = this.boostDb
      if (peak > 0.78) {
        nextBoost = Math.max(-6, this.boostDb - elapsed * 32)
      } else if (!frame.isLikelyReference && !frame.referenceActive) {
        const activeSignal = peak >= 0.004 || (frequency > 0 && clarity >= 0.55)
        if (activeSignal && levelDb < -17 && peak < 0.52) {
          const headroomDb = Math.max(0, -4 - dbFromGain(peak))
          const neededDb = Math.min(20 - this.boostDb, -16 - levelDb, headroomDb)
          if (neededDb > 0.5) {
            nextBoost = Math.min(20, this.boostDb + Math.min(neededDb, elapsed * 10))
          }
        }
      }
      if (nextBoost !== this.boostDb) {
        this.boostDb = nextBoost
        session.leveler.gain.setTargetAtTime(gainFromDb(this.boostDb), now, 0.08)
      }
    }
    const position = this.options.gateDb <= -80 ? 1 : Math.max(0, Math.min(1, (levelDb - this.options.gateDb + 6) / 12))
    const smooth = position * position * (3 - 2 * position)
    session.gate.gain.setTargetAtTime(smooth, now, smooth > session.gate.gain.value ? 0.012 : 0.11)
  }

  private emitState(state: MicState) {
    this.state = state
    for (const listener of this.stateListeners) listener(state)
  }
}
