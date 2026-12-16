import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked }: { studio: StudioState; blocked: boolean }) {
  return <div className="view studio-view">
    <PitchCanvas studio={studio} reference={studio.referenceMidi} showRecord />
    <PianoBar studio={studio} blocked={blocked} />
  </div>
}
