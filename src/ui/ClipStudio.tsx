import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { estimateClipKeys, isClipNoteSounding } from '../audio/clipAnalysis'
import type { ClipKey, ClipNote } from '../audio/clipAnalysis'
import { ClipPlayer, monoPcm, setLoopPoint } from '../audio/clipPlayer'
import type { PlaybackSettings } from '../audio/clipPlayer'
import { ClipTranscriptionPlayer } from '../audio/clipTranscriptionPlayer'
import type { ClipAudioSource } from '../audio/clipTranscriptionPlayer'
import type { ReferenceSynth } from '../audio/synth'
import { ClipCanvas } from './ClipCanvas'
import type { ClipTouchMode } from './ClipCanvas'
import { MicrotonalKeyboard } from './MicrotonalKeyboard'
import { PianoBar } from './PianoBar'
import type { ClipDisplayAnalysis, ClipWorkerResponse } from './clipWorker'
import type { Studio } from './useStudio'

export interface ClipSession {
  context: AudioContext
  buffer: AudioBuffer
  label: string
}

interface Props {
  studio: Studio
  session: ClipSession
  blocked: boolean
  onLive: () => void
}

type AnalysisMode = 'fast' | 'neural'
const emptyNotes: ClipNote[] = []

export function ClipStudio({ studio, session, blocked, onLive }: Props) {
  const { copy } = studio
  const { t } = copy
  const [result, setResult] = useState<ClipDisplayAnalysis>()
  const [failed, setFailed] = useState(false)
  const [neural, setNeural] = useState<{ notes: ClipNote[]; keys: ClipKey[] }>()
  const [unavailable, setUnavailable] = useState(false)
  const [useNeural, setUseNeural] = useState(true)
  const [span, setSpan] = useState(Math.min(6, session.buffer.duration))
  const fullSpan = session.buffer.duration * 2
  const zoom = useCallback((seconds: number) => setSpan(Math.min(fullSpan, Math.max(0.5, seconds))), [fullSpan])
  const audition = useRef(0)
  const mode = useNeural && neural ? 'neural' : 'fast'
  const analysis = mode === 'neural' ? neural : result
  const notes = analysis?.notes ?? emptyNotes
  const keys = useMemo(() => analysis?.keys ?? estimateClipKeys(notes), [notes, analysis])
  const analyzing = useNeural && !neural && !unavailable

  useEffect(() => {
    const { buffer } = session
    const worker = new Worker(new URL('./clipWorker.ts', import.meta.url), { type: 'module' })
    let fastDelivered = false
    worker.onmessage = ({ data }: MessageEvent<ClipWorkerResponse>) => {
      if (data.type === 'fast') {
        fastDelivered = true
        setResult(data.result)
        return
      }
      if (data.type === 'polyphonic') setNeural(data)
      else setUnavailable(true)
      worker.terminate()
    }
    worker.onerror = () => {
      if (fastDelivered) setUnavailable(true)
      else setFailed(true)
      worker.terminate()
    }
    // Transfer only a mono analysis copy. Playback keeps the original channels.
    const samples = monoPcm(buffer)
    worker.postMessage({ samples, sampleRate: buffer.sampleRate }, [samples.buffer])
    return () => {
      audition.current++
      worker.terminate()
    }
  }, [session])

  function auditionPitch(midi: number) {
    const request = ++audition.current
    void studio.getSynth().then(synth => {
      if (request === audition.current) synth?.playNote(midi, 1.35)
    })
  }

  return <section className="view clip-studio" aria-label={t.clipPlayer(session.label)}>
    <div className="clip-heading">
      <button type="button" className="studio-pill" onClick={onLive}>{t.backLive}</button>
      <strong title={session.label}>{session.label}</strong>
      {result && <>
        {keys.length > 0 && <span className="clip-keys" title={t.keyEstimate}>
          <span className="sr-only">{t.keyEstimate} </span>
          {keys.slice(0, 1).map(key => copy.pitchClass(key.rootMidi) + t.keySeparator + t.scales[key.kind]).join(' · ')}
        </span>}
        {result.bpm && <span className="clip-tempo" title={t.clipTempoEstimate}>
          {t.clipBpm(copy.number(result.bpm.bpm, 0))}
        </span>}
        <button type="button" className="studio-pill" aria-label={t.fullClip} title={t.fullClip}
          onClick={() => zoom(fullSpan)}>{span === fullSpan ? t.zooms.full : t.seconds(copy.number(span, 1))}</button>
      </>}
    </div>
    {result ? <>
      <span role="status" className="sr-only">
        {unavailable ? t.clipPolyphonyUnavailable : analyzing ? t.clipAnalyzingPolyphony : ''}
      </span>
      <ClipTransport studio={studio} session={session} blocked={blocked} result={result}
        notes={notes} auditionPitch={auditionPitch} span={span} zoom={zoom}
        modeButton={<button type="button" className="studio-pill clip-analysis-mode" aria-pressed={useNeural && !unavailable}
          aria-label={t.clipPolyphonic} aria-busy={analyzing} disabled={unavailable}
          title={unavailable ? t.clipPolyphonyUnavailable : t.clipPolyphonicHint}
          onClick={() => setUseNeural(value => !value)}>
          {analyzing ? t.clipAnalyzingPolyphony : mode === 'neural' ? t.clipPolyphonic : t.clipFast}
        </button>} />
    </> : <p role="status">{failed ? t.clipFailed : t.clipLoading}</p>}
  </section>
}

