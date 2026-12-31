import { expect, it } from 'vitest'
import { diatonicChords } from '../src/audio/chords'
import { padTriad, toggleDegree } from '../src/audio/padChords'

const major = diatonicChords(60, 'major')
it('selects and deselects independently of playback and retains other choices', () => {
  const both = toggleDegree(toggleDegree([], 4), 0)
  expect(both).toEqual([0,4])
  expect(toggleDegree(both, 0)).toEqual([4])
  expect(toggleDegree([4], 4)).toEqual([])
})
it('limits the pad to selected roots across octaves', () => {
  const choices = [major[0], major[4]]
  expect(padTriad(62, choices)).toEqual([60,64,67])
  expect(padTriad(55, choices)).toEqual([55,59,62])
  expect(padTriad(71, choices)).toEqual([72,76,79])
  expect(padTriad(60, [])).toEqual([])
})
it('resists jitter without preventing deliberate slides', () => {
  expect(padTriad(61.08,major,60)[0]).toBe(60)
  expect(padTriad(61.3,major,60)).toEqual([62,65,69])
  expect(padTriad(59,major)).toEqual([59,62,65])
  expect(padTriad(69,diatonicChords(69,'minor'))).toEqual([69,72,76])
})
