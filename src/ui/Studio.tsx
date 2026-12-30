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
  const [octaveRequest, requestOctave] = useState<{ octave: number }>()
  const [pianoOpen, setPianoOpen] = useState(true)
  const [detectedMidis, setDetectedMidis] = useState<readonly number[]>([])
  const [chordHighlights, setChordHighlights] = useState<readonly DiatonicChord[]>([])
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
  return <div className={'view studio-view' + (!pianoOpen && !studio.trainerOpen ? ' piano-collapsed' : '')}>
    <PitchCanvas onOctave={octave => { setPianoOpen(true); requestOctave({ octave }) }} studio={studio} reference={studio.musicMode ? undefined : (activeTarget ?? rootMidi)} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={studio.musicMode || !studio.trainerOpen ? undefined : trainer} trainerStatus={trainerStatus}
      onDetectedMidis={setDetectedMidis} importStatus={importStatus} onImport={onImport}
      pianoOpen={pianoOpen} onTogglePiano={() => setPianoOpen(!pianoOpen)} padBlocked={blocked}
      padHold={trainer.config.sustain && activeTarget === undefined} chordHighlights={chordHighlights} />
    {(pianoOpen || studio.trainerOpen) && <div className="studio-deck">
      {studio.trainerOpen && <Trainer studio={studio} trainer={trainer} />}
      {pianoOpen && (studio.settings.tuning !== '12-edo'
        ? <MicrotonalKeyboard octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
        : <PianoBar octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          onChordHighlights={setChordHighlights}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />)}
    </div>}
  </div>
}
