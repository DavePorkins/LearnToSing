import { centsBetween, midiToHz, nearestMidiAndCents, octaveEquivalentCents, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'

export function evaluatePitch(frequency: number, targetMidi: number, octaveFlexible: boolean) {
  if (!(frequency > 0) || !Number.isFinite(frequency)) return undefined
  const targetHz = midiToHz(targetMidi)
  const { midi } = nearestMidiAndCents(frequency)
  if (octaveFlexible) {
    const { cents, octaveOffset, isOctaveMatch } = octaveEquivalentCents(frequency, targetHz)
    return { midi, cents, octaveOffset, locked: isOctaveMatch }
  }
  const cents = centsBetween(frequency, targetHz)
  return { midi, cents, octaveOffset: 0, locked: Math.abs(cents) <= PITCH_TOLERANCE_CENTS }
}

export const referenceSeconds = 1.6
export const roomDecaySeconds = 0.5
export const listenSeconds = 8

export interface PracticeRun {
  mode: 'listen' | 'drone'
  startedAt: number
}

export type PracticePhase = 'idle' | 'reference' | 'settling' | 'sing' | 'complete' | 'drone'

export function practicePhase(run: PracticeRun | undefined, now: number): PracticePhase {
  if (!run || now < run.startedAt) return 'idle'
  if (run.mode === 'drone') return 'drone'
  const elapsed = now - run.startedAt
  if (elapsed < referenceSeconds) return 'reference'
  if (elapsed < referenceSeconds + roomDecaySeconds) return 'settling'
  if (elapsed < referenceSeconds + roomDecaySeconds + listenSeconds) return 'sing'
  return 'complete'
}

export function canScore(run: PracticeRun | undefined, sampleTime: number) {
  const phase = practicePhase(run, sampleTime)
  // Require the whole analysis window to fall after room decay.
  return phase === 'drone' || (phase === 'sing' && practicePhase(run, sampleTime - 0.064) === 'sing')
}
