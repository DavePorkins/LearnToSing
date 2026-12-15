import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioEngine } from '../audio/audioEngine'
import type { MicOptions } from '../audio/micOptions'
import type { PitchFrame } from '../audio/pitchProtocol'
import { recordSnapshot, startRecording } from '../audio/recorder'
import type { ActiveRecording, RecordedAudio } from '../audio/recorder'
import { ReferenceSynth } from '../audio/synth'
import { canScore, evaluatePitch, practicePhase, referenceSeconds } from '../curriculum/evaluator'
import type { PracticeRun } from '../curriculum/evaluator'
import { locale } from '../i18n'
import type { Locale } from '../i18n'
import { ClipRepository, defaultSettings } from '../storage/db'
import type { Clip, UserSettings } from '../storage/db'

export type MicState = Parameters<Parameters<AudioEngine['onMicState']>[0]>[0]
type Notice = 'micInterrupted' | 'micDenied' | 'micMissing' | 'micFailed' | 'audioFailed'
  | 'recordingFailed' | 'snapshotFailed' | 'storageFailed' | 'clipSaved'

export class PitchHistory {
  readonly frames = new Array<PitchFrame | undefined>(320)
  private cursor = 0

  push(frame: PitchFrame) {
    this.frames[this.cursor] = frame
    this.cursor = (this.cursor + 1) % this.frames.length
  }

  at(index: number) {
    return this.frames[(this.cursor + index) % this.frames.length]
  }

