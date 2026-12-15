import { describe, expect, it } from 'vitest'
import { routineDuration, routinePosition, starterRoutines } from '../src/curriculum/catalog'
import { canScore, evaluatePitch, practicePhase } from '../src/curriculum/evaluator'

describe('practice timing and scoring', () => {
  it('waits for the reference, decay and a fresh analysis window before scoring', () => {
    const run = { mode: 'listen', startedAt: 1 } as const
    expect(practicePhase(run, 1.5)).toBe('reference')
    expect(practicePhase(run, 2.8)).toBe('settling')
    expect(practicePhase(run, 3.11)).toBe('sing')
    expect(canScore(run, 3.11)).toBe(false)
    expect(canScore(run, 3.18)).toBe(true)
    expect(practicePhase(run, 11.11)).toBe('complete')
    expect(canScore(run, 11.11)).toBe(false)
  })

  it('keeps the actual sung MIDI note for octave-equivalent matches', () => {
    expect(evaluatePitch(220, 69, true)).toEqual({ midi: 57, cents: 0, octaveOffset: -1, locked: true })
    expect(evaluatePitch(220, 69, false)).toMatchObject({ midi: 57, locked: false })
    expect(evaluatePitch(440, 69, false)).toMatchObject({ midi: 69, locked: true })
    expect(evaluatePitch(0, 69, true)).toBeUndefined()
  })

  it('counts down box breathing across phases and rounds', () => {
    const box = starterRoutines[0]
    expect(routineDuration(box)).toBe(48)
    expect(routinePosition(box, 3.8)).toEqual({ step: 'breatheIn', remaining: 1 })
    expect(routinePosition(box, 4)).toEqual({ step: 'holdIn', remaining: 4 })
    expect(routinePosition(box, 15)).toEqual({ step: 'holdOut', remaining: 1 })
    expect(routinePosition(box, 16)).toEqual({ step: 'breatheIn', remaining: 4 })
    expect(routinePosition(box, 48)).toBeUndefined()
  })
})