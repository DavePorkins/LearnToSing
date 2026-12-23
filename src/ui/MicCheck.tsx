import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { calibrationSeconds, MicCalibration } from '../audio/calibration'
import { dbFromGain } from '../audio/micOptions'
import type { RecordingQuality, ReferenceFilter } from '../audio/micOptions'
import type { AudioDevices } from '../audio/audioEngine'
import { defaultTuningRootMidi, normalizeTuning, tuningIds } from '../audio/microtonal'
import { formatPitchClass, scaleNotesInRange } from '../audio/pitchMath'
import { trainerMaxMidi, trainerMinMidi } from '../curriculum/trainer'
import { timbres } from '../audio/synth'
import type { Timbre } from '../audio/synth'
import { ScaleSelect, TrainerOptions } from './Trainer'
import type { useTrainer } from './Trainer'
import type { Studio } from './useStudio'

export function MicCheck({ studio, onClose, compactPreferences, trainer }: {
  studio: Studio; onClose: () => void; compactPreferences: ReactNode; trainer: ReturnType<typeof useTrainer>
}) {
  const { copy, engine, history, mic, settings } = studio
  const { t } = copy
  const dialog = useRef<HTMLDialogElement>(null)
  const calibration = useRef<MicCalibration | undefined>(undefined)
  const [results, setResults] = useState<{ noise?: number; hum?: number }>({})
  const [elapsed, setElapsed] = useState<number>()
  const [starting, setStarting] = useState(false)
  const [devices, setDevices] = useState<AudioDevices>()
  const [routing, setRouting] = useState(false)
  const [outputFailed, setOutputFailed] = useState(false)
  const [level, setLevel] = useState<number>()
  const [checkStart, setCheckStart] = useState<number>()
  const mounted = useRef(false)
  const options = settings.mic
  const actual = engine.trackSettings
  const readBoolean = (value: boolean | undefined) => value === undefined ? t.unavailable : value ? t.enabled : t.disabled
  const readNumber = (value: number | undefined, format: (value: number) => string) =>
    value === undefined ? t.unavailable : format(value)

  useEffect(() => {
    let active = true
    let request = 0
    const refresh = async () => {
      const current = ++request
      const devices = await engine.listAudioDevices().catch(() => undefined)
      if (active && current === request) setDevices(devices)
    }
    void refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => {
      active = false
      navigator.mediaDevices?.removeEventListener('devicechange', refresh)
    }
  }, [engine, mic])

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
    return () => { unbindFrames(); unbindState(); engine.setCalibrating(false) }
  }, [engine])

  useEffect(() => {
    if (!calibration.current) return
    const update = () => {
      const session = calibration.current
      if (!session) return
      const seconds = Math.max(0, Math.min(calibrationSeconds, engine.currentTime - session.startedAt))
      setElapsed(seconds)
      setResults(session.readings())
      if (seconds >= calibrationSeconds) {
        engine.setCalibrating(false)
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
      engine.setCalibrating(true)
      // Discard the gain ramp and the first partially pre-calibration hop.
      const startedAt = engine.currentTime + 0.08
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
    {compactPreferences}
    {studio.notice && <p className="notice" role="status">{t[studio.notice]}</p>}
    <div className="check-controls">
      <label className="filter-field">{t.inputDevice}
        <select aria-label={t.inputDevice} value={options.inputDeviceId ?? ''} disabled={mic === 'starting'}
          onChange={event => studio.updateMic({ ...options, inputDeviceId: event.currentTarget.value || undefined })}>
          <DeviceOptions selected={options.inputDeviceId} devices={devices?.inputs} fallbackLabel={t.inputDeviceOption} studio={studio} />
        </select>
      </label>
      {devices?.supportsOutputSelect && <label className="filter-field">{t.outputDevice}
        <select aria-label={t.outputDevice} value={options.outputDeviceId ?? ''} disabled={routing} onChange={async event => {
          setRouting(true)
          setOutputFailed(!await studio.pickOutput(event.currentTarget.value))
          setRouting(false)
        }}>
          <DeviceOptions selected={options.outputDeviceId} devices={devices.outputs} fallbackLabel={t.outputDeviceOption} studio={studio} />
        </select>
      </label>}
      {outputFailed && <p className="secondary" role="status">{t.outputFailed}</p>}
      <label className="filter-field">{t.referenceFilter}
        <select value={options.referenceFilter} disabled={mic === 'starting'}
          onChange={event => studio.updateMic({ ...options, referenceFilter: event.currentTarget.value as ReferenceFilter })}>
          {(Object.keys(t.filters) as ReferenceFilter[]).map(mode => <option value={mode} key={mode}>{t.filters[mode]}</option>)}
        </select>
      </label>
      <label className="filter-field">{t.recordingQuality}
        <select value={options.recordingQuality}
          onChange={event => studio.updateMic({ ...options, recordingQuality: event.currentTarget.value as RecordingQuality })}>
          {(['high', 'lossless'] as const).map(quality =>
            <option value={quality} key={quality}>{t.recordingQualities[quality]}</option>)}
        </select>
      </label>
      <label className="range-label"><span>{t.gain}<output>{t.gainValue(options.gainDb)}</output></span>
        <input type="range" min={-12} max={30} value={options.gainDb} disabled={running}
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
    <div className="filter-field">
      <span id="notation-label">{t.notation}</span>
      <div className="pills notation-pills" role="group" aria-labelledby="notation-label">
        {(['international', 'german'] as const).map(notation => <button key={notation} type="button"
          aria-label={t.notations[notation] + ' · ' + formatPitchClass(71, notation)}
          aria-pressed={notation === settings.notation} onClick={() => studio.updateSettings({ notation })}>
          {formatPitchClass(71, notation)}
        </button>)}
      </div>
    </div>
    <div className="tuning-settings">
      <label className="filter-field">{t.tuning}
        <select value={settings.tuning} aria-describedby="tuning-description"
          onChange={event => studio.updateSettings({ tuning: normalizeTuning(event.currentTarget.value) })}>
          {tuningIds.map(tuning => <option value={tuning} key={tuning}>{t.tunings[tuning]}</option>)}
        </select>
      </label>
      <p className="secondary" id="tuning-description">{t.tuningDescriptions[settings.tuning]}</p>
      {settings.tuning === 'just-5' && <label className="filter-field">{t.tuningRoot}
        <select value={settings.tuningRootMidi}
          onChange={event => studio.updateSettings({ tuningRootMidi: Number(event.currentTarget.value) })}>
          {Array.from({ length: 12 }, (_, index) => {
            const midi = defaultTuningRootMidi + index
            return <option value={midi} key={midi}>{copy.pitchClass(midi)}</option>
          })}
        </select>
      </label>}
    </div>
    <VocalRange studio={studio} />
    <TrainerOptions studio={studio} trainer={trainer} />
    <fieldset className="vocal-range">
      <legend>{t.piano}</legend>
      <div className="trainer-fields">
        <label>{t.timbre}
          <select value={settings.timbre} onChange={event => studio.updateSettings({ timbre: event.currentTarget.value as Timbre })}>
            {timbres.map(value => <option value={value} key={value}>{t.instruments[value]}</option>)}
          </select>
        </label>
        <label>{t.scale}
          <ScaleSelect studio={studio} value={settings.pianoScale} rootMidi={studio.referenceMidi ?? settings.targetMidi}
            onChange={pianoScale => studio.updateSettings({ pianoScale })} />
        </label>
      </div>
    </fieldset>
    <details>
      <summary>{t.actualSettings}</summary>
      <dl className="track-settings">{trackDetails.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
  </dialog>
}

function DeviceOptions({ selected, devices, fallbackLabel, studio }: {
  selected?: string; devices?: MediaDeviceInfo[]; fallbackLabel: (n: number) => string; studio: Studio
}) {
  const choices = devices?.filter(device => device.deviceId && device.deviceId !== 'default') ?? []
  const { t } = studio.copy
  return <>
    <option value="">{t.systemDevice}</option>
    {selected && !choices.some(device => device.deviceId === selected) && <option value={selected}>{t.unavailable}</option>}
    {choices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>
      {device.label || fallbackLabel(index + 1)}
    </option>)}
  </>
}

function VocalRange({ studio }: { studio: Studio }) {
  const { copy, settings, trackedRange, updateSettings } = studio
  const { t } = copy
  const range = settings.vocalRange
  const tracked = range.tracked && trackedRange
  const update = (patch: Partial<typeof range>) => updateSettings({ vocalRange: { ...range, ...patch } })
  const minNotes = scaleNotesInRange(trainerMinMidi, (tracked ? tracked.maxMidi : range.maxMidi) - 1, 60, 'off')
  const maxNotes = scaleNotesInRange((tracked ? tracked.minMidi : range.minMidi) + 1, trainerMaxMidi, 60, 'off')

  return <fieldset className="vocal-range">
    <legend>{t.vocalRange}</legend>
    <div className="trainer-fields">
      <label>{t.rangeLow}<select value={tracked ? tracked.minMidi : range.minMidi} disabled={Boolean(tracked)}
        onChange={event => update({ minMidi: Number(event.currentTarget.value) })}>
        {minNotes.map(midi => <option key={midi} value={midi}>{copy.note(midi)}</option>)}
      </select></label>
      <label>{t.rangeHigh}<select value={tracked ? tracked.maxMidi : range.maxMidi} disabled={Boolean(tracked)}
        onChange={event => update({ maxMidi: Number(event.currentTarget.value) })}>
        {maxNotes.map(midi => <option key={midi} value={midi}>{copy.note(midi)}</option>)}
      </select></label>
      <label>{t.pitchMatch}<select value={String(range.octaveAware)}
        onChange={event => update({ octaveAware: event.currentTarget.value === 'true' })}>
        <option value="true">{t.octaveAware}</option><option value="false">{t.exactPitch}</option>
      </select></label>
    </div>
    <label className="toggle"><input type="checkbox" checked={Boolean(tracked)} disabled={!trackedRange}
      onChange={event => update({ tracked: event.currentTarget.checked })} />{t.trackedRange}</label>
  </fieldset>
}
