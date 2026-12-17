import { useEffect, useState } from 'react'
import { localDay } from '../storage/progress'
import type { DailyProgress } from '../storage/progress'
import type { Studio } from './useStudio'

const checklistKey = 'learn2sing-warmup'

function loadChecklist(day: string) {
  try {
    const saved = localStorage.getItem(checklistKey)
    if (saved?.startsWith(day + '/')) return Number(saved.slice(day.length + 1)) || 0
  } catch {
    // The checklist can still be used in memory when browser storage is disabled.
  }
  return 0
}

export function Progress({ studio }: { studio: Studio }) {
  const { t } = studio.copy
  const [day, setDay] = useState(localDay)
  const [checks, setChecks] = useState(() => loadChecklist(day))

  useEffect(() => {
    const updateDay = () => {
      const current = localDay()
      if (current === day) return
      setDay(current)
      setChecks(loadChecklist(current))
    }
    const timer = window.setInterval(updateDay, 15_000)
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [day])

  function saveChecklist(value: number) {
    setChecks(value)
    try { localStorage.setItem(checklistKey, day + '/' + value) } catch { /* use the in-memory state */ }
  }

  return <section className="view progress-view" aria-label={t.progress}>
    <section className="panel" aria-labelledby="warmup-title">
      <h2 id="warmup-title">{t.warmup}</h2>
      <ul className="warmup-list">
        {t.warmupItems.map((item, index) => <li key={index}>
          <label className="warmup-check">
            <input type="checkbox" aria-label={item.title} checked={Boolean(checks & (1 << index))}
              onChange={() => saveChecklist(checks ^ (1 << index))} />
          </label>
          <details>
            <summary>{item.title}</summary>
            <p>{item.guide}</p>
          </details>
        </li>)}
      </ul>
      <button type="button" className="warmup-reset" disabled={!checks} onClick={() => saveChecklist(0)}>{t.resetWarmup}</button>
    </section>
    <DailySummary studio={studio} day={day} />
  </section>
}

function rangeText(copy: Studio['copy'], low?: number, high?: number) {
  return low === undefined || high === undefined ? copy.t.emptyValue
    : copy.t.octaveRange(copy.note(low), copy.note(high))
}

function DailySummary({ studio, day }: { studio: Studio; day: string }) {
  const { copy, progress } = studio
  const { t } = copy
  const [confirmReset, setConfirmReset] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!confirmReset) return
    const timer = window.setTimeout(() => setConfirmReset(false), 3500)
    return () => window.clearTimeout(timer)
  }, [confirmReset])
  const today = progress.find(entry => entry.day === day)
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
      {progress.length > 0 && <button type="button" className={'warmup-reset danger delete-button' + (confirmReset ? ' is-armed' : '')}
        disabled={busy} onBlur={() => setConfirmReset(false)} onClick={async () => {
          if (!confirmReset) {
            setConfirmReset(true)
            return
          }
          setBusy(true)
          await studio.resetProgress()
          setBusy(false)
          setConfirmReset(false)
        }}>{confirmReset ? t.resetProgressConfirm : t.resetProgress}</button>}
    </section>
    {progress.length > 0 ? <section className="panel" aria-labelledby="history-title">
      <h2 id="history-title">{t.history}</h2>
      <ul className="daily-history">{progress.map(day => <li key={day.day}>
        <time dateTime={day.day}>{copy.day(day.day)}</time>
        <span>{rangeText(copy, day.minMidi, day.maxMidi)}</span>
        <span>{copy.clock(Math.floor(day.voicedMs / 1000))}</span>
        {today?.day !== day.day && <LandmarkList day={day} studio={studio} />}
      </li>)}</ul>
    </section> : null}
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
