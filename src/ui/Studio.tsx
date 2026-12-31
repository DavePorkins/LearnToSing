import { useEffect, useState } from 'react'
import type { DiatonicChord } from '../audio/chords'
import { ClipStudio } from './ClipStudio'
import type { ClipSession } from './ClipStudio'
import { MicrotonalKeyboard } from './MicrotonalKeyboard'
import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { studioScale } from './pitchView'
import { Trainer } from './Trainer'
import type { useTrainer } from './Trainer'
import type { SampleTool } from './useLiveSampler'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, trainer, clip, onLive, importStatus, onImport, zenMode = false, onExitZen }: {
  clip?: ClipSession; onLive: () => void
  studio: StudioState; blocked: boolean; visible: boolean
  trainer: ReturnType<typeof useTrainer>
  importStatus?: 'loading' | 'failed'
  onImport: (file: File) => void
  zenMode?: boolean; onExitZen?: () => void
}) {
  const { target, starting } = trainer
  const { t } = studio.copy
  const { mode, customNotes } = trainer.config
  const [octaveRequest, requestOctave] = useState<{ octave: number }>()
  const [pianoOpen, setPianoOpen] = useState(true)
  const [sampleTool, setSampleTool] = useState<SampleTool | undefined>(undefined)
  const [zenHold, setZenHold] = useState(false)
  const [pianoRange, setPianoRange] = useState<{ minMidi: number; maxMidi: number }>({ minMidi: 48, maxMidi: 59 })
  const [detectedMidis, setDetectedMidis] = useState<readonly number[]>([])
  const [chordHighlights, setChordHighlights] = useState<readonly DiatonicChord[]>([])
  useEffect(() => {
    if (studio.musicMode && (target !== undefined || starting)) trainer.stop()
  }, [studio.musicMode, target, starting, trainer])
  useEffect(() => {
    if (!zenMode) return
    setPianoOpen(false)
    setSampleTool(undefined)
    setZenHold(false)
    if (studio.trainerOpen) studio.setTrainerOpen(false)
    if (target !== undefined || starting) trainer.stop()
  }, [zenMode])
  if (clip) return <ClipStudio studio={studio} blocked={blocked} session={clip} onLive={onLive} />
  let trainerStatus: string | undefined
  if (zenMode || studio.musicMode) trainerStatus = undefined
  else if (studio.trainerOpen && mode === 'tonleiter' && !trainer.hasNotes) trainerStatus = t.noScaleNotes
  else if (studio.trainerOpen && mode === 'custom' && target === undefined) {
    trainerStatus = customNotes.length ? t.customNoteCount(customNotes.length) : t.pickTrainingNotes
  }
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const pianoScale = { rootMidi, kind: studio.settings.pianoScale }
  const scale = studio.trainerOpen && !zenMode ? studioScale(trainer.config, pianoScale) : pianoScale
  const activeTarget = studio.trainerOpen && !zenMode ? target : undefined
  const deckOpen = zenMode ? pianoOpen : (pianoOpen || studio.trainerOpen)
  const effectiveHold = zenMode ? zenHold : (trainer.config.sustain && activeTarget === undefined)
  const togglePadHold = () => {
    if (zenMode) setZenHold(v => !v)
    else trainer.toggleSustain()
  }
  return <div className={'view studio-view' + (!deckOpen ? ' piano-collapsed' : '') + (zenMode ? ' studio-zen' : '')}>
    <PitchCanvas onOctave={octave => { if (pianoOpen) requestOctave({ octave }) }} studio={studio}
      reference={zenMode || studio.musicMode ? undefined : (activeTarget ?? rootMidi)} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={zenMode || studio.musicMode || !studio.trainerOpen ? undefined : trainer} trainerStatus={trainerStatus}
      onDetectedMidis={setDetectedMidis} importStatus={importStatus} onImport={onImport}
      pianoOpen={pianoOpen} onTogglePiano={() => setPianoOpen(!pianoOpen)} padBlocked={blocked}
      sampleTool={sampleTool} onSampleToolChange={setSampleTool}
      padHold={effectiveHold} onTogglePadHold={togglePadHold}
      chordHighlights={zenMode ? undefined : chordHighlights}
      pianoRange={pianoOpen ? pianoRange : undefined}
      zenMode={zenMode} onExitZen={onExitZen} />
    {deckOpen && <div className="studio-deck">
      {!zenMode && studio.trainerOpen && <Trainer studio={studio} trainer={trainer} />}
      {pianoOpen && (!zenMode && studio.settings.tuning !== '12-edo'
        ? <MicrotonalKeyboard octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          onRangeChange={setPianoRange}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
        : <PianoBar octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible && !zenMode ? detectedMidis : undefined}
          scaleRoot={!zenMode && studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={zenMode ? false : trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          onRangeChange={setPianoRange}
          onSelectSoundBrush={() => setSampleTool(undefined)}
          onChordHighlights={zenMode ? undefined : setChordHighlights}
          custom={!zenMode && studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />)}
    </div>}
  </div>
}
