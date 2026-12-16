import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { scaleKinds, scaleNotesInRange } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'
import type { ReferenceSynth } from '../audio/synth'
import { defaultTrainerConfig, holdTimes, trainerModes, WaitForMeTrainer } from '../curriculum/trainer'
import type { TrainerConfig } from '../curriculum/trainer'
import type { Studio } from './useStudio'

export function useTrainer(studio: Studio, enabled: boolean) {
  const [config, setConfig] = useState(defaultTrainerConfig)
  const [root, setRoot] = useState<number>()
  const [sustain, setSustain] = useState(false)
  const [starting, setStarting] = useState(false)
  const [target, setTarget] = useState<number>()
  const [progress, setProgress] = useState(0)
  const [completion, setCompletion] = useState<{ midi: number; time: number }>()
  const [listening, setListening] = useState(false)
  const run = useRef<{ trainer: WaitForMeTrainer; synth: ReferenceSynth; cueUntil: number }>(undefined)
  const generation = useRef(0)
  const lastPublish = useRef(0)
  const { tracked, minMidi, maxMidi, octaveAware } = studio.settings.vocalRange
  const effective = {
    ...config,
    rootMidi: root ?? studio.referenceMidi ?? config.rootMidi,
    minMidi: (tracked ? studio.trackedRange?.minMidi : undefined) ?? minMidi,
    maxMidi: (tracked ? studio.trackedRange?.maxMidi : undefined) ?? maxMidi,
    octaveAware,
  }
  const hasNotes = effective.mode !== 'tonleiter'
    || scaleNotesInRange(effective.minMidi, effective.maxMidi, effective.rootMidi, effective.scale).length > 0

  function stop() {
    ++generation.current
    if (run.current) studio.trackReferenceCue(undefined)
    run.current?.synth.stopDrone('trainer')
    run.current = undefined
    setTarget(undefined)
    setStarting(false)
    setProgress(0)
    setCompletion(undefined)
    setListening(false)
  }

  function cue(previous?: number, continuous = sustain) {
    const current = run.current
    const midi = current?.trainer.target
    if (!current || midi === undefined) return
    current.trainer.resetHold()
    const glide = previous !== undefined && previous !== midi && config.smooth
    let start = studio.engine.currentTime
    if (continuous && glide) {
      current.synth.glideTo(midi, 0.28, undefined, 'trainer')
    } else {
      start = continuous || glide ? current.synth.startDrone(glide ? previous : midi, undefined, 'trainer')
        : current.synth.playNote(midi, 0.62, undefined, 'trainer')
      if (glide) current.synth.glideTo(midi, 0.28, 0.30, 'trainer')
    }
    current.cueUntil = start + (continuous ? (glide ? 0.43 : 0.20) : (glide ? 1.04 : 1.02))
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
      if (previous !== undefined) setCompletion({ midi: previous, time: performance.now() })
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
    sustain, toggleSustain: () => { const next = !sustain; setSustain(next); cue(undefined, next) },
    target, progress, completion, listening, starting, hasNotes, start, stop, replay: () => cue(), skip,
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
  const { config, target } = trainer
  const running = target !== undefined
  const rootNotes = scaleNotesInRange(60, 71, 60, 'off')
  const options = useRef<HTMLDialogElement>(null)
  return <section className="trainer" aria-label={t.trainer}>
    <div className="trainer-controls">
      <select aria-label={t.exercise} title={trainer.hasNotes ? undefined : t.noScaleNotes} value={config.mode} onChange={event =>
        trainer.update({ mode: event.currentTarget.value as TrainerConfig['mode'] })}>
        {trainerModes.map(mode => <option key={mode} value={mode}>{t.trainerModes[mode]}</option>)}
      </select>
      {running
        ? <button type="button" onClick={trainer.stop}>{t.stop}</button>
        : <button type="button" className="primary" disabled={!trainer.hasNotes || trainer.starting}
          onClick={() => void trainer.start()}>{t.start}</button>}
      <button type="button" className="icon-button" disabled={!running} aria-label={t.replay} title={t.replay}
        onClick={trainer.replay}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5v5h5m-4.4 0a7.5 7.5 0 1 1 .8 7" /></svg></button>
      <button type="button" aria-pressed={trainer.sustain} disabled={trainer.starting}
        onClick={trainer.toggleSustain}>{t.continuousTone}</button>
      <button type="button" className="icon-button" disabled={!running} aria-label={t.skip} title={t.skip}
        onClick={trainer.skip}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 5 10 7-10 7zM18 5v14" /></svg></button>
      <button type="button" className="icon-button" aria-label={t.trainerOptions} title={t.trainerOptions}
        onClick={() => options.current?.showModal()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.1m6.9 0h.1m6.9 0h.1" /></svg></button>
    </div>
    {!trainer.hasNotes && <p className="trainer-range-error" role="status">{t.noScaleNotes}</p>}
    <dialog className="mic-dialog" ref={options} aria-labelledby="trainer-options">
      <div className="dialog-heading">
        <h2 id="trainer-options">{t.trainerOptions}</h2>
        <button type="button" aria-label={t.close} onClick={() => options.current?.close()}><span aria-hidden="true">×</span></button>
      </div>
      <div className="trainer-fields">
        <label>{t.holdTime}
          <select value={config.holdMs} onChange={event => trainer.update({ holdMs: Number(event.currentTarget.value) })}>
            {holdTimes.map(ms => <option key={ms} value={ms}>{t.seconds(copy.number(ms / 1000, 1))}</option>)}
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
      </div>
    </dialog>
  </section>
}
