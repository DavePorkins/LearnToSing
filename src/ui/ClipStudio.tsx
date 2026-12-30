import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { clipHighMidi, clipLowMidi, estimateClipKeys, isClipNoteSounding } from '../audio/clipAnalysis'
import type { ClipKey, ClipNote } from '../audio/clipAnalysis'
import { ClipPlayer, monoPcm, setLoopPoint } from '../audio/clipPlayer'
import type { PlaybackSettings } from '../audio/clipPlayer'
import { ClipCanvas } from './ClipCanvas'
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
  const [edits, setEdits] = useState<Partial<Record<AnalysisMode, ClipNote[]>>>({})
  const [selection, setSelection] = useState<{ mode: AnalysisMode; note: ClipNote }>()
  const [span, setSpan] = useState(Math.min(6, session.buffer.duration))
  const fullSpan = session.buffer.duration * 2
  const zoom = useCallback((seconds: number) => setSpan(Math.min(fullSpan, Math.max(0.5, seconds))), [fullSpan])
  const audition = useRef(0)
  const mode = useNeural && neural ? 'neural' : 'fast'
  const analysis = mode === 'neural' ? neural : result
  const notes = edits[mode] ?? analysis?.notes ?? emptyNotes
  const selected = selection?.mode === mode ? selection.note : undefined
  const keys = useMemo(() => analysis?.notes === notes ? analysis.keys : estimateClipKeys(notes), [notes, analysis])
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

  function choose(note?: ClipNote) {
    setSelection(note && { mode, note })
    const request = ++audition.current
    if (note) void studio.getSynth().then(synth => {
      if (request === audition.current) synth?.playNote(note.midi, 0.6)
    })
  }

  function adjust(delta: number) {
    if (!selected) return
    const updated = { ...selected, midi: selected.midi + delta }
    setEdits(current => ({ ...current, [mode]: notes.map(note => note === selected ? updated : note) }))
    choose(updated)
  }

  return <section className="view clip-studio" aria-label={t.clipPlayer(session.label)}>
    <div className="clip-heading">
      <button type="button" className="studio-pill" onClick={onLive}>{t.backLive}</button>
      <strong title={session.label}>{session.label}</strong>
      {result && <button type="button" className="studio-pill" aria-label={t.fullClip} title={t.fullClip}
        onClick={() => zoom(fullSpan)}>{span === fullSpan ? t.zooms.full : t.seconds(copy.number(span, 1))}</button>}
    </div>
    {result ? <>
      <div className="clip-metadata">
        <button type="button" className="studio-pill clip-analysis-mode" aria-pressed={useNeural && !unavailable}
          aria-label={t.clipPolyphonic} aria-busy={analyzing} disabled={unavailable}
          title={unavailable ? t.clipPolyphonyUnavailable : t.clipPolyphonic}
          onClick={() => setUseNeural(value => !value)}>
          {analyzing ? t.clipAnalyzingPolyphony : mode === 'neural' ? t.clipPolyphonic : t.clipFast}
        </button>
        <span role="status" className="sr-only">
          {unavailable ? t.clipPolyphonyUnavailable : analyzing ? t.clipAnalyzingPolyphony : ''}
        </span>
        {keys.length > 0 && <span className="clip-keys" title={t.keyEstimate}>
          <span className="sr-only">{t.keyEstimate} </span>
          {keys.slice(0, 2).map(key => copy.pitchClass(key.rootMidi) + t.keySeparator + t.scales[key.kind]).join(' · ')}
        </span>}
        {result.bpm && <span className="clip-tempo" title={t.clipTempoEstimate}>
          {t.clipBpm(copy.number(result.bpm.bpm, 0))}
        </span>}
      </div>
      <ClipTransport studio={studio} session={session} blocked={blocked} result={result}
        notes={notes} selected={selected} choose={choose} span={span} zoom={zoom}>
        {selected && <div className="clip-edit">
          <strong>{copy.note(selected.midi)}</strong>
          <button type="button" className="studio-pill" disabled={selected.midi - 12 < clipLowMidi}
            onClick={() => adjust(-12)}>{t.octaveDown}</button>
          <button type="button" className="studio-pill" disabled={selected.midi + 12 > clipHighMidi}
            onClick={() => adjust(12)}>{t.octaveUp}</button>
          <button type="button" className="studio-pill" onClick={() => {
            setEdits(current => ({ ...current, [mode]: notes.filter(note => note !== selected) }))
            choose()
          }}>{t.ignoreNote}</button>
          <button type="button" className="studio-pill" aria-label={t.close} onClick={() => choose()}>×</button>
        </div>}
      </ClipTransport>
    </> : <p role="status">{failed ? t.clipFailed : t.clipLoading}</p>}
  </section>
}

function ClipTransport({ studio, session, blocked, result, notes, selected, choose, children, span, zoom }: Omit<Props, 'onLive'> & {
  children: ReactNode
  span: number
  zoom: (seconds: number) => void
  result: ClipDisplayAnalysis
  notes: ClipNote[]
  selected?: ClipNote
  choose: (note?: ClipNote) => void
}) {
  const { copy, engine } = studio
  const { t } = copy
  const duration = session.buffer.duration
  const speeds = useMemo(() => [0.5, 0.75, 1].map(value =>
    <option key={value} value={value}>{copy.number(value, 2)}×</option>), [copy])
  const [player] = useState(() => new ClipPlayer(session.context, session.buffer))
  const [position, setPosition] = useState(0)
  const [hold, setHold] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [requestedSpeed, requestSpeed] = useState<number>()
  const [settings, setSettings] = useState<PlaybackSettings>({ speed: 1, reverse: false })
  const { speed, reverse, a, b } = settings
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
    setPlaying(false)
  }, [player])

  useEffect(() => {
    if (blocked) pause()
    else if (studio.mic !== 'off') engine.stopMic()
  }, [blocked, studio.mic, engine, pause])

  useEffect(() => {
    const hide = () => { if (document.hidden) pause() }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      player.dispose()
    }
  }, [player, pause])

  useEffect(() => {
    if (!playing) return
    let frame: number
    function tick() {
      setPosition(player.position)
      if (player.playing) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [playing, player])

  async function play(time: number, options = settings) {
    setFailed(false)
    try {
      if (studio.mic !== 'off') engine.stopMic()
      if (session.context.state !== 'running') await engine.resumeFromGesture()
      player.play(time, options)
      setPlaying(true)
    } catch {
      pause()
      setFailed(true)
    }
  }

  function seek(time: number) {
    setPosition(time)
    if (player.playing) play(time)
  }

  function scrub(time: number, velocity: number) {
    if (blocked || document.hidden) return
    try {
      if (session.context.state === 'suspended') void engine.resumeFromGesture().catch(() => setFailed(true))
      player.scrub(time, velocity)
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
    <ClipCanvas studio={studio} result={result} notes={notes} selected={selected} choose={choose}
      settings={settings} position={position} span={span} zoom={zoom} scrub={scrub} endScrub={endScrub} seek={seek}>
      {children}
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
      ? <MicrotonalKeyboard studio={studio} offline blocked={blocked} target={selected?.midi}
        detectedMidis={soundingMidis} hold={hold} onToggleHold={() => setHold(value => !value)} trainerActive={false} />
      : <PianoBar studio={studio} offline blocked={blocked} target={selected?.midi}
        detectedMidis={soundingMidis} hold={hold} onToggleHold={() => setHold(value => !value)} trainerActive={false} />}
  </>
}
