export type VolumeMode = 'quiet' | 'apartment' | 'free'
export type RoutineId = 'box' | 'release' | 'hum' | 'straw'
export type StepId = 'breatheIn' | 'holdIn' | 'breatheOut' | 'holdOut' | 'jaw' | 'face' | 'ng' | 'rest' | 'glide'

export interface Routine {
  id: RoutineId
  stage: 0 | 1 | 2
  rounds: number
  steps: readonly { id: StepId; seconds: number }[]
}

export const starterRoutines: readonly Routine[] = [
  {
    id: 'box', stage: 0, rounds: 3,
    steps: [{ id: 'breatheIn', seconds: 4 }, { id: 'holdIn', seconds: 4 },
      { id: 'breatheOut', seconds: 4 }, { id: 'holdOut', seconds: 4 }],
  },
  {
    id: 'release', stage: 1, rounds: 1,
    steps: [{ id: 'jaw', seconds: 20 }, { id: 'face', seconds: 20 }],
  },
  {
    id: 'hum', stage: 2, rounds: 4,
    steps: [{ id: 'ng', seconds: 5 }, { id: 'rest', seconds: 5 }],
  },
  {
    id: 'straw', stage: 2, rounds: 4,
    steps: [{ id: 'glide', seconds: 6 }, { id: 'rest', seconds: 6 }],
  },
]

export function routineDuration(routine: Routine) {
  return routine.rounds * routine.steps.reduce((total, step) => total + step.seconds, 0)
}

export function routinePosition(routine: Routine, elapsed: number) {
  const roundDuration = routineDuration(routine) / routine.rounds
  if (elapsed >= roundDuration * routine.rounds) return undefined
  let roundElapsed = Math.max(0, elapsed) % roundDuration
  for (const step of routine.steps) {
    if (roundElapsed < step.seconds) return { step: step.id, remaining: Math.ceil(step.seconds - roundElapsed) }
    roundElapsed -= step.seconds
  }
  return undefined
}
