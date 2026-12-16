import { useEffect, useRef, useState } from 'react'
import { calibrationSeconds, MicCalibration } from '../audio/calibration'
import { dbFromGain } from '../audio/micOptions'
import type { ReferenceFilter } from '../audio/micOptions'
import type { Studio } from './useStudio'

export function MicCheck({ studio, onClose }: { studio: Studio; onClose: () => void }) {
  const { copy, engine, history, mic, settings } = studio
  const { t } = copy
  const dialog = useRef<HTMLDialogElement>(null)
  const calibration = useRef<MicCalibration | undefined>(undefined)
  const [results, setResults] = useState<{ noise?: number; hum?: number }>({})
  const [elapsed, setElapsed] = useState<number>()
  const [starting, setStarting] = useState(false)
  const [level, setLevel] = useState<number>()
  const [checkStart, setCheckStart] = useState<number>()
  const mounted = useRef(false)
  const options = settings.mic
  const actual = engine.trackSettings
  const readBoolean = (value: boolean | undefined) => value === undefined ? t.unavailable : value ? t.enabled : t.disabled
  const readNumber = (value: number | undefined, format: (value: number) => string) =>
    value === undefined ? t.unavailable : format(value)

  useEffect(() => {
    if (mic !== 'on') {
      setLevel(undefined)
      return
    }
    const timer = window.setInterval(() => setLevel(history.latest?.rms), 100)
    return () => window.clearInterval(timer)
  }, [history, mic])

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    const unbindFrames = engine.onFrame(frame => calibration.current?.add(frame))
    const unbindState = engine.onMicState(state => {
      if (state === 'off' || state === 'interrupted') {
        calibration.current = undefined
        setCheckStart(undefined)
        setElapsed(undefined)
        setResults({})
      }
    })
    return () => { unbindFrames(); unbindState() }
  }, [engine])

  useEffect(() => {
    if (!calibration.current) return
    const update = () => {
      const session = calibration.current
      if (!session) return
      const seconds = Math.min(calibrationSeconds, engine.currentTime - session.startedAt)
      setElapsed(seconds)
      setResults(session.readings())
      if (seconds >= calibrationSeconds) {
        calibration.current = undefined
        setCheckStart(undefined)
      }
    }
    const timer = window.setInterval(update, 100)
    update()
    return () => window.clearInterval(timer)
  }, [engine, checkStart])

  async function start() {
    setStarting(true)
    const active = mic === 'on' || await studio.beginMic()
    if (!mounted.current) return
    if (active) {
      const startedAt = engine.currentTime
      calibration.current = new MicCalibration(startedAt)
      setCheckStart(startedAt)
      setElapsed(0)
      setResults({})
    }
    setStarting(false)
  }

  const running = elapsed !== undefined && elapsed < calibrationSeconds
  const phase = elapsed === undefined ? undefined : elapsed < 2 ? t.checkNoise
    : elapsed < 4 ? t.checkHum : running ? t.checkReview : t.checkDone
  const levelDb = dbFromGain(level ?? 0)
  const readLevel = (value: number | undefined) => value === undefined ? t.emptyValue : t.db(copy.number(value))
  const trackDetails = [
    [t.channels, readNumber(actual?.channelCount, copy.number)],
    [t.sampleRate, readNumber(actual?.sampleRate, value => t.frequency(copy.number(value)))],
    [t.sampleSize, readNumber(actual?.sampleSize, t.bits)],
    [t.latency, readNumber(actual && 'latency' in actual && typeof actual.latency === 'number' ? actual.latency : undefined, value => t.milliseconds(copy.number(value * 1000, 1)))],
    [t.echoCancellation, readBoolean(actual?.echoCancellation)],
    [t.noiseSuppression, readBoolean(actual?.noiseSuppression)],
    [t.autoGainControl, readBoolean(actual?.autoGainControl)],
  ]

  return <dialog className="mic-dialog" ref={dialog} onClose={onClose} aria-labelledby="check-title">
    <div className="dialog-heading">
      <h2 id="check-title">{t.audioSettings}</h2>
      <button type="button" aria-label={t.close} onClick={() => dialog.current?.close()}><span aria-hidden="true">×</span></button>
    </div>
    {studio.notice && <p className="notice" role="status">{t[studio.notice]}</p>}
    <div className="check-controls">
      <label className="filter-field">{t.referenceFilter}
        <select value={options.referenceFilter} disabled={mic === 'starting'}
          onChange={event => studio.updateMic({ ...options, referenceFilter: event.currentTarget.value as ReferenceFilter })}>
          {(Object.keys(t.filters) as ReferenceFilter[]).map(mode => <option value={mode} key={mode}>{t.filters[mode]}</option>)}
        </select>
      </label>
      <label className="range-label"><span>{t.gain}<output>{t.gainValue(options.gainDb)}</output></span>
        <input type="range" min={-12} max={24} value={options.gainDb}
          onChange={event => studio.updateMic({ ...options, gainDb: Number(event.currentTarget.value) })} />
      </label>
      <label className="range-label"><span>{t.gate}<output>{options.gateDb <= -80 ? t.gateOff : t.db(copy.number(options.gateDb))}</output></span>
        <input type="range" min={-80} max={0} value={options.gateDb}
          onChange={event => studio.updateMic({ ...options, gateDb: Number(event.currentTarget.value) })} />
      </label>
      <label className="range-label"><span>{t.referenceVolume}<output>{t.percent(Math.round(settings.referenceVolume * 100))}</output></span>
        <input type="range" min={0} max={100} value={Math.round(settings.referenceVolume * 100)}
          onChange={event => studio.updateSettings({ referenceVolume: Number(event.currentTarget.value) / 100 })} />
      </label>
      <label className="toggle"><input type="checkbox" checked={options.autoLevel}
        onChange={event => studio.updateMic({ ...options, autoLevel: event.currentTarget.checked })} /><span>{t.autoLevel}</span></label>
    </div>
    <div className="check-run">
      <button className="primary" type="button" disabled={starting || running || mic === 'starting'} onClick={() => void start()}>
        {starting ? t.micStarting : elapsed === undefined ? t.startCheck : t.retryCheck}
      </button>
      {phase && <span role="status">{phase} · {copy.clock(Math.ceil(calibrationSeconds - (elapsed ?? 0)))}</span>}
    </div>
    {phase && <>
      <div className="check-level">
        <label htmlFor="check-level">{t.level}</label>
        <output>{level !== undefined ? readLevel(levelDb) : t.emptyValue}</output>
        <meter id="check-level" min={-60} max={0} value={Math.max(-60, Math.min(0, levelDb))} />
      </div>
      <dl className="check-results">
        <div><dt>{t.noise}</dt><dd>{readLevel(results.noise)}</dd></div>
        <div><dt>{t.humLevel}</dt><dd>{readLevel(results.hum)}</dd></div>
      </dl>
    </>}
    <details>
      <summary>{t.actualSettings}</summary>
      <dl className="track-settings">{trackDetails.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
  </dialog>
}
