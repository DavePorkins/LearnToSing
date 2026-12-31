import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { SetStateAction } from 'react'
import { AudioEngine } from '../audio/audioEngine'
import type { MicOptions } from '../audio/micOptions'
import { hzToMidi } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'
import { vocalFryThreshold } from '../audio/mpm'
import { startRecording } from '../audio/recorder'
import type { ActiveRecording } from '../audio/recorder'
import { ReferenceSynth } from '../audio/synth'
import { trainerMaxMidi, trainerMinMidi } from '../curriculum/trainer'
import { locale } from '../i18n'
import { ClipRepository, defaultSettings, normalizeBpm } from '../storage/db'
import type { Clip, UserSettings } from '../storage/db'
import { ProgressTracker } from '../storage/progress'
import type { DailyProgress } from '../storage/progress'
import { clampTimeSpan, defaultTimeSpan, fullPitchView } from './pitchView'
import { loadAnalysisLayers, saveAnalysisLayers, type AnalysisLayer } from './VoiceAnalysisOverlay'
import type { ZoomMode } from './pitchView'
import { applyTheme, resolveColorMode } from './themes'

export type Tab = 'studio' | 'progress' | 'journal'
export type MicState = Parameters<Parameters<AudioEngine['onMicState']>[0]>[0]
export type { ZoomMode } from './pitchView'
type Notice = 'micDenied' | 'micMissing' | 'micFailed' | 'audioFailed' | 'recordingFailed' | 'storageFailed' | 'clipUnsaved'

interface StudioDebug {
  mic: MicState
  activeMicLabel?: string
  referenceFilter: MicOptions['referenceFilter']
  referenceMidi?: number
  latestFrame?: Readonly<TimedPitch>
  recording: 'idle' | 'active' | 'saving'
  tab: Tab
  zoom: ZoomMode
  musicMode: boolean
  wakeLockActive: boolean
}

declare global {
  interface Window {
    readonly __learn2singDebug?: Readonly<StudioDebug>
  }
}

export const voiceBridgeMs = 175
type TimedPitch = PitchFrame & { time: number; midi: number; visualMidi: number; breakTrace: boolean }

export class PitchHistory {
  // ~307 s (5+ minutes!) of pitch trace history (19200 * 16 ms) matching the full rolling spectrogram & audio buffer.
  private readonly frames = new Array<TimedPitch | undefined>(19200)
  private cursor = 0
  private offset?: number
  private lastVoice?: TimedPitch
  latest?: TimedPitch

  get length() { return this.frames.length }

  push(frame: PitchFrame, audioTime: number) {
    this.offset ??= performance.now() - audioTime * 1000
    const midi = frame.frequency > 0 ? hzToMidi(frame.frequency) : 0
    let visualMidi = midi
    // The hop meter is newer than the 64 ms pitch window. True silence ends
    // the trace immediately, while an audible unconfirmed jump can be bridged.
    const checking = frame.voiceEvidence === 'verifying' || frame.voiceEvidence === 'uncertain'
    const breakTrace = frame.voiceEvidence === 'echo'
      || (!checking && (frame.isLikelyReference || frame.vocalFry >= vocalFryThreshold))
      || (frame.rms < 0.0005 && frame.peak < 0.0012)
    if (breakTrace) {
      this.lastVoice = undefined
    } else if (frame.frequency > 0) {
      const previous = this.lastVoice
      if (previous && (frame.timestamp - previous.timestamp) * 1000 < voiceBridgeMs) {
        const change = midi - previous.visualMidi
        if (Math.abs(change) < 1.5) visualMidi = previous.visualMidi + change * 0.55
      }
    }
    this.latest = { ...frame, time: this.offset + frame.timestamp * 1000, midi, visualMidi, breakTrace }
    if (!breakTrace && frame.frequency > 0) this.lastVoice = this.latest
    this.frames[this.cursor] = this.latest
    this.cursor = (this.cursor + 1) % this.length
  }

