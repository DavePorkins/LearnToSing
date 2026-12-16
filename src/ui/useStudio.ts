import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { AudioEngine } from '../audio/audioEngine'
import type { MicOptions } from '../audio/micOptions'
import { hzToMidi } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'
import { startRecording } from '../audio/recorder'
import type { ActiveRecording } from '../audio/recorder'
import { ReferenceSynth } from '../audio/synth'
import { locale } from '../i18n'
import { ClipRepository, defaultSettings } from '../storage/db'
import type { Clip, UserSettings } from '../storage/db'
import { ProgressTracker } from '../storage/progress'
import type { DailyProgress } from '../storage/progress'
import { applyTheme } from './themes'

export type Tab = 'studio' | 'progress' | 'journal'
export type MicState = Parameters<Parameters<AudioEngine['onMicState']>[0]>[0]
type Notice = 'micInterrupted' | 'micDenied' | 'micMissing' | 'micFailed' | 'audioFailed'
  | 'recordingFailed' | 'storageFailed' | 'clipSaved'

type TimedPitch = PitchFrame & { time: number; midi: number }

export class PitchHistory {
  private readonly frames = new Array<TimedPitch | undefined>(512)
  private cursor = 0
  private offset?: number
  latest?: TimedPitch

  get length() { return this.frames.length }

  push(frame: PitchFrame, audioTime: number) {
    this.offset ??= performance.now() - audioTime * 1000
    this.latest = { ...frame, time: this.offset + frame.timestamp * 1000, midi: frame.frequency > 0 ? hzToMidi(frame.frequency) : 0 }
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
  const [progress, setProgress] = useState<DailyProgress[]>([])
  const [notice, setNotice] = useState<Notice>()
  const [mic, setMic] = useState<MicState>('off')
  const [micUsed, setMicUsed] = useState(false)
  const [recording, setRecording] = useState<'idle' | 'active' | 'saving'>('idle')
  const [recordedAt, setRecordedAt] = useState(0)
  const [referenceMidi, setReferenceMidi] = useState<number>()
  const recordingTarget = useRef<number | undefined>(undefined)
  const referenceCueUntil = useRef(0)
  const settingsRef = useRef(settings)
  const preLoadSettings = useRef<Partial<UserSettings>>({})
  const synth = useRef<ReferenceSynth | undefined>(undefined)
  const activeRecording = useRef<ActiveRecording | undefined>(undefined)
  const savingRecording = useRef<Promise<void> | undefined>(undefined)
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
    applyTheme(settings.palette, settings.colorMode)
  }, [settings.language, settings.palette, settings.colorMode])

  useEffect(() => {
    if (ready) repository.saveSettings(settings).catch(() => setNotice('storageFailed'))
  }, [ready, settings, repository])

  const observeFrame = useEffectEvent((frame: PitchFrame) => {
    history.push(frame, engine.currentTime)
    if (tab !== 'journal' && !checking && frame.timestamp >= referenceCueUntil.current) tracker.add(frame)
  })

  useEffect(() => {
    const unbindFrames = engine.onFrame(frame => observeFrame(frame))
    const unbindState = engine.onMicState(state => {
      setMic(state)
      if (state === 'on') setMicUsed(true)
      if (state !== 'off' && state !== 'interrupted') return
      activeRecording.current?.stop(true)
      history.clear()
      tracker.breakStreak()
      void flushProgress()
      if (state === 'interrupted') setNotice('micInterrupted')
    })
    const hide = () => {
      tracker.breakStreak()
      void flushProgress()
      synth.current?.stopAll()
      engine.handleVisibility(true)
    }
    const visibility = () => { if (document.hidden) hide() }
    const timer = window.setInterval(() => void flushProgress(), 5000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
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
    if (!ready) preLoadSettings.current = { ...preLoadSettings.current, ...update }
    const value = { ...settingsRef.current, ...update }
    settingsRef.current = value
    setSettings(value)
    engine.updateOptions(value.mic)
    synth.current?.setVolume(value.referenceVolume)
    synth.current?.setTimbre(value.timbre)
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

  function updateMic(options: MicOptions) {
    const restart = (options.referenceFilter === 'aec') !== (settingsRef.current.mic.referenceFilter === 'aec')
    updateSettings({ mic: options })
    if (restart && mic === 'on') {
      engine.stopMic()
      void beginMic()
    }
  }

  async function getSynth() {
    try {
      const context = await engine.resumeFromGesture()
      synth.current ??= new ReferenceSynth(context, engine.referenceOutput)
      synth.current.setVolume(settingsRef.current.referenceVolume)
      synth.current.setTimbre(settingsRef.current.timbre)
      return synth.current
    } catch {
      setNotice('audioFailed')
      return undefined
    }
  }

  function setReference(midi: number) {
    recordingTarget.current = midi
    setReferenceMidi(midi)
  }

  function trackReferenceCue(midi: number, until: number) {
    recordingTarget.current = midi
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
      const targetMidi = recordingTarget.current ?? settingsRef.current.targetMidi
      const capture = startRecording(input)
      activeRecording.current = capture
      setNotice(undefined)
      setRecordedAt(performance.now())
      setRecording('active')
      savingRecording.current = capture.finished.then(async audio => {
        setRecording('saving')
        const clip: Clip = {
          ...audio, createdAt, targetMidi, label: copy.t.recording, source: 'recording',
          mimeType: audio.blob.type, id: crypto.randomUUID(),
        }
        try {
          await repository.saveClip(clip)
          setClips(current => [clip, ...current].sort((a, b) => b.createdAt - a.createdAt))
          setNotice('clipSaved')
        } catch {
          setNotice('storageFailed')
        }
      }, () => setNotice('recordingFailed')).finally(() => {
        activeRecording.current = undefined
        savingRecording.current = undefined
        setRecording('idle')
      })
    } catch {
      setNotice('recordingFailed')
    }
  }

  async function prepareRefresh() {
    synth.current?.stopAll()
    engine.stopMic()
    await Promise.all([savingRecording.current, flushProgress()])
  }

  async function renameClip(clip: Clip, label: string) {
    try {
      const updated = { ...clip, label }
      await repository.saveClip(updated)
      setClips(current => current.map(item => item.id === clip.id ? updated : item))
      return true
    } catch {
      setNotice('storageFailed')
      return false
    }
  }

  async function deleteClip(id: string) {
    try {
      await repository.deleteClip(id)
      setClips(current => current.filter(clip => clip.id !== id))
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

  return {
    settings, copy, updateSettings, engine, updateMic, getSynth, history,
    referenceMidi, setReference, trackReferenceCue, setRecordingTarget: (midi?: number) => { recordingTarget.current = midi },
    silence: () => synth.current?.stopAll(),
    mic, micUsed, beginMic, stopMic: () => engine.stopMic(), notice, dismissNotice: () => setNotice(undefined), prepareRefresh,
    recording, recordedAt, toggleRecording, stopRecording, clips, renameClip, deleteClip, exportMetadata,
    progress,
  }
}

export type Studio = ReturnType<typeof useStudio>
