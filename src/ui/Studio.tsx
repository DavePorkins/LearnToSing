import { useEffect } from 'react'
import { ClipStudio } from './ClipStudio'
import type { ClipSession } from './ClipStudio'
import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { studioScale } from './pitchView'
import { Trainer } from './Trainer'
import type { useTrainer } from './Trainer'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, trainer, clip, onLive }: {
  clip?: ClipSession; onLive: () => void
  studio: StudioState; blocked: boolean; visible: boolean
  trainer: ReturnType<typeof useTrainer>
}) {
  const { target, starting } = trainer
  const { t } = studio.copy
  const { mode, customNotes } = trainer.config
  useEffect(() => {
    if (studio.musicMode && (target !== undefined || starting)) trainer.stop()
  }, [studio.musicMode, target, starting, trainer])
  if (clip) return <ClipStudio studio={studio} blocked={blocked} session={clip} onLive={onLive} />
  let trainerStatus: string | undefined
  if (studio.musicMode) trainerStatus = t.musicModeActive
  else if (mode === 'tonleiter' && !trainer.hasNotes) trainerStatus = t.noScaleNotes
  else if (mode === 'custom' && target === undefined) {
    trainerStatus = customNotes.length ? t.customNoteCount(customNotes.length) : t.pickTrainingNotes
  }
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const scale = studioScale(trainer.config, { rootMidi, kind: studio.settings.pianoScale })
  return <div className="view studio-view">
    <PitchCanvas studio={studio} reference={studio.musicMode ? undefined : (target ?? rootMidi)} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={studio.musicMode ? undefined : trainer} trainerStatus={trainerStatus} />
    <div className="studio-deck">
      <Trainer studio={studio} trainer={trainer} />
      <PianoBar studio={studio} blocked={blocked || !visible} target={target}
        scaleRoot={mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
        hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
        trainerActive={target !== undefined}
        onRootChange={trainer.setRoot}
        custom={mode === 'custom' && !starting && target === undefined
          ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
    </div>
  </div>
}
