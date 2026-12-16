import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { Trainer, useTrainer } from './Trainer'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, deck }: {
  studio: StudioState; blocked: boolean; visible: boolean; deck: 'piano' | 'trainer'
}) {
  const trainer = useTrainer(studio, visible && !blocked && deck === 'trainer')
  const piano = deck === 'piano'
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const scale = piano ? { rootMidi, kind: studio.settings.pianoScale }
    : { rootMidi: trainer.config.rootMidi, kind: trainer.config.mode === 'tonleiter' ? trainer.config.scale : 'off' } as const
  return <div className="view studio-view">
    <PitchCanvas studio={studio} reference={piano ? studio.referenceMidi : trainer.target} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible} scoring={piano || !trainer.listening} />
    <div className="studio-deck">
      <div hidden={!piano}><PianoBar studio={studio} blocked={blocked || !visible || !piano} /></div>
      {!piano && <Trainer studio={studio} trainer={trainer} />}
    </div>
  </div>
}
