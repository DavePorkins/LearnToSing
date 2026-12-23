import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { estimateClipKeys } from '../audio/clipAnalysis'
import type { ClipAnalysisResult, ClipNote } from '../audio/clipAnalysis'
import { ClipPlayer } from '../audio/clipPlayer'
import type { PlaybackSettings } from '../audio/clipPlayer'
import { ClipCanvas } from './ClipCanvas'
import { PianoBar } from './PianoBar'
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

export function ClipStudio({ studio, session, blocked, onLive }: Props) {
  const { copy } = studio
  const { t } = copy
  const [result, setResult] = useState<ClipAnalysisResult>()
  const [failed, setFailed] = useState(false)
  const [hold, setHold] = useState(false)
  const [notes, setNotes] = useState<ClipNote[]>([])
  const [selected, setSelected] = useState<ClipNote>()
  const audition = useRef(0)
  const keys = useMemo(() => result?.notes === notes ? result.keys : estimateClipKeys(notes), [notes, result])

  useEffect(() => {
    const { buffer } = session
    const worker = new Worker(new URL('./clipWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<ClipAnalysisResult>) => {
      setNotes(data.notes)
      setResult(data)
      worker.terminate()
    }
    worker.onerror = () => {
      setFailed(true)
      worker.terminate()
    }
    // Transfer only a mono analysis copy. Playback keeps the original channels.
    const samples = new Float32Array(buffer.length)
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const input = buffer.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) samples[i] += input[i] / buffer.numberOfChannels
    }
    worker.postMessage({ samples, sampleRate: buffer.sampleRate }, [samples.buffer])
    return () => {
      audition.current++
      worker.terminate()
    }
  }, [session])

  function choose(note?: ClipNote) {
    setSelected(note)
    const request = ++audition.current
    if (note) void studio.getSynth().then(synth => {
      if (request === audition.current) synth?.playNote(note.midi, 0.6)
    })
  }

  function adjust(delta: number) {
    if (!selected) return
    const updated = { ...selected, midi: selected.midi + delta }
    setNotes(notes.map(note => note === selected ? updated : note))
    choose(updated)
  }

  return <section className="view clip-studio" aria-label={t.clipPlayer(session.label)}>
    <div className="clip-heading">
      <button type="button" className="studio-pill" onClick={onLive}>{t.backLive}</button>
      <strong title={session.label}>{session.label}</strong>
      {keys.length > 0 && <span className="clip-keys" title={t.keyEstimate}>
        {t.keyEstimate} {keys.slice(0, 2).map(key =>
          copy.pitchClass(key.rootMidi) + t.keySeparator + t.scales[key.kind]).join(' · ')}
      </span>}
    </div>
    {result ? <>
      <ClipTransport studio={studio} session={session} blocked={blocked} result={result}
        notes={notes} selected={selected} choose={choose} />
      <div className="clip-edit">
        {selected ? <>
          <strong>{copy.note(selected.midi)}</strong>
          <button type="button" className="studio-pill" onClick={() => {
            setNotes(notes.filter(note => note !== selected))
            choose()
          }}>{t.ignoreNote}</button>
          <button type="button" className="studio-pill" disabled={selected.midi < 36}
            onClick={() => adjust(-12)}>{t.octaveDown}</button>
          <button type="button" className="studio-pill" disabled={selected.midi > 96}
            onClick={() => adjust(12)}>{t.octaveUp}</button>
          <button type="button" className="studio-pill" aria-label={t.close} onClick={() => choose()}>×</button>
        </> : <span className="secondary">{t.clipHint}</span>}
      </div>
      <PianoBar studio={studio} offline blocked={blocked} target={selected?.midi} hold={hold}
        onToggleHold={() => setHold(value => !value)} trainerActive={false} />
    </> : <p role="status">{failed ? t.clipFailed : t.clipLoading}</p>}
  </section>
}

function ClipTransport({ studio, session, blocked, result, notes, selected, choose }: Omit<Props, 'onLive'> & {
  result: ClipAnalysisResult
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
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [span, setSpan] = useState(Math.min(6, duration))
  const [settings, setSettings] = useState<PlaybackSettings>({ speed: 1, reverse: false })
  const { speed, reverse, a, b } = settings
  const zoom = useCallback((seconds: number) => setSpan(Math.min(duration, Math.max(0.5, seconds))), [duration])

  const pause = useCallback(() => {
    if (player.playing) setPosition(player.pause())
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

  function play(time: number, options = settings) {
    setFailed(false)
    try {
      if (studio.mic !== 'off') engine.stopMic()
      void engine.resumeFromGesture().catch(() => { pause(); setFailed(true) })
      player.play(time, options)
      setPlaying(true)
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

  return <>
    <ClipCanvas studio={studio} result={result} notes={notes} selected={selected} choose={choose}
      settings={settings} position={position} span={span} zoom={zoom} pause={pause} seek={setPosition} />
    <div className="clip-timeline">
      <time>{copy.clipTime(position)}</time>
      <input type="range" min={0} max={duration} step="any" value={position} aria-label={t.clipPosition}
        aria-valuetext={copy.clipTime(position)} onChange={event => {
          pause()
          setPosition(event.currentTarget.valueAsNumber)
        }} />
      <time>{copy.clipTime(duration)}</time>
    </div>
    <div className="clip-tools">
      <div className="clip-group">
        <button type="button" className="studio-pill primary" aria-label={playing ? t.pause : t.play}
          onClick={() => playing ? pause() : play(position)}>{playing ? 'Ⅱ' : reverse ? '◀' : '▶'}</button>
        <button type="button" className="studio-pill" aria-pressed={reverse}
          onClick={() => change({ reverse: !reverse })}>{t.reverse}</button>
        <div className="studio-select">
          <select aria-label={t.clipSpeed} value={speed} title={t.clipSpeed}
            onChange={event => change({ speed: Number(event.currentTarget.value) })}>
            {speeds}
          </select>
        </div>
      </div>
      <div className="segmented-control">
        <button type="button" aria-label={t.zoomOut} disabled={span >= duration} onClick={() => zoom(span * 2)}>−</button>
        <button type="button" aria-label={t.fullClip} title={t.fullClip} onClick={() => zoom(duration)}>
          {span === duration ? t.zooms.full : copy.number(span, 1) + ' s'}
        </button>
        <button type="button" aria-label={t.zoomIn} disabled={span <= 0.5} onClick={() => zoom(span / 2)}>+</button>
      </div>
      <div className="clip-group">
        <button type="button" className="studio-pill" aria-pressed={a !== undefined} disabled={position >= duration}
          onClick={() => change({ a: position, b: undefined })}>{t.setA}{a !== undefined && ' ' + copy.clipTime(a)}</button>
        <button type="button" className="studio-pill" aria-pressed={b !== undefined}
          disabled={a === undefined || position <= a} onClick={() => change({ b: position })}>
          {t.setB}{b !== undefined && ' ' + copy.clipTime(b)}
        </button>
        <button type="button" className="studio-pill" disabled={a === undefined} aria-label={t.clearLoop}
          title={t.clearLoop} onClick={() => change({ a: undefined, b: undefined })}>×</button>
      </div>
    </div>
    {speed < 1 && <p className="secondary small clip-speed-hint">{t.lowerPitch}</p>}
    {failed && <p role="alert">{t.audioFailed}</p>}
  </>
}
