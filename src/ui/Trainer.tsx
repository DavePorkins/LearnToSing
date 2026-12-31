import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { scaleKinds, scaleNotesInRange } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { PitchFrame } from '../audio/pitchProtocol'
import type { ReferenceSynth } from '../audio/synth'
import {
  defaultTrainerConfig, holdTimes, trainerModes, trainerNotes, trainerPlaybackMode,
  WaitForMeTrainer,
} from '../curriculum/trainer'
import type { TrainerConfig } from '../curriculum/trainer'
import type { Studio } from './useStudio'

export function useTrainer(studio: Studio, enabled: boolean) {
  const [config, setConfig] = useState<TrainerConfig>(() => ({ ...defaultTrainerConfig, mode: 'tonleiter', sustain: false }))
  const [root, setRoot] = useState<number>()
  const [starting, setStarting] = useState(false)
  const [activeSynth, setActiveSynth] = useState<ReferenceSynth>()
  const [target, setTarget] = useState<number>()
  const [progress, setProgress] = useState(0)
  const [completion, setCompletion] = useState<{ midi: number; time: number }>()
  const [listening, setListening] = useState(false)
  const run = useRef<{ trainer: WaitForMeTrainer; synth: ReferenceSynth; cueUntil: number }>(undefined)
  const generation = useRef(0)
  const lastPublish = useRef(0)
  const autoZoomed = useRef(false)
  const autoSustained = useRef(false)
  const { tracked, minMidi, maxMidi, octaveAware } = studio.settings.vocalRange
  const effective = {
    ...config,
    rootMidi: root ?? config.rootMidi,
    minMidi: (tracked ? studio.trackedRange?.minMidi : undefined) ?? minMidi,
    maxMidi: (tracked ? studio.trackedRange?.maxMidi : undefined) ?? maxMidi,
    octaveAware,
  }
  const hasNotes = trainerNotes(effective).length > 0
  const referenceFilter = studio.settings.mic.referenceFilter
  const playback = trainerPlaybackMode(referenceFilter, config.sustain)

  function stop() {
    ++generation.current
    if (run.current) studio.trackReferenceCue(undefined)
    run.current?.synth.stopDrone('trainer')
    run.current = undefined
    if (autoZoomed.current) {
      autoZoomed.current = false
      studio.setZoom(mode => mode === 'auto' ? 'full' : mode)
    }
    setActiveSynth(undefined)
    setTarget(undefined)
    setStarting(false)
    setProgress(0)
    setCompletion(undefined)
    setListening(false)
  }

  function cue(previous?: number, mode = playback) {
    const current = run.current
    const midi = current?.trainer.target
    if (!current || midi === undefined) return
    const now = studio.engine.currentTime
    current.cueUntil = current.trainer.playTarget(current.synth, mode, now, previous, referenceFilter === 'speaker')
    studio.trackReferenceCue(midi, current.trainer.canAutoAdvance ? current.cueUntil : Infinity)
    setTarget(midi)
    setProgress(0)
    setListening(current.cueUntil > now)
    lastPublish.current = 0
  }

  async function start() {
    if (!enabled || !hasNotes) return
    if (studio.musicMode) studio.setMusicMode(false)
    const request = ++generation.current
    if (studio.zoom === 'full') {
      autoZoomed.current = true
      studio.setZoom('auto')
    }
    if (referenceFilter === 'off' && !config.sustain) {
      autoSustained.current = true
      setConfig(current => ({ ...current, sustain: true }))
    } else if (referenceFilter !== 'off' && autoSustained.current && config.sustain) {
      autoSustained.current = false
      setConfig(current => ({ ...current, sustain: false }))
    }
    setStarting(true)
    const [synth, mic] = await Promise.all([studio.getSynth(), studio.beginMic()])
    if (request !== generation.current) return
    if (synth && mic) setActiveSynth(synth)
    else {
      if (autoZoomed.current) {
        autoZoomed.current = false
        studio.setZoom(mode => mode === 'auto' ? 'full' : mode)
      }
      setStarting(false)
    }
  }

  function step(direction: 'previous' | 'skip') {
    const previous = run.current?.trainer.target
    run.current?.trainer[direction]()
    cue(previous)
  }

  function update(patch: Partial<Omit<TrainerConfig, 'sustain'>>) {
    stop()
    setConfig(current => ({ ...current, ...patch }))
  }

  function toggleNote(midi: number) {
    setConfig(current => ({
      ...current,
      customNotes: current.customNotes.includes(midi)
        ? current.customNotes.filter(note => note !== midi) : [...current.customNotes, midi],
    }))
  }

  const syncRun = useEffectEvent(() => {
    if (!activeSynth || !enabled) return
    const current = run.current?.trainer
    if (current && (effective.mode !== 'tonleiter'
      || (current.config.scale === effective.scale && current.config.rootMidi === effective.rootMidi))) return
    if (!hasNotes) {
      stop()
      return
    }
    run.current = { trainer: new WaitForMeTrainer(effective), synth: activeSynth, cueUntil: Infinity }
    setStarting(false)
    setCompletion(undefined)
    cue(current?.target)
  })
  useEffect(() => {
    syncRun()
  }, [activeSynth, enabled, effective.rootMidi, effective.scale])

  const observe = useEffectEvent((frame: PitchFrame) => {
    const current = run.current
    if (!enabled || !current || frame.timestamp < current.cueUntil || current.trainer.playbackMode !== playback) return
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
  const previousFilter = useRef(referenceFilter)
  const syncPlayback = useEffectEvent(() => {
    if (previousFilter.current !== referenceFilter) {
      if (referenceFilter !== 'off' && autoSustained.current && config.sustain) {
        autoSustained.current = false
        setConfig(current => ({ ...current, sustain: false }))
      }
      previousFilter.current = referenceFilter
      if (run.current) cue()
      return
    }
    if (run.current && run.current.trainer.playbackMode !== playback) cue()
  })
  useEffect(() => {
    syncPlayback()
  }, [playback, target, referenceFilter])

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
    config: effective, update, setRoot,
    setScale: (scale: TrainerConfig['scale']) => setConfig(current => ({ ...current, scale })),
    toggleSustain: () => {
      autoSustained.current = false
      const sustain = !config.sustain
      setConfig(current => ({ ...current, sustain }))
      cue(undefined, trainerPlaybackMode(referenceFilter, sustain))
    },
    toggleNote, target, progress, completion, listening, starting, hasNotes, start, stop,
    canAutoAdvance: playback !== 'manual', previous: () => step('previous'), skip: () => step('skip'),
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

export function Trainer({ studio, trainer, sharedKey }: { studio: Studio; trainer: ReturnType<typeof useTrainer>; sharedKey?: boolean }) {
  const { t, pitchClass, note } = studio.copy
  const { config, target } = trainer
  const running = target !== undefined
  const needsScale = !trainer.hasNotes && config.mode === 'tonleiter'
  const cOctaves = [24, 36, 48, 60, 72, 84]
  const lowOptions = [...new Set([...cOctaves, config.minMidi])].sort((a, b) => a - b)
  const highOptions = [...new Set([...cOctaves, config.maxMidi])].sort((a, b) => a - b)
  function updateRange(bound: 'minMidi' | 'maxMidi', midi: number) {
    trainer.stop()
    const current = studio.settings.vocalRange
    const minMidi = bound === 'minMidi' ? Math.min(midi, current.maxMidi) : current.minMidi
    const maxMidi = bound === 'maxMidi' ? Math.max(midi, current.minMidi) : current.maxMidi
    studio.updateSettings({ vocalRange: { ...current, tracked: false, minMidi, maxMidi } })
  }
  return <section className="trainer" aria-label={t.trainer}>
    <div className="trainer-controls">
      <div className="trainer-mode">
        <div className="studio-select exercise-select">
          <select aria-label={t.exercise} title={needsScale ? t.noScaleNotes : t.trainerModes[config.mode]}
            value={config.mode} onChange={event => {
              trainer.update({ mode: event.currentTarget.value as TrainerConfig['mode'] })
              event.currentTarget.blur()
            }}>
            {trainerModes.map(mode => <option key={mode} value={mode}>{t.trainerModes[mode]}</option>)}
          </select>
        </div>
        {config.mode === 'tonleiter' && !sharedKey && <>
          <div className="segmented-control trainer-scales" role="group"
            aria-label={t.scale + ' · ' + pitchClass(config.rootMidi)}>
            {scaleKinds.filter(kind => kind !== 'off').map(kind => <button key={kind} type="button"
              title={t.scales[kind]} aria-pressed={kind === config.scale} onClick={() => trainer.setScale(kind)}>
              {t.shortScales[kind]}
            </button>)}
          </div>
          <div className="studio-select trainer-scale-select">
            <ScaleSelect studio={studio} value={config.scale} rootMidi={config.rootMidi} allowOff={false}
              onChange={scale => { if (scale !== 'off') trainer.setScale(scale) }} />
          </div>
        </>}
        {config.mode === 'spruenge' && <div className="segmented-control trainer-range" role="group" aria-label={t.vocalRange}>
          <div className="studio-select range-select">
            <select aria-label={t.rangeLow} value={config.minMidi} onChange={event => updateRange('minMidi', Number(event.currentTarget.value))}>
              {lowOptions.map(midi => <option key={midi} value={midi}>{note(midi)}</option>)}
            </select>
          </div>
          <span className="range-dash" aria-hidden="true">–</span>
          <div className="studio-select range-select">
            <select aria-label={t.rangeHigh} value={config.maxMidi} onChange={event => updateRange('maxMidi', Number(event.currentTarget.value))}>
              {highOptions.map(midi => <option key={midi} value={midi}>{note(midi)}</option>)}
            </select>
          </div>
        </div>}
      </div>
      <div className="trainer-actions">
        {running || trainer.starting
          ? <button type="button" className="studio-pill stop-pill" onClick={trainer.stop}>{t.stop}</button>
          : <button type="button" className="studio-pill primary" disabled={!trainer.hasNotes}
            onClick={() => void trainer.start()}>{t.start}</button>}
        <div className="segmented-control trainer-steps">
          <button type="button" className="step-pill" disabled={!running} aria-label={t.previous} title={t.previous}
            onClick={trainer.previous}><span aria-hidden="true">‹</span></button>
          <button type="button" className="step-pill" disabled={!running} aria-label={t.nextNote} title={t.nextNote}
            onClick={trainer.skip}><span aria-hidden="true">›</span></button>
        </div>
      </div>
    </div>
  </section>
}

export function TrainerOptions({ studio, trainer }: { studio: Studio; trainer: ReturnType<typeof useTrainer> }) {
  const { copy } = studio
  const { t } = copy
  const { config } = trainer
  const rootOctave = Math.floor(config.rootMidi / 12) * 12
  const rootNotes = scaleNotesInRange(0, 11, 0, 'off')
  return <fieldset className="vocal-range">
      <legend>{t.trainerOptions}</legend>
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
          <label>{t.rootNote}<select value={config.rootMidi - rootOctave}
            onChange={event => trainer.setRoot(rootOctave + Number(event.currentTarget.value))}>
            {rootNotes.map(midi => <option key={midi} value={midi}>{copy.pitchClass(midi)}</option>)}
          </select></label>
          <label>{t.scale}<ScaleSelect studio={studio} value={config.scale} rootMidi={config.rootMidi} allowOff={false}
            onChange={scale => { if (scale !== 'off') trainer.setScale(scale) }} /></label>
        </>}
      </div>
  </fieldset>
}
