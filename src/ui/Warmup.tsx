import { useEffect, useState } from 'react'
import { routineDuration, routinePosition, starterRoutines } from '../curriculum/catalog'
import type { Routine } from '../curriculum/catalog'
import type { Studio } from './useStudio'

const volumeModes = ['quiet', 'apartment', 'free'] as const

export function Warmup({ studio }: { studio: Studio }) {
  const { copy, settings } = studio
  const { t } = copy
  const [routine, setRoutine] = useState<Routine>(starterRoutines[0])
  const [elapsed, setElapsed] = useState(0)
  const [clock, setClock] = useState<{ at: number; offset: number }>()
  const total = routineDuration(routine)
  const position = routinePosition(routine, elapsed)

  useEffect(() => {
    if (!clock) return
    const update = () => {
      const seconds = Math.min(total, clock.offset + (performance.now() - clock.at) / 1000)
      setElapsed(seconds)
      if (seconds === total) setClock(undefined)
    }
    const timer = window.setInterval(update, 100)
    return () => window.clearInterval(timer)
  }, [clock, total])

  function choose(next: Routine) {
    setClock(undefined)
    setElapsed(0)
    setRoutine(next)
  }

  function toggle() {
    if (clock) {
      setElapsed(Math.min(total, clock.offset + (performance.now() - clock.at) / 1000))
      setClock(undefined)
    } else {
      const offset = elapsed === total ? 0 : elapsed
      setElapsed(offset)
      setClock({ at: performance.now(), offset })
    }
  }

  return <section className="view" aria-labelledby="warmup-title">
    <h1 id="warmup-title">{t.warmup}</h1>
    <p className="view-intro">{t.warmupHelp}</p>
    <div className="warmup-grid">
      <section className="panel volume-panel" aria-labelledby="volume-title">
        <h2 id="volume-title">{t.volumeMode}</h2>
        <div className="segmented" role="group" aria-label={t.volumeMode}>
          {volumeModes.map(mode => <button type="button" key={mode} aria-pressed={settings.volumeMode === mode}
            onClick={() => studio.updateSettings({ volumeMode: mode })}>{t[mode]}</button>)}
        </div>
        <p className="secondary">{t[`${settings.volumeMode}Help`]}</p>
        <div className="routine-list">
          {starterRoutines.map(item => <button type="button" key={item.id} aria-pressed={item === routine} onClick={() => choose(item)}>
            <span>{t.routine[item.id]}</span>
            <small>{t.stage(item.stage)} · {copy.clock(routineDuration(item))}</small>
          </button>)}
        </div>
      </section>
      <section className="panel timer-panel" aria-label={t.routine[routine.id]}>
        <h2>{t.routine[routine.id]}</h2>
        <p>{t.routineHelp[routine.id]}</p>
        <div className="countdown">
          <output>{copy.clock(position?.remaining ?? 0)}</output>
          <strong role="status">{position ? t.steps[position.step] : t.routineDone}</strong>
        </div>
        <progress aria-label={t.routine[routine.id]} max={total} value={elapsed} />
        <div className="timer-controls">
          <button type="button" className="primary" onClick={toggle}>
            {clock ? t.pause : elapsed > 0 && elapsed < total ? t.resume : t.start}
          </button>
          <button type="button" disabled={!clock && !elapsed} onClick={() => choose(routine)}>{t.reset}</button>
        </div>
      </section>
    </div>
  </section>
}