function ClipTransport({ studio, session, blocked, result, notes, auditionPitch, span, zoom, modeButton }: Omit<Props, 'onLive'> & {
  span: number
  zoom: (seconds: number) => void
  result: ClipDisplayAnalysis
  notes: ClipNote[]
  auditionPitch: (midi: number) => void
  modeButton: ReactNode
}) {
  const { copy, engine } = studio
  const { t } = copy
  const duration = session.buffer.duration
  const speeds = useMemo(() => [0.5, 0.75, 1].map(value =>
    <option key={value} value={value}>{copy.number(value, 2)}×</option>), [copy])
  const [player] = useState(() => new ClipPlayer(session.context, session.buffer))
  const [transcription] = useState(() => new ClipTranscriptionPlayer())
  const synthRef = useRef<ReferenceSynth | undefined>(undefined)
  const [audioSource, setAudioSource] = useState<ClipAudioSource>('original')
  const [touchMode, setTouchMode] = useState<ClipTouchMode>('brush')
  const audioSourceRef = useRef<ClipAudioSource>('original')
  const notesRef = useRef(notes)
  const reverseRef = useRef(false)
  audioSourceRef.current = audioSource
  notesRef.current = notes
  const [position, setPosition] = useState(0)
  const [hold, setHold] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [requestedSpeed, requestSpeed] = useState<number>()
  const [settings, setSettings] = useState<PlaybackSettings>({ speed: 1, reverse: false })
  const { speed, reverse, a, b } = settings
  reverseRef.current = reverse
  const soundingMidis = useMemo(() => {
    const sounding = new Set<number>()
    for (const note of notes) {
      if (note.startSec > position) break
      if (isClipNoteSounding(note, position, reverse)) sounding.add(note.midi)
    }
    return [...sounding]
  }, [notes, position, reverse])
  // With a centered cursor the full clip fits even when stopped at either end.
  const fullSpan = duration * 2

  const pause = useCallback(() => {
    if (player.playing) setPosition(player.position)
    player.pause()
    transcription.stop(synthRef.current)
    setPlaying(false)
  }, [player, transcription])

  useEffect(() => {
    player.setMixGain(audioSource === 'original' ? 1 : audioSource === 'mix' ? 0.48 : 0)
    if (audioSource === 'original') {
      transcription.stop(synthRef.current)
    } else if (playing && !synthRef.current) {
      void studio.getSynth().then(s => { synthRef.current = s })
    }
  }, [audioSource, player, transcription, playing, studio])

  useEffect(() => {
    if (blocked) pause()
    else if (studio.mic !== 'off') engine.stopMic()
  }, [blocked, studio.mic, engine, pause])

  useEffect(() => {
    const hide = () => { if (document.hidden) pause() }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      transcription.stop(synthRef.current)
      player.dispose()
    }
  }, [player, transcription, pause])

  useEffect(() => {
    if (!playing) {
      transcription.stop(synthRef.current)
      return
    }
    let frame: number
    function tick() {
      const pos = player.position
      setPosition(pos)
      const source = audioSourceRef.current
      const gain = source === 'piano' ? 1.0 : source === 'mix' ? 0.85 : 0
      transcription.sync(pos, player.playing, reverseRef.current, notesRef.current, synthRef.current, gain)
      if (player.playing) frame = requestAnimationFrame(tick)
      else {
        transcription.stop(synthRef.current)
        setPlaying(false)
      }
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      transcription.stop(synthRef.current)
    }
  }, [playing, player, transcription])

  async function play(time: number, options = settings) {
    setFailed(false)
    try {
      if (studio.mic !== 'off') engine.stopMic()
      if (session.context.state !== 'running') await engine.resumeFromGesture()
      if (audioSourceRef.current !== 'original' && !synthRef.current) {
        synthRef.current = await studio.getSynth()
      }
      player.setMixGain(audioSourceRef.current === 'original' ? 1 : audioSourceRef.current === 'mix' ? 0.48 : 0)
      player.play(time, options)
      setPlaying(true)
    } catch {
      pause()
      setFailed(true)
    }
  }

  function auditionBrush(startSec: number, endSec: number, bandMidi: number) {
    if (blocked || document.hidden) return
    try {
      if (session.context.state === 'suspended') void engine.resumeFromGesture().catch(() => setFailed(true))
      player.auditionSegment(startSec, endSec, bandMidi, 2.0)
    } catch {
      setFailed(true)
    }
  }

  function seek(time: number) {
    setPosition(time)
    if (player.playing) play(time)
  }

  function scrub(time: number, velocity: number, bandMidi?: number) {
    if (blocked || document.hidden) return
    try {
      if (session.context.state === 'suspended') void engine.resumeFromGesture().catch(() => setFailed(true))
      transcription.stop(synthRef.current)
      player.scrub(time, velocity, bandMidi)
      setPlaying(false)
      setPosition(time)
    } catch {
      pause()
      setFailed(true)
    }
  }

  function endScrub(time: number) {
    if (blocked || document.hidden) return pause()
    try {
      player.endScrub(time, settings)
      setPlaying(player.playing)
      setPosition(player.position)
    } catch {
      pause()
      setFailed(true)
    }
  }

  function change(update: Partial<PlaybackSettings>) {
    const next = { ...settings, ...update }
    setSettings(next)
    if (player.playing) play(player.position, next)
  }

  const applySpeed = useEffectEvent((speed: number) => {
    requestSpeed(undefined)
    change({ speed })
  })

  useEffect(() => {
    if (requestedSpeed === undefined) return
    if (player.hasSpeed(requestedSpeed)) {
      applySpeed(requestedSpeed)
      return
    }
    // Keep playing at the previous speed while the worker renders the new one.
    const worker = new Worker(new URL('./clipWorker.ts', import.meta.url), { type: 'module' })
    const fail = () => {
      requestSpeed(undefined)
      setFailed(true)
    }
    worker.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      try {
        player.cacheStretch(requestedSpeed, data)
        applySpeed(requestedSpeed)
      } catch {
        fail()
      }
    }
    worker.onerror = fail
    const samples = monoPcm(session.buffer)
    worker.postMessage({ samples, sampleRate: session.buffer.sampleRate, speed: requestedSpeed }, [samples.buffer])
    return () => worker.terminate()
  }, [requestedSpeed, player, session.buffer])

  const clearLoop = a !== undefined && <button type="button" className="studio-pill clip-clear" aria-label={t.clearLoop}
    title={t.clearLoop} onClick={() => change({ a: undefined, b: undefined })}>×</button>
  return <>
    <div className="clip-ab-bar">
      {modeButton}
      <div className="segmented-control clip-ab-control" role="group" aria-label={t.clipPlaybackSource}>
        {(['original', 'piano', 'mix'] as const).map(src => (
          <button key={src} type="button" aria-pressed={audioSource === src}
            title={t.clipSourceHint}
            onClick={() => {
              setAudioSource(src)
              if (src !== 'original' && !synthRef.current) void studio.getSynth().then(s => { synthRef.current = s })
            }}>
            {t.clipSources[src]}
          </button>
        ))}
      </div>
      <div className="segmented-control clip-touch-control" role="group" aria-label={t.clipTouchLabel}>
        <button type="button" aria-pressed={touchMode === 'brush'} title={t.clipBrushHint}
          onClick={() => setTouchMode('brush')}>{t.clipBrush}</button>
        <button type="button" aria-pressed={touchMode === 'pianoSnap'} title={t.clipPianoSnapHint}
          onClick={() => setTouchMode('pianoSnap')}>{t.clipPianoSnap}</button>
      </div>
    </div>
    <ClipCanvas studio={studio} result={result} notes={notes} auditionPitch={auditionPitch} auditionBrush={auditionBrush}
      touchMode={touchMode} settings={settings} position={position} span={span} zoom={zoom} scrub={scrub} endScrub={endScrub} seek={seek}>
      {clearLoop}
    </ClipCanvas>
    <div className="clip-tools">
      <div className="clip-group">
        <button type="button" className="studio-pill primary" disabled={!playing && requestedSpeed !== undefined}
          aria-label={playing ? t.pause : requestedSpeed !== undefined ? t.stretching : t.play}
          onClick={() => playing ? pause() : play(position)}>{playing ? 'Ⅱ' : requestedSpeed !== undefined ? '…' : reverse ? '◀' : '▶'}</button>
        <button type="button" className="studio-pill" aria-pressed={reverse} title={t.reverse} aria-label={t.reverse}
          onClick={() => change({ reverse: !reverse })}>⇄<span>{t.reverse}</span></button>
        <div className="studio-select" aria-busy={requestedSpeed !== undefined}>
          <select aria-label={t.clipSpeed} value={requestedSpeed ?? speed} title={t.clipSpeed}
            onChange={event => requestSpeed(Number(event.currentTarget.value))}>
            {speeds}
          </select>
        </div>
      </div>
      <div className="segmented-control">
        <button type="button" aria-label={t.zoomOut} disabled={span >= fullSpan} onClick={() => zoom(span * 2)}>−</button>
        <button type="button" aria-label={t.zoomIn} disabled={span <= 0.5} onClick={() => zoom(span / 2)}>+</button>
      </div>
      <div className="clip-group">
        {(['a', 'b'] as const).map(point => {
          const time = settings[point]
          const label = (point === 'a' ? t.setA : t.setB) + (time === undefined ? '' : ' ' + copy.clipTime(time))
          return <button key={point} type="button" className="studio-pill" aria-pressed={time !== undefined}
            title={label} aria-label={label} onClick={() => change(setLoopPoint(settings, point, position))}>
            <span>{label}</span><span className="clip-short">{t.loopPoints[point]}</span>
          </button>
        })}
        {clearLoop}
      </div>
    </div>
    {requestedSpeed !== undefined && <span role="status" className="sr-only">{t.stretching}</span>}
    {failed && <p role="alert">{t.audioFailed}</p>}
    {studio.settings.tuning !== '12-edo'
      ? <MicrotonalKeyboard studio={studio} offline blocked={blocked}
        detectedMidis={soundingMidis} hold={hold} onToggleHold={() => setHold(value => !value)} trainerActive={false} />
      : <PianoBar studio={studio} offline blocked={blocked}
        detectedMidis={soundingMidis} hold={hold} onToggleHold={() => setHold(value => !value)} trainerActive={false} />}
  </>
}
