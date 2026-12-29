import { useEffect, useState } from 'react'
import { ClipStudio } from './ClipStudio'
import type { ClipSession } from './ClipStudio'
import { MicrotonalKeyboard } from './MicrotonalKeyboard'
import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { clampPitchView, maxTimeSpan, minTimeSpan, pitchMinMidi, pitchMaxMidi, studioScale } from './pitchView'
import { timbres, type Timbre } from '../audio/synth'
import { Trainer } from './Trainer'
import type { useTrainer } from './Trainer'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, trainer, clip, onLive, importStatus, onImport }: {
  clip?: ClipSession; onLive: () => void
  studio: StudioState; blocked: boolean; visible: boolean
  trainer: ReturnType<typeof useTrainer>
  importStatus?: 'loading' | 'failed'
  onImport: (file: File) => void
}) {
  const { target, starting } = trainer
  const { t } = studio.copy
  const { mode, customNotes } = trainer.config
  const [padMode, setPadMode] = useState(false)
  const [padRange, setPadRange] = useState({ min: 47.5, max: 72.5 })
  const [padDetails, setPadDetails] = useState(false)
  const [padPiano, setPadPiano] = useState(false)
  const [padFull, setPadFull] = useState(false)
  useEffect(() => {
    if (!visible || clip || blocked) setPadFull(false)
  }, [visible, clip, blocked])
  useEffect(() => {
    if (!padFull) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPadFull(false) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [padFull])
  function openPad() {
    trainer.stop()
    // Unlock the audio context from this explicit gesture before the first note.
    void studio.getSynth()
    setPadMode(true)
  }
  function exitPad() {
    setPadFull(false)
    setPadMode(false)
  }
  const span = padRange.max - padRange.min
  const center = (padRange.min + padRange.max) / 2
  const [detectedMidis, setDetectedMidis] = useState<readonly number[]>([])
  useEffect(() => {
    if (studio.musicMode && (target !== undefined || starting)) trainer.stop()
  }, [studio.musicMode, target, starting, trainer])
  if (clip) return <ClipStudio studio={studio} blocked={blocked} session={clip} onLive={onLive} />
  let trainerStatus: string | undefined
  if (studio.musicMode) trainerStatus = undefined
  else if (studio.trainerOpen && mode === 'tonleiter' && !trainer.hasNotes) trainerStatus = t.noScaleNotes
  else if (studio.trainerOpen && mode === 'custom' && target === undefined) {
    trainerStatus = customNotes.length ? t.customNoteCount(customNotes.length) : t.pickTrainingNotes
  }
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const pianoScale = { rootMidi, kind: studio.settings.pianoScale }
  const scale = studio.trainerOpen ? studioScale(trainer.config, pianoScale) : pianoScale
  const activeTarget = studio.trainerOpen ? target : undefined
  return <div className={'view studio-view' + (padMode ? ' synth-pad-view' : '') + (padMode && padFull && visible ? ' synth-pad-full' : '')}>
    {padMode && <div className="synth-pad-header">
      <button type="button" onClick={exitPad} aria-label={t.padExit}>← {t.studio}</button>
      <button type="button" disabled={studio.mic === 'starting'} aria-pressed={studio.mic === 'on'}
        onClick={() => studio.mic === 'on' ? studio.stopMic() : void studio.beginMic()}>{t.inputDevice}</button>
      <select aria-label={t.timbre} value={studio.settings.timbre}
        onChange={event => studio.updateSettings({ timbre: event.currentTarget.value as Timbre })}>
        {timbres.map(value => <option key={value} value={value}>{t.instruments[value]}</option>)}
      </select>
      <button type="button" aria-pressed={padFull} onClick={() => setPadFull(!padFull)} title={t.padFull} aria-label={t.padFull}>⛶</button>
      <button type="button" aria-expanded={padDetails} aria-label={t.padControls} onClick={() => setPadDetails(!padDetails)}>⋯</button>
    </div>}
    <PitchCanvas studio={studio} reference={padMode || studio.musicMode ? undefined : (activeTarget ?? rootMidi)} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={padMode || studio.musicMode || !studio.trainerOpen ? undefined : trainer} trainerStatus={padMode ? undefined : trainerStatus}
      onDetectedMidis={setDetectedMidis} importStatus={importStatus} onImport={onImport}
      padRange={padMode ? padRange : undefined} padCompact={padMode && !padDetails} onOpenPad={openPad} padBlocked={blocked} />
    {padMode && <div className="synth-pad-controls">
      <span className="synth-pad-hint">{t.padHint}</span>
      <label>{t.padRange}<input type="range" min={12} max={84} step={1} value={span}
        onChange={event => { const width = event.currentTarget.valueAsNumber; setPadRange(clampPitchView(center - width / 2, width)) }} /></label>
      <label>{t.padCenter}<input type="range" min={pitchMinMidi + span / 2} max={pitchMaxMidi - span / 2} step={0.5}
        value={center} onChange={event => setPadRange(clampPitchView(event.currentTarget.valueAsNumber - span / 2, span))} /></label>
      <label>{t.timeWidth}<input type="range" min={minTimeSpan} max={maxTimeSpan} step={0.1} value={studio.timeSpanSec}
        onChange={event => studio.setTimeSpanSec(event.currentTarget.valueAsNumber)} /></label>
      {padDetails && <div className="synth-pad-options">
        <button type="button" aria-pressed={padPiano} onClick={() => setPadPiano(!padPiano)}>{t.padPiano}</button>
        <button type="button" aria-pressed={studio.musicMode} onClick={studio.toggleMusicMode}>{t.musicMode}</button>
        <button type="button" aria-pressed={studio.settings.referenceMuted} onClick={() => studio.updateSettings({ referenceMuted: !studio.settings.referenceMuted })}>{studio.settings.referenceMuted ? t.unmuteReference : t.muteReference}</button>
      </div>}
    </div>}
    {(!padMode || padPiano) && <div className="studio-deck">
      {!padMode && studio.trainerOpen && <Trainer studio={studio} trainer={trainer} />}
      {studio.settings.tuning !== '12-edo'
        ? <MicrotonalKeyboard studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible && studio.mic === 'on' ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
        : <PianoBar studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible && studio.mic === 'on' ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />}
    </div>}
  </div>
}
