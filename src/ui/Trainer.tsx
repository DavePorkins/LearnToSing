import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { scaleKinds, scaleNotesInRange } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'
import type { ReferenceSynth } from '../audio/synth'
import { defaultTrainerConfig, holdTimes, trainerMaxMidi, trainerMinMidi, trainerModes, WaitForMeTrainer } from '../curriculum/trainer'
import type { TrainerConfig } from '../curriculum/trainer'
import type { Studio } from './useStudio'

export function useTrainer(studio: Studio, enabled: boolean) {
  const [config, setConfig] = useState(defaultTrainerConfig)
  const [root, setRoot] = useState<number>()
  const [tracked, setTracked] = useState(false)
  const [starting, setStarting] = useState(false)
  const [target, setTarget] = useState<number>()
  const [progress, setProgress] = useState(0)
  const [listening, setListening] = useState(false)
  const run = useRef<{ trainer: WaitForMeTrainer; synth: ReferenceSynth; cueUntil: number }>(undefined)
  const generation = useRef(0)
  const lastPublish = useRef(0)
  const trackedDays = studio.progress.filter(day => day.voicedMs > 0 && day.minMidi !== undefined && day.maxMidi !== undefined)
  const recent = trackedDays[0]
  const trackedMin = Math.max(trainerMinMidi, recent?.minMidi ?? defaultTrainerConfig.minMidi)
  const trackedMax = Math.min(trainerMaxMidi, recent?.maxMidi ?? defaultTrainerConfig.maxMidi)
  const trackedAvailable = recent !== undefined && trackedMax > trackedMin
  const effective = {
    ...config,
    rootMidi: root ?? studio.referenceMidi ?? config.rootMidi,
    minMidi: tracked && trackedAvailable ? trackedMin : config.minMidi,
    maxMidi: tracked && trackedAvailable ? trackedMax : config.maxMidi,
  }
  const hasNotes = effective.mode !== 'tonleiter'
    || scaleNotesInRange(effective.minMidi, effective.maxMidi, effective.rootMidi, effective.scale).length > 0

  function stop() {
    ++generation.current
    run.current?.synth.stopAll()
    run.current = undefined
    setTarget(undefined)
    setStarting(false)
    setProgress(0)
    setListening(false)
  }

  function cue(previous?: number) {
    const current = run.current
    const midi = current?.trainer.target
    if (!current || midi === undefined) return
    current.trainer.resetHold()
    current.synth.stopAll()
    const glide = previous !== undefined && previous !== midi && config.smooth
    const start = glide ? current.synth.startDrone(previous) : current.synth.playNote(midi, 0.62)
    if (glide) current.synth.glideTo(midi, 0.28, 0.30)
    current.cueUntil = start + (glide ? 0.64 : 0.62) + 0.40
    studio.trackReferenceCue(midi, current.cueUntil)
    setTarget(midi)
    setProgress(0)
    setListening(true)
    lastPublish.current = 0
  }

  async function start() {
    if (!enabled || !hasNotes) return
    const request = ++generation.current
    setStarting(true)
    const [synth, mic] = await Promise.all([studio.getSynth(), studio.beginMic()])
    if (request !== generation.current) return
    setStarting(false)
    if (!synth || !mic) return
    run.current = { trainer: new WaitForMeTrainer(effective), synth, cueUntil: Infinity }
    cue()
  }

  function skip() {
    const previous = run.current?.trainer.target
    run.current?.trainer.skip()
    cue(previous)
  }

  function update(patch: Partial<TrainerConfig>) {
    stop()
    setConfig(current => ({ ...current, ...patch }))
  }

  const observe = useEffectEvent((frame: PitchFrame) => {
    const current = run.current
    if (!enabled || !current || frame.timestamp < current.cueUntil) return
    if (listening) setListening(false)
    const previous = current.trainer.target
    if (current.trainer.observe(frame)) {
      cue(previous)
    } else if (frame.timestamp - lastPublish.current >= 0.05) {
      lastPublish.current = frame.timestamp
      setProgress(current.trainer.heldMs / current.trainer.config.holdMs)
    }
  })
  const interrupt = useEffectEvent(stop)
  useEffect(() => {
    if (!enabled) return
    const unbindFrames = studio.engine.onFrame(frame => observe(frame))
    const unbindMic = studio.engine.onMicState(state => {
      if (state === 'off' || state === 'interrupted') interrupt()
    })
    return () => {
      unbindFrames()
      unbindMic()
      interrupt()
    }
  }, [enabled, studio.engine])

  return {
    config: effective, update, setRoot: (midi: number) => { stop(); setRoot(midi) },
    tracked, trackedAvailable, setTracked: (value: boolean) => { stop(); setTracked(value) },
    target, progress, listening, starting, hasNotes, start, stop, replay: () => cue(), skip,
  }
}