  at(index: number) {
    return this.frames[(this.cursor + index) % this.length]
  }

  clear() {
    this.frames.fill(undefined)
    this.latest = undefined
    this.offset = undefined
    this.lastVoice = undefined
    this.cursor = 0
  }
}

function micNotice(error: unknown): Notice {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'micDenied'
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return 'micMissing'
  }
  return 'micFailed'
}

export function useStudio(tab: Tab, checking: boolean) {
  const [engine] = useState(() => new AudioEngine())
  const [repository] = useState(() => new ClipRepository())
  const [history] = useState(() => new PitchHistory())
  const [tracker] = useState(() => new ProgressTracker())
  const [settings, setSettings] = useState(defaultSettings)
  const [ready, setReady] = useState(false)
  const [clips, setClips] = useState<Clip[]>([])
  const unsavedClips = useRef(new Set<string>())
  const [progress, setProgress] = useState<DailyProgress[]>([])
  const [notice, setNotice] = useState<Notice>()
  const [mic, setMic] = useState<MicState>('off')
  const [micUsed, setMicUsed] = useState(false)
  const [recording, setRecording] = useState<'idle' | 'active' | 'saving'>('idle')
  const [recordedAt, setRecordedAt] = useState(0)
  const [clipSaved, setClipSaved] = useState(false)
  const [referenceMidi, setReferenceMidi] = useState<number>(48)
  const [zoom, setZoom] = useState<ZoomMode>('full')
  const [manualPitchView, setManualPitchView] = useState(fullPitchView)
  const [timeSpanSec, setTimeSpan] = useState(defaultTimeSpan)
  const [trainerOpen, setTrainerOpen] = useState(false)
  const [autoBpm, setAutoBpm] = useState(false)
  const [detectedBpm, setDetectedBpm] = useState<number>()
  const [layers, setLayers] = useState(loadAnalysisLayers)
  const [musicMode, setMusicModeState] = useState(false)
  const musicModeRef = useRef(false)
  const [resolvedMode, setResolvedMode] = useState(() => resolveColorMode('auto',
    window.matchMedia('(prefers-color-scheme: dark)').matches,
    window.matchMedia('(prefers-color-scheme: light)').matches, new Date().getHours()))
  const wakeLock = useRef<WakeLockSentinel | undefined>(undefined)
  const micWasRunning = useRef(false)
  const recordingTarget = useRef<number | undefined>(undefined)
  const trainerTarget = useRef<number | undefined>(undefined)
  const referenceCueUntil = useRef(0)
  const settingsRef = useRef(settings)
  const preLoadSettings = useRef<Partial<UserSettings>>({})
  const synth = useRef<ReferenceSynth | undefined>(undefined)
  const activeRecording = useRef<ActiveRecording | undefined>(undefined)
  const savingRecording = useRef<Promise<void> | undefined>(undefined)
  const autoEntryAttempt = useRef(false)
  const autoEntryGesture = useRef(false)
  const pendingMic = useRef<Promise<boolean> | undefined>(undefined)
  const flushChain = useRef(Promise.resolve())
  const copy = useMemo(() => locale(settings.language, settings.notation), [settings.language, settings.notation])

  const flushProgress = useCallback((refresh = false) => {
    flushChain.current = flushChain.current.then(async () => {
      const days = tracker.drain()
      if (days.length) {
        try {
          await repository.saveProgress(days)
        } catch (error) {
          tracker.restore(days)
          throw error
        }
      }
      if (refresh || days.length) setProgress(await repository.listProgress())
    }).catch(() => setNotice('storageFailed'))
    return flushChain.current
  }, [repository, tracker])

  useEffect(() => {
    let current = true
    let settingsLoaded = false
    let clipsLoaded = false
    let loading = false
    const reportStorageError = () => { if (current) setNotice('storageFailed') }
    const load = async () => {
      if (loading || (settingsLoaded && clipsLoaded)) return
      loading = true
      const readSettings = settingsLoaded ? undefined : repository.loadSettings().then(saved => {
        if (!current) return
        const value = { ...saved, ...preLoadSettings.current }
        settingsRef.current = value
        engine.updateOptions(value.mic)
        setSettings(value)
        settingsLoaded = true
        setReady(true)
      }).catch(reportStorageError)
      const readClips = clipsLoaded ? undefined : repository.listClips().then(saved => {
        if (!current) return
        clipsLoaded = true
        setClips(clips => [...clips, ...saved.filter(clip => !clips.some(inMemory => inMemory.id === clip.id))]
          .sort((a, b) => b.createdAt - a.createdAt))
      }).catch(reportStorageError)
      await Promise.all([readSettings, readClips])
      loading = false
    }
    void load()
    void flushProgress(true)
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [repository, engine, flushProgress])

  useEffect(() => {
    document.documentElement.lang = settings.language
  }, [settings.language])

  useEffect(() => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const light = window.matchMedia('(prefers-color-scheme: light)')
    const refresh = () => setResolvedMode(resolveColorMode(settings.colorMode, dark.matches, light.matches, new Date().getHours()))
    refresh()
    if (settings.colorMode !== 'auto') return
    dark.addEventListener('change', refresh)
    light.addEventListener('change', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 15000)
    return () => {
      dark.removeEventListener('change', refresh)
      light.removeEventListener('change', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(timer)
    }
  }, [settings.colorMode])

  useEffect(() => applyTheme(settings.palette, resolvedMode), [settings.palette, resolvedMode])

  useEffect(() => {
    let generation = 0
    const sync = async () => {
      const request = ++generation
      if (document.hidden) {
        const lock = wakeLock.current
        wakeLock.current = undefined
        await lock?.release().catch(() => undefined)
      } else if (!wakeLock.current || wakeLock.current.released) {
        try {
          const lock = await navigator.wakeLock?.request('screen')
          if (!lock) return
          if (request !== generation || document.hidden) await lock.release()
          else wakeLock.current = lock
        } catch {
          // Visibility changes provide another chance to acquire a lock.
        }
      }
    }
    void sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      generation++
      document.removeEventListener('visibilitychange', sync)
      void wakeLock.current?.release().catch(() => undefined)
      wakeLock.current = undefined
    }
  }, [])

  useEffect(() => {
    if (!clipSaved) return
    const timer = window.setTimeout(() => setClipSaved(false), 1800)
    return () => window.clearTimeout(timer)
  }, [clipSaved])

  const readDebug = useEffectEvent((): Readonly<StudioDebug> => Object.freeze({
    mic, activeMicLabel: engine.activeMicLabel, referenceFilter: settingsRef.current.mic.referenceFilter,
    referenceMidi: trainerTarget.current ?? recordingTarget.current,
    latestFrame: history.latest && Object.freeze({ ...history.latest }),
    recording, tab, zoom, musicMode, wakeLockActive: wakeLock.current?.released === false,
  }))

  useEffect(() => {
    Object.defineProperty(window, '__learn2singDebug', { configurable: true, get: () => readDebug() })
    return () => { Reflect.deleteProperty(window, '__learn2singDebug') }
  }, [])

  useEffect(() => {
    if (ready) repository.saveSettings(settings).catch(() => setNotice('storageFailed'))
  }, [ready, settings, repository])

  const observeFrame = useEffectEvent((frame: PitchFrame) => {
    history.push(frame, engine.currentTime)
    if (tab === 'journal' || checking || musicModeRef.current || frame.timestamp < referenceCueUntil.current) return
    tracker.add(frame)
  })

  useEffect(() => {
    const unbindFrames = engine.onFrame(frame => observeFrame(frame))
    const unbindState = engine.onMicState(state => {
      setMic(state)
      if (state === 'on') {
        micWasRunning.current = true
        setMicUsed(true)
      }
      if (state === 'off') micWasRunning.current = false
      if (state !== 'off' && state !== 'interrupted') return
      activeRecording.current?.stop(true)
      history.clear()
      tracker.breakStreak()
      void flushProgress()
    })
    const hide = () => {
      tracker.breakStreak()
      void flushProgress()
      synth.current?.stopAll()
      engine.handleVisibility(true)
    }
    const resume = () => {
      if (document.hidden || !micWasRunning.current) return
      void engine.resumeMicIfPermitted().then(started => {
        if (!started && settingsRef.current.autoMic) autoEntryGesture.current = true
      })
    }
    const visibility = () => { if (document.hidden) hide(); else resume() }
    const timer = window.setInterval(() => void flushProgress(), 5000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', resume)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', resume)
      unbindFrames()
      unbindState()
      activeRecording.current?.stop(true)
      hide()
    }
  }, [engine, history, tracker, flushProgress])

  useEffect(() => {
    if (checking || tab === 'journal') tracker.breakStreak()
    if (tab === 'progress') void flushProgress(true)
  }, [tab, checking, tracker, flushProgress])

  function updateSettings(update: Partial<UserSettings>) {
    if (update.bpm !== undefined) update = { ...update, bpm: normalizeBpm(update.bpm) }
    if (!ready) preLoadSettings.current = { ...preLoadSettings.current, ...update }
    const value = { ...settingsRef.current, ...update }
    settingsRef.current = value
    setSettings(value)
    if (update.mic) engine.updateOptions(value.mic)
    if (update.referenceMuted !== undefined || update.referenceVolume !== undefined) {
      synth.current?.setVolume(value.referenceMuted ? 0 : value.referenceVolume)
    }
    if (update.timbre !== undefined) synth.current?.setTimbre(value.timbre)
  }

  function setTimeSpanSec(seconds: SetStateAction<number>) {
    setTimeSpan(current => clampTimeSpan(typeof seconds === 'function' ? seconds(current) : seconds))
  }

  function followBpm(bpm: number) {
    if (!autoBpm) return
    const current = settingsRef.current.bpm
    const delta = Math.round(bpm) - current
    if (!delta) return
    const step = Math.min(10, Math.max(1, Math.round(Math.abs(delta) * 0.23)))
    updateSettings({ bpm: current + Math.sign(delta) * step })
  }

  function beginMic() {
    if (pendingMic.current) return pendingMic.current
    setNotice(undefined)
    const pending = engine.startMicFromGesture().catch(error => {
      setNotice(micNotice(error))
      return false
    }).finally(() => {
      if (pendingMic.current === pending) pendingMic.current = undefined
    })
    pendingMic.current = pending
    return pending
  }

  // Automatically request & activate the mic on studio entry (including Incognito / new users).
  // If browser autoplay blocks AudioContext before a gesture, the very first tap finishes startup.
  const startEntryMic = useEffectEvent(() => {
    if (!settingsRef.current.autoMic || document.hidden || pendingMic.current) return
    void engine.startMicOnEntry().then(result => {
      if (result === 'gesture-needed' && settingsRef.current.autoMic) autoEntryGesture.current = true
    })
  })
  const retryEntryMic = useEffectEvent(() => {
    if (!autoEntryGesture.current || !settingsRef.current.autoMic || document.hidden || mic === 'on') return
    autoEntryGesture.current = false
    void beginMic()
  })
  useEffect(() => {
    if (ready && tab === 'studio' && settings.autoMic && !autoEntryAttempt.current) {
      autoEntryAttempt.current = true
      startEntryMic()
    }
    function firstTouch(event: PointerEvent) {
      // Only skip the explicit mic mute/unmute toggle; any other tap (canvas, piano key, etc.)
      // cleanly satisfies browser autoplay gesture rules and reconnects the already-permitted mic!
      if (event.target instanceof Element && event.target.closest('[data-mic-toggle],dialog')) return
      retryEntryMic()
    }
    window.addEventListener('pointerdown', firstTouch, true)
    return () => window.removeEventListener('pointerdown', firstTouch, true)
  }, [ready, tab, settings.autoMic])

  function stopMic(manual = false) {
    if (manual) {
      autoEntryGesture.current = false
      updateSettings({ autoMic: false })
    }
    engine.stopMic()
  }
  function toggleLayer(layer: AnalysisLayer) {
    setLayers(current => {
      const next = { ...current, [layer]: !current[layer] }
      saveAnalysisLayers(next)
      return next
    })
  }

  function updateMic(options: MicOptions) {
    const previous = settingsRef.current.mic
    const restart = (options.referenceFilter === 'aec') !== (previous.referenceFilter === 'aec')
      || options.inputDeviceId !== previous.inputDeviceId
    updateSettings({ mic: options })
    if (restart && (mic === 'on' || mic === 'interrupted')) {
      engine.stopMic()
      void beginMic()
    }
  }

  function pickInput(deviceId: string) {
    const options = settingsRef.current.mic
    updateMic({ ...options, inputDeviceId: deviceId || undefined })
    if (mic === 'off') void beginMic()
  }

  async function pickOutput(deviceId: string) {
    const previous = settingsRef.current.mic.outputDeviceId
    const contextStarted = engine.referenceOutput !== undefined
    const routed = await engine.setOutputDevice(deviceId)
    if (!routed && contextStarted) {
      void engine.setOutputDevice(previous ?? '')
      return false
    }
    updateSettings({ mic: { ...settingsRef.current.mic, outputDeviceId: deviceId || undefined } })
    return true
  }

  async function getSynth() {
    try {
      const context = await engine.resumeFromGesture()
      synth.current ??= new ReferenceSynth(context, engine.referenceOutput, engine.setReferenceFrequency.bind(engine),
        engine.reportProbe.bind(engine))
      synth.current.setVolume(settingsRef.current.referenceMuted ? 0 : settingsRef.current.referenceVolume)
      synth.current.setTimbre(settingsRef.current.timbre)
      return synth.current
    } catch {
      setNotice('audioFailed')
      return undefined
    }
  }

  function setMusicMode(enabled: boolean) {
    if (musicModeRef.current === enabled) return
    musicModeRef.current = enabled
    setMusicModeState(enabled)
    engine.setMusicMode(enabled)
    history.clear()
    tracker.breakStreak()
    if (enabled) {
      synth.current?.stopAll()
      setZoom(mode => mode === 'manual' ? mode : 'full')
    }
  }

  function toggleMusicMode() {
    setMusicMode(!musicModeRef.current)
  }

  function setReference(midi: number) {
    recordingTarget.current = midi
    setReferenceMidi(midi)
  }

  function trackReferenceCue(midi: number | undefined, until = 0) {
    trainerTarget.current = midi
    referenceCueUntil.current = until
    tracker.breakStreak()
  }

  function stopRecording() {
    if (!activeRecording.current) return
    setRecording('saving')
    activeRecording.current.stop()
  }

  function toggleRecording() {
    if (activeRecording.current) {
      stopRecording()
      return
    }
    const input = engine.recordingInput
    if (!input) return
    try {
      const createdAt = Date.now()
      const targetMidi = trainerTarget.current ?? recordingTarget.current ?? settingsRef.current.targetMidi
      const capture = startRecording(input, settingsRef.current.mic.recordingQuality)
      activeRecording.current = capture
      setNotice(undefined)
      setClipSaved(false)
      setRecordedAt(performance.now())
      setRecording('active')
      savingRecording.current = capture.finished.then(async audio => {
        setRecording('saving')
        const clip: Clip = {
          ...audio, createdAt, targetMidi, label: copy.t.recording, source: 'recording',
          mimeType: audio.blob.type, id: crypto.randomUUID(),
        }
        if (await addClip(clip)) setClipSaved(true)
      }, () => setNotice('recordingFailed')).finally(() => {
        activeRecording.current = undefined
        savingRecording.current = undefined
        setRecording('idle')
      })
    } catch {
      setNotice('recordingFailed')
    }
  }

  async function addClip(clip: Clip) {
    try {
      await repository.saveClip(clip)
    } catch {
      unsavedClips.current.add(clip.id)
      setNotice('clipUnsaved')
    }
    setClips(current => [clip, ...current].sort((a, b) => b.createdAt - a.createdAt))
    return !unsavedClips.current.has(clip.id)
  }

  async function importClip(file: File, durationSec: number) {
    const clip: Clip = {
      id: crypto.randomUUID(), createdAt: Date.now(), source: 'import', blob: file,
      label: file.name.slice(0, 100), mimeType: file.type, durationMs: Math.round(durationSec * 1000),
    }
    await addClip(clip)
    return clip
  }

  async function prepareRefresh() {
    synth.current?.stopAll()
    engine.stopMic()
    await Promise.all([savingRecording.current, flushProgress()])
    if (!unsavedClips.current.size) return true
    setNotice('clipUnsaved')
    return false
  }

  function forgetUnsaved(id: string) {
    if (unsavedClips.current.delete(id) && !unsavedClips.current.size) {
      setNotice(current => current === 'clipUnsaved' ? undefined : current)
    }
  }

  async function renameClip(clip: Clip, label: string) {
    try {
      const updated = { ...clip, label }
      await repository.saveClip(updated)
      forgetUnsaved(clip.id)
      setClips(current => current.map(item => item.id === clip.id ? updated : item))
      return true
    } catch {
      setNotice('storageFailed')
      return false
    }
  }

  async function deleteClip(id: string) {
    try {
      if (unsavedClips.current.has(id)) forgetUnsaved(id)
      else await repository.deleteClip(id)
      setClips(current => current.filter(clip => clip.id !== id))
      return true
    } catch {
      setNotice('storageFailed')
      return false
    }
  }

  async function resetProgress() {
    try {
      tracker.breakStreak()
      tracker.drain()
      await repository.clearProgress()
      setProgress([])
      return true
    } catch {
      setNotice('storageFailed')
      return false
    }
  }

  async function exportMetadata() {
    try {
      const blob = await repository.exportMetadata()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'learn2sing-metadata.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setNotice('storageFailed')
    }
  }

  const recent = progress.find(day => day.voicedMs > 0 && day.minMidi !== undefined && day.maxMidi !== undefined)
  const trackedMin = Math.max(trainerMinMidi, recent?.minMidi ?? trainerMaxMidi)
  const trackedMax = Math.min(trainerMaxMidi, recent?.maxMidi ?? trainerMinMidi)
  const trackedRange = trackedMin < trackedMax ? { minMidi: trackedMin, maxMidi: trackedMax } : undefined

  return {
    settings, copy, updateSettings, engine, updateMic, pickInput, pickOutput, getSynth, history, resolvedMode, zoom, setZoom,
    manualPitchView, setManualPitchView, timeSpanSec, setTimeSpanSec, trainerOpen, setTrainerOpen, autoBpm, setAutoBpm, followBpm, detectedBpm, setDetectedBpm, layers, toggleLayer,
    musicMode, setMusicMode, toggleMusicMode,
    referenceMidi, setReference, trackReferenceCue,
    silence: () => synth.current?.stopAll(),
    mic, micUsed, beginMic, stopMic, notice, dismissNotice: () => setNotice(undefined), prepareRefresh,
    recording, recordedAt, clipSaved, toggleRecording, clips, importClip, renameClip, deleteClip, exportMetadata,
    isClipUnsaved: (id: string) => unsavedClips.current.has(id),
    progress, trackedRange, flushProgress, resetProgress,
  }
}

export type Studio = ReturnType<typeof useStudio>
