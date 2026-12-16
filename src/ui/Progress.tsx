import { useEffect, useRef, useState } from 'react'
import { nearestMidiAndCents } from '../audio/pitchMath'
import { localDay } from '../storage/progress'
import type { DailyProgress } from '../storage/progress'
import { PitchCanvas } from './PitchCanvas'
import type { MelodyRun } from './PitchCanvas'
import type { Studio } from './useStudio'

const patterns = {
  wave: [0, 2, 4, 7, 4, 2, 0],
  steps: [0, 2, 4, 2, 0],
  arch: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  leap: [0, 12, 0, 12, 0],
}
type Pattern = keyof typeof patterns

function rangeText(copy: Studio['copy'], low?: number, high?: number) {
  return low === undefined || high === undefined ? copy.t.emptyValue
    : copy.t.octaveRange(copy.note(low), copy.note(high))
}

function mostComfortable(days: DailyProgress[]) {
  const votes = new Map<number, number>()
  for (const day of days.slice(0, 7)) {
    for (const [midi, note] of Object.entries(day.notes)) {
      const pitch = Number(midi)
      votes.set(pitch, (votes.get(pitch) ?? 0) + note.holdMs / (1 + note.avgAbsCents / 35))
    }
  }
  let base: number | undefined
  let strongest = 0
  for (const [midi, score] of votes) {
    if (score > strongest) {
      base = midi
      strongest = score
    }
  }
  return base
}

export function Progress({ studio }: { studio: Studio }) {
  const { t } = studio.copy
  const [view, setView] = useState<'progress' | 'rangeExplorer' | 'melody'>('progress')
  const views = ['progress', 'rangeExplorer', 'melody'] as const
  return <section className="view progress-view" aria-label={t.progress}>
    <div className="exercise-nav pills" role="group" aria-label={t.progress}>
      {views.map(item => <button type="button" key={item} aria-pressed={view === item} onClick={() => {
        if (item !== view) studio.silence()
        setView(item)
      }}>{t[item]}</button>)}
    </div>
    {view === 'progress' && <DailySummary studio={studio} />}
    {view === 'rangeExplorer' && <RangeExplorer studio={studio} />}
    {view === 'melody' && <MelodyTrail studio={studio} />}
  </section>
}

function DailySummary({ studio }: { studio: Studio }) {
  const { copy, progress } = studio
  const { t } = copy
  const today = progress.find(day => day.day === localDay())
  const entries = Object.entries(today?.notes ?? {}).filter(([, note]) => note.holdMs > 0).sort(([, a], [, b]) =>
    b.bestStreakMs / (1 + b.avgAbsCents / 25) - a.bestStreakMs / (1 + a.avgAbsCents / 25)).slice(0, 6)
  const longest = Math.max(100, ...entries.map(([, note]) => note.bestStreakMs))
  const practiced = progress.filter(day => day.voicedMs > 0)
  return <>
    <section className="panel" aria-labelledby="today-title">
      <h2 id="today-title">{t.today}</h2>
      <dl className="daily-stats">
        <div><dt>{t.vocalRange}</dt><dd>{rangeText(copy, today?.minMidi, today?.maxMidi)}</dd></div>
        <div><dt>{t.voicedTime}</dt><dd>{copy.clock(Math.floor((today?.voicedMs ?? 0) / 1000))}</dd></div>
        <div><dt>{t.daysPracticed}</dt><dd>{copy.number(practiced.length)}</dd></div>
      </dl>
      <LandmarkList day={today} studio={studio} />
      {entries.length > 0 && <>
        <h3>{t.heldNotes}</h3>
        <ul className="held-notes">
          {entries.map(([key, note]) => {
            const label = copy.note(Number(key))
            return <li key={key}>
              <span>{label}</span>
              <progress max={longest} value={note.bestStreakMs} aria-label={label + ' · ' + t.heldNotes} />
              <span>{t.seconds(copy.number(note.bestStreakMs / 1000, 1))}</span>
              <small>{t.averageError(copy.number(note.avgAbsCents, 1))}</small>
            </li>
          })}
        </ul>
      </>}
    </section>
    {progress.length > 0 ? <section className="panel" aria-labelledby="history-title">
      <h2 id="history-title">{t.history}</h2>
      <ul className="daily-history">{progress.map(day => <li key={day.day}>
        <time dateTime={day.day}>{copy.day(day.day)}</time>
        <span>{rangeText(copy, day.minMidi, day.maxMidi)}</span>
        <span>{copy.clock(Math.floor(day.voicedMs / 1000))}</span>
        {today?.day !== day.day && <LandmarkList day={day} studio={studio} />}
      </li>)}</ul>
    </section> : <p className="empty-state">{t.noProgress}</p>}
  </>
}

function LandmarkList({ day, studio }: { day?: DailyProgress; studio: Studio }) {
  const { copy } = studio
  const kinds = ['rangeLow', 'rangeHigh', 'headVoice'] as const
  const saved = kinds.flatMap(kind => {
    const landmark = day?.landmarks[kind]
    return landmark ? [<span key={kind}>{copy.t[kind]} <strong>{copy.note(landmark.midi)}</strong></span>] : []
  })
  return saved.length ? <p className="landmark-list">{saved}</p> : null
}