export function ScaleSelect({ studio, value, onChange, allowOff = true, rootMidi }: {
  studio: Studio; value: ScaleKind; onChange: (kind: ScaleKind) => void; allowOff?: boolean; rootMidi: number
}) {
  const { t, pitchClass } = studio.copy
  return <select className="scale-select" aria-label={t.scale} value={value}
    onChange={event => onChange(event.currentTarget.value as ScaleKind)}>
    {scaleKinds.filter(kind => allowOff || kind !== 'off').map(kind => <option key={kind} value={kind}>
      {allowOff ? t.scaleOption(kind === 'off' ? '' : pitchClass(rootMidi), t.scales[kind]) : t.scales[kind]}
    </option>)}
  </select>
}

export function Trainer({ studio, trainer }: { studio: Studio; trainer: ReturnType<typeof useTrainer> }) {
  const { copy } = studio
  const { t } = copy
  const { config, target, progress } = trainer
  const running = target !== undefined
  const rootNotes = scaleNotesInRange(60, 71, 60, 'off')
  const minNotes = scaleNotesInRange(trainerMinMidi, config.maxMidi, 60, 'off')
  const maxNotes = scaleNotesInRange(config.minMidi, trainerMaxMidi, 60, 'off')
  return <section className="trainer" aria-label={t.trainer}>
    <div className="trainer-controls">
      <select aria-label={t.exercise} value={config.mode} onChange={event =>
        trainer.update({ mode: event.currentTarget.value as TrainerConfig['mode'] })}>
        {trainerModes.map(mode => <option key={mode} value={mode}>{t.trainerModes[mode]}</option>)}
      </select>
      {running
        ? <button type="button" onClick={trainer.stop}>{t.stop}</button>
        : <button type="button" className="primary" disabled={!trainer.hasNotes || trainer.starting}
          onClick={() => void trainer.start()}>{trainer.starting ? t.micStarting : t.start}</button>}
    </div>
    <div className="trainer-target">
      <div className="trainer-readout">
        <span>{t.targetNote}</span>
        <strong>{running ? copy.note(target) : t.emptyValue}</strong>
      </div>
      <div className="trainer-lock">
        <span>{trainer.listening ? t.listen : config.octaveAware ? t.octaveAware : t.exactPitch}</span>
        <progress value={progress} max={1} aria-label={t.holdProgress} />
      </div>
      <button type="button" className="icon-button" disabled={!running} aria-label={t.replay} title={t.replay}
        onClick={trainer.replay}><span aria-hidden="true">🔊</span></button>
      <button type="button" className="icon-button" disabled={!running} aria-label={t.skip} title={t.skip}
        onClick={trainer.skip}><span aria-hidden="true">→</span></button>
    </div>
    {!trainer.hasNotes && <p className="secondary">{t.noScaleNotes}</p>}
    <details className="trainer-options">
      <summary>{t.trainerOptions}</summary>
      <div className="trainer-fields">
        <label>{t.holdTime}
          <select value={config.holdMs} onChange={event => trainer.update({ holdMs: Number(event.currentTarget.value) })}>
            {holdTimes.map(ms => <option key={ms} value={ms}>{t.seconds(copy.number(ms / 1000, 1))}</option>)}
          </select>
        </label>
        <label>{t.pitchMatch}
          <select value={String(config.octaveAware)} onChange={event => trainer.update({ octaveAware: event.currentTarget.value === 'true' })}>
            <option value="true">{t.octaveAware}</option><option value="false">{t.exactPitch}</option>
          </select>
        </label>
        <label>{t.transition}
          <select value={String(config.smooth)} onChange={event => trainer.update({ smooth: event.currentTarget.value === 'true' })}>
            <option value="false">{t.directTransition}</option><option value="true">{t.smoothTransition}</option>
          </select>
        </label>
        {config.mode === 'tonleiter' && <>
          <label>{t.rootNote}<select value={60 + ((config.rootMidi % 12) + 12) % 12}
            onChange={event => trainer.setRoot(Number(event.currentTarget.value))}>
            {rootNotes.map(midi => <option key={midi} value={midi}>{copy.pitchClass(midi)}</option>)}
          </select></label>
          <label>{t.scale}<ScaleSelect studio={studio} value={config.scale} rootMidi={config.rootMidi} allowOff={false}
            onChange={scale => { if (scale !== 'off') trainer.update({ scale }) }} /></label>
        </>}
        <label>{t.rangeLow}<select value={config.minMidi} disabled={trainer.tracked}
          onChange={event => trainer.update({ minMidi: Number(event.currentTarget.value) })}>
          {minNotes.map(midi => <option key={midi} value={midi}>{copy.note(midi)}</option>)}
        </select></label>
        <label>{t.rangeHigh}<select value={config.maxMidi} disabled={trainer.tracked}
          onChange={event => trainer.update({ maxMidi: Number(event.currentTarget.value) })}>
          {maxNotes.map(midi => <option key={midi} value={midi}>{copy.note(midi)}</option>)}
        </select></label>
      </div>
      {trainer.trackedAvailable && <label className="toggle"><input type="checkbox" checked={trainer.tracked}
        onChange={event => trainer.setTracked(event.currentTarget.checked)} />{t.trackedRange}</label>}
    </details>
  </section>
}
