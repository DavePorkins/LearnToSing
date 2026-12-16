import { useState } from 'react'
import type { ScaleKind } from '../audio/pitchMath'
import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { Trainer, useTrainer } from './Trainer'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible }: { studio: StudioState; blocked: boolean; visible: boolean }) {
  const [deck, setDeck] = useState<'piano' | 'trainer'>('piano')
  const [pianoScale, setPianoScale] = useState<ScaleKind>('off')
  const trainer = useTrainer(studio, visible && !blocked && deck === 'trainer')
  const piano = deck === 'piano'
  const { t } = studio.copy
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const scale = piano ? { rootMidi, kind: pianoScale }
    : { rootMidi: trainer.config.rootMidi, kind: trainer.config.mode === 'tonleiter' ? trainer.config.scale : 'off' } as const
  return <div className="view studio-view">
    <PitchCanvas studio={studio} reference={piano ? studio.referenceMidi : trainer.target} scale={scale}
      octaveAware={piano || trainer.config.octaveAware} visible={visible} scoring={piano || !trainer.listening} />
    <div className="studio-deck">
      <div className="deck-switch pills" role="group" aria-label={t.studioMode}>
        {(['piano', 'trainer'] as const).map(item => <button key={item} type="button"
          aria-pressed={deck === item} onClick={() => {
            if (item === deck) return
            studio.silence()
            studio.setRecordingTarget(item === 'piano' ? studio.referenceMidi : undefined)
            setDeck(item)
          }}>{t[item]}</button>)}
      </div>
      <div hidden={!piano}><PianoBar studio={studio} blocked={blocked || !visible || !piano}
        scale={pianoScale} setScale={setPianoScale} rootMidi={rootMidi} /></div>
      {!piano && <Trainer studio={studio} trainer={trainer} />}
    </div>
  </div>
}
