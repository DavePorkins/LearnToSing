import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { Trainer } from './Trainer'
import type { useTrainer } from './Trainer'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, deck, trainer }: {
  studio: StudioState; blocked: boolean; visible: boolean; deck: 'piano' | 'trainer'
  trainer: ReturnType<typeof useTrainer>
}) {
  const piano = deck === 'piano'
  const target = piano ? undefined : trainer.target
  const { t } = studio.copy
  const { mode, customNotes } = trainer.config
  let trainerStatus: string | undefined
  if (!piano) {
    if (target !== undefined && !trainer.canAutoAdvance) trainerStatus = t.manualTrainerAdvance
    else if (mode === 'tonleiter' && !trainer.hasNotes) trainerStatus = t.noScaleNotes
    else if (mode === 'custom') trainerStatus = customNotes.length ? t.customNoteCount(customNotes.length) : t.pickTrainingNotes
  }
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const scale = piano ? { rootMidi, kind: studio.settings.pianoScale }
    : { rootMidi: trainer.config.rootMidi, kind: trainer.config.mode === 'tonleiter' ? trainer.config.scale : 'off' } as const
  return <div className="view studio-view">
    <PitchCanvas studio={studio} reference={target ?? rootMidi} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={piano ? undefined : trainer} trainerStatus={trainerStatus} />
    <div className="studio-deck">
      {!piano && <Trainer studio={studio} trainer={trainer} />}
      <PianoBar studio={studio} blocked={blocked || !visible} target={target}
        hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
        trainerActive={!piano && (trainer.starting || target !== undefined)}
        onRootChange={!piano && trainer.config.mode === 'tonleiter' ? trainer.setRoot : undefined}
        custom={!piano && trainer.config.mode === 'custom'
          ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
    </div>
  </div>
}