type RangeRun = { low?: number; high?: number }

function RangeExplorer({ studio }: { studio: Studio }) {
  const { copy, engine, history } = studio
  const { t } = copy
  const [running, setRunning] = useState(false)
  const [range, setRange] = useState<RangeRun>({})
  const [voiced, setVoiced] = useState(false)
  const run = useRef<RangeRun>({})
  const published = useRef<RangeRun>({})
  useEffect(() => {
    if (!running) return
    const unsubscribe = engine.onFrame(frame => {
      if (frame.frequency <= 0) return
      const { midi } = nearestMidiAndCents(frame.frequency)
      const current = run.current
      current.low = Math.min(current.low ?? midi, midi)
      current.high = Math.max(current.high ?? midi, midi)
    })
    const timer = window.setInterval(() => {
      const { low, high } = run.current
      if (low !== published.current.low || high !== published.current.high) {
        published.current = { low, high }
        setRange(published.current)
      }
      const latest = history.latest
      setVoiced(Boolean(latest && latest.frequency > 0 && performance.now() - latest.time < 140))
    }, 100)
    return () => { unsubscribe(); window.clearInterval(timer) }
  }, [engine, history, running])

  function start() {
    if (studio.mic !== 'on') void studio.beginMic()
    run.current = {}
    published.current = {}
    setRange({})
    setVoiced(false)
    setRunning(true)
  }

  return <div className="exercise">
    <p>{t.rangeGuide}</p>
    <PitchCanvas studio={studio} />
    <dl className="daily-stats range-stats">
      <div><dt>{t.rangeLow}</dt><dd>{range.low === undefined ? t.emptyValue : copy.note(range.low)}</dd></div>
      <div><dt>{t.rangeHigh}</dt><dd>{range.high === undefined ? t.emptyValue : copy.note(range.high)}</dd></div>
    </dl>
    <div className="exercise-actions">
      <button type="button" className="primary" onClick={start}>{running ? t.reset : t.start}</button>
      <button type="button" disabled={range.low === undefined} onClick={() => {
        studio.markProgress({ rangeLow: run.current.low, rangeHigh: run.current.high })
      }}>{t.markRange}</button>
      <button type="button" disabled={!voiced} onClick={() => {
        const latest = history.latest
        if (latest && latest.frequency > 0 && performance.now() - latest.time < 140) {
          studio.markProgress({ headVoice: nearestMidiAndCents(latest.frequency).midi })
        }
      }}>{t.markHeadVoice}</button>
    </div>
  </div>
}

function MelodyTrail({ studio }: { studio: Studio }) {
  const { copy, history } = studio
  const { t } = copy
  const [pattern, setPattern] = useState<Pattern>('steps')
  const [run, setRun] = useState<MelodyRun>()
  const [done, setDone] = useState(false)
  const last = history.latest
  const latestPitch = last && last.frequency > 0 && performance.now() - last.time < 140
    ? nearestMidiAndCents(last.frequency).midi : undefined
  const comfort = mostComfortable(studio.progress) ?? latestPitch ?? studio.settings.targetMidi
  const base = Math.max(36, Math.min(89 - Math.max(...patterns[pattern]), comfort))

  useEffect(() => {
    if (!run) return
    const timer = window.setTimeout(() => {
      setRun(undefined)
      setDone(true)
    }, Math.max(0, run.endsAt + 650 - performance.now()))
    return () => window.clearTimeout(timer)
  }, [run])

  async function start() {
    if (studio.mic !== 'on' && !await studio.beginMic()) return
    const startAt = performance.now() + 1500
    const bars = patterns[pattern].map((interval, i) => ({
      midi: base + interval, start: startAt + i * 780, end: startAt + i * 780 + 700, hit: false,
    }))
    setDone(false)
    setRun({ bars, endsAt: bars[bars.length - 1].end })
  }

  return <div className="exercise">
    <p>{t.melodyGuide}</p>
    <PitchCanvas studio={studio} melody={run} />
    <div className="exercise-actions">
      <select aria-label={t.pattern} value={pattern} onChange={event => {
        setRun(undefined)
        setDone(false)
        setPattern(event.currentTarget.value as Pattern)
      }}>
        {(Object.keys(patterns) as Pattern[]).map(item => <option value={item} key={item}>{t.patterns[item]}</option>)}
      </select>
      <button type="button" aria-label={t.playBase + ' ' + copy.note(base)} title={t.playBase}
        disabled={Boolean(run)} onClick={async () => (await studio.getSynth())?.playNote(base, 0.6)}>{copy.note(base)} ♫</button>
      {run ? <button type="button" onClick={() => setRun(undefined)}>{t.stop}</button>
        : <button type="button" className="primary" disabled={studio.mic === 'starting'} onClick={() => void start()}>{t.start}</button>}
      {done && <span role="status">{t.melodyDone}</span>}
    </div>
  </div>
}