  clear() {
    this.frames.fill(undefined)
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

export function useStudio() {
  const [engine] = useState(() => new AudioEngine())
  const [repository] = useState(() => new ClipRepository())
  const [history] = useState(() => new PitchHistory())
  const [settings, setSettings] = useState(defaultSettings)
  const [ready, setReady] = useState(false)
  const [clips, setClips] = useState<Clip[]>([])
  const [notice, setNotice] = useState<Notice>()
  const [mic, setMic] = useState<MicState>('off')
  const [recording, setRecording] = useState<'idle' | 'active' | 'saving'>('idle')
  const [savingSnapshot, setSavingSnapshot] = useState(false)
  const [run, setRun] = useState<PracticeRun>()
  const [live, setLive] = useState<{ frame?: PitchFrame; now: number; held: number; best: number }>(
    { now: 0, held: 0, best: 0 },
  )
  const settingsRef = useRef(settings)
  const preLoadSettings = useRef<Partial<UserSettings>>({})
  const synth = useRef<ReferenceSynth | undefined>(undefined)
  const activeRecording = useRef<ActiveRecording | undefined>(undefined)
  const snapshotInFlight = useRef(false)
  const practiceToken = useRef(0)
  const activeRun = useRef<PracticeRun | undefined>(undefined)
  const latest = useRef<PitchFrame | undefined>(undefined)
  const steady = useRef({ since: 0, last: 0, held: 0, best: 0 })
  const copy = useMemo(() => locale(settings.language, settings.notation), [settings.language, settings.notation])

  useEffect(() => {
    let current = true
    repository.loadSettings().then(saved => {
      if (!current) return
      const value = { ...saved, ...preLoadSettings.current }
      settingsRef.current = value
      engine.updateOptions(value.mic)
      setSettings(value)
      setReady(true)
    }).catch(() => { if (current) setNotice('storageFailed') })
    repository.listClips().then(saved => {
      if (current) setClips(clips => [...clips, ...saved.filter(clip => !clips.some(existing => existing.id === clip.id))])
    }).catch(() => { if (current) setNotice('storageFailed') })
    return () => { current = false }
  }, [repository, engine])

  useEffect(() => {
    document.documentElement.lang = settings.language
  }, [settings.language])

  useEffect(() => {
    if (ready) repository.saveSettings(settings).catch(() => setNotice('storageFailed'))
  }, [ready, settings, repository])

  useEffect(() => {
    const unbindFrames = engine.onFrame(frame => {
      latest.current = frame
      history.push(frame)
      const { targetMidi, octaveFlexible } = settingsRef.current
      const hit = canScore(activeRun.current, frame.timestamp)
        && evaluatePitch(frame.frequency, targetMidi, octaveFlexible)?.locked
      const duration = steady.current
      if (hit) {
        if (!duration.since || frame.timestamp - duration.last > 0.1) duration.since = frame.timestamp
        duration.held = frame.timestamp - duration.since
        duration.best = Math.max(duration.best, duration.held)
      } else {
        duration.since = 0
        duration.held = 0
      }
      duration.last = frame.timestamp
    })
    const unbindState = engine.onMicState(state => {
      setMic(state)
      if (state !== 'off' && state !== 'interrupted') return
      activeRecording.current?.stop(true)
      latest.current = undefined
      history.clear()
      ++practiceToken.current
      activeRun.current = undefined
      setRun(undefined)
      steady.current = { since: 0, last: 0, held: 0, best: 0 }
      setLive({ now: engine.currentTime, held: 0, best: 0 })
      synth.current?.stopAll()
      if (state === 'interrupted') setNotice('micInterrupted')
    })
    const visibility = () => {
      engine.handleVisibility(document.hidden)
      if (document.hidden) synth.current?.stopAll()
    }
    const hide = () => {
      engine.handleVisibility(true)
      synth.current?.stopAll()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      unbindFrames()
      unbindState()
      engine.stopMic()
      synth.current?.stopAll()
    }
  }, [engine, history])

  useEffect(() => {
    if (mic !== 'on' && !run) return
    const update = () => setLive({
      frame: latest.current,
      now: engine.currentTime,
      held: steady.current.held,
      best: steady.current.best,
    })
    update()
    const timer = window.setInterval(update, 50)
    return () => window.clearInterval(timer)
  }, [engine, mic, run])

  function updateSettings(update: Partial<UserSettings>) {
    if (!ready) preLoadSettings.current = { ...preLoadSettings.current, ...update }
    const value = { ...settingsRef.current, ...update }
    settingsRef.current = value
    setSettings(value)
    engine.updateOptions(value.mic)
    synth.current?.setVolume(value.referenceVolume)
    synth.current?.setTimbre(value.timbre)
  }

  async function beginMic() {
    setNotice(undefined)
    try {
      return await engine.startMicFromGesture()
    } catch (error) {
      setNotice(micNotice(error))
      return false
    }
  }

  function updateMic(options: MicOptions) {
    const restart = options.speakerAecMode !== settingsRef.current.mic.speakerAecMode && mic === 'on'
    updateSettings({ mic: options })
    if (restart) {
      engine.stopMic()
      void beginMic()
    }
  }

  async function getSynth() {
    try {
      const context = await engine.resumeFromGesture()
      synth.current ??= new ReferenceSynth(context)
      synth.current.setVolume(settingsRef.current.referenceVolume)
      synth.current.setTimbre(settingsRef.current.timbre)
      return synth.current
    } catch {
      setNotice('audioFailed')
      return undefined
    }
  }

  function stopPractice() {
    ++practiceToken.current
    synth.current?.stopAll()
    activeRun.current = undefined
    setRun(undefined)
    steady.current = { since: 0, last: 0, held: 0, best: 0 }
    setLive({ frame: latest.current, now: engine.currentTime, held: 0, best: 0 })
  }

  async function startPractice() {
    stopPractice()
    const token = practiceToken.current
    // Initiate mic permission and the context resume from the same user gesture.
    if (!(mic === 'on' || await beginMic()) || token !== practiceToken.current) return
    const reference = await getSynth()
    if (!reference || token !== practiceToken.current) return
    const { targetMidi, mode } = settingsRef.current
    const startedAt = mode === 'drone'
      ? reference.startDrone(targetMidi)
      : reference.playNote(targetMidi, referenceSeconds, 'sine')
    const next = { mode, startedAt }
    activeRun.current = next
    setRun(next)
    setLive({ frame: latest.current, now: startedAt, held: 0, best: 0 })
  }

  function setTarget(targetMidi: number) {
    stopPractice()
    updateSettings({ targetMidi: Math.max(36, Math.min(84, targetMidi)) })
  }

  function setFlexible(value: boolean) {
    steady.current = { since: 0, last: 0, held: 0, best: 0 }
    setLive({ frame: latest.current, now: engine.currentTime, held: 0, best: 0 })
    updateSettings({ octaveFlexible: value })
  }

  async function saveAudio(audio: RecordedAudio, meta: Pick<Clip, 'createdAt' | 'targetMidi' | 'source' | 'label'>) {
    const clip: Clip = { ...audio, ...meta, mimeType: audio.blob.type, id: crypto.randomUUID() }
    await repository.saveClip(clip)
    setClips(current => [clip, ...current].sort((a, b) => b.createdAt - a.createdAt))
    setNotice('clipSaved')
  }

  function clipMetadata(source: Clip['source']) {
    return {
      createdAt: Date.now(),
      targetMidi: settingsRef.current.targetMidi,
      source,
      label: source === 'recording' ? copy.t.recording : copy.t.snapshot,
    }
  }

  function toggleRecording() {
    if (activeRecording.current) {
      setRecording('saving')
      activeRecording.current.stop()
      return
    }
    const input = engine.recordingInput
    if (!input) return
    try {
      const meta = clipMetadata('recording')
      const capture = startRecording(input)
      activeRecording.current = capture
      setNotice(undefined)
      setRecording('active')
      void capture.finished.then(async audio => {
        setRecording('saving')
        try {
          await saveAudio(audio, meta)
        } catch {
          setNotice('storageFailed')
        }
      }, () => setNotice('recordingFailed')).finally(() => {
        activeRecording.current = undefined
        setRecording('idle')
      })
    } catch {
      setNotice('recordingFailed')
    }
  }

  async function saveSnapshot() {
    if (snapshotInFlight.current) return
    snapshotInFlight.current = true
    setSavingSnapshot(true)
    setNotice(undefined)
    const meta = clipMetadata('ring5s')
    try {
      const audio = recordSnapshot(await engine.snapshot())
      try {
        await saveAudio(audio, meta)
      } catch {
        setNotice('storageFailed')
      }
    } catch {
      setNotice('snapshotFailed')
    } finally {
      snapshotInFlight.current = false
      setSavingSnapshot(false)
    }
  }

  async function renameClip(clip: Clip, label: string) {
    const updated = { ...clip, label }
    try {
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
      link.download = 'learn-to-sing-metadata.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setNotice('storageFailed')
    }
  }

  const phase = practicePhase(run, live.now)
  const reading = live.frame ? evaluatePitch(live.frame.frequency, settings.targetMidi, settings.octaveFlexible) : undefined
  const scoring = Boolean(live.frame && canScore(run, live.frame.timestamp) && (phase === 'sing' || phase === 'drone'))
  return {
    settings, copy, updateSettings, engine, updateMic, getSynth, history, live, reading, scoring, phase,
    mic, beginMic, stopMic: () => engine.stopMic(), notice, dismissNotice: () => setNotice(undefined),
    startPractice, stopPractice, setTarget, setFlexible, recording, toggleRecording,
    saveSnapshot, savingSnapshot, clips, renameClip, deleteClip, exportMetadata,
  }
}

export type Studio = ReturnType<typeof useStudio>
export type Copy = Locale['t']

