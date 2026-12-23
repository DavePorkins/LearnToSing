import { describe, expect, it } from 'vitest'
import {
  formatMicrotonalNote, maqamScaleMidis, microtonalOctaveKeys, nearestTuningStep, normalizeTuning, tuningStepsInRange,
} from '../src/audio/microtonal'
import { centsBetween, midiToHz } from '../src/audio/pitchMath'

describe('microtonal tuning', () => {
  it('uses standard semitones and falls back for missing or unknown tuning settings', () => {
    expect(normalizeTuning(undefined)).toBe('12-edo')
    expect(normalizeTuning('19-edo')).toBe('12-edo')
    expect(normalizeTuning('ribbon')).toBe('ribbon')
    expect(tuningStepsInRange('12-edo', 68.5, 71).map(step => step.label)).toEqual(['A4', 'B♭4', 'B4'])
    expect(formatMicrotonalNote(70.9, '12-edo', 'german')).toBe('H4')
  })

  it('provides an inclusive quarter-tone grid and 24 distinct playable keys per octave', () => {
    const steps = tuningStepsInRange('24-edo', 60, 62)
    expect(steps.map(step => step.label)).toEqual(['C4', 'C¼♯4', 'C♯4', 'C¾♯4', 'D4'])
    expect(steps.map(step => step.isQuarter)).toEqual([false, true, false, true, false])
    expect(steps.map(step => step.isRoot)).toEqual([true, false, false, false, false])
    expect(steps[1].hz).toBe(midiToHz(60.5))
    expect(tuningStepsInRange('24-edo', 71.4, 72).map(step => step.label)).toEqual(['B¼♯4', 'C5'])
    expect(formatMicrotonalNote(71.5, '24-edo', 'german')).toBe('H¼♯4')
    expect(formatMicrotonalNote(70, '24-edo', 'german')).toBe('B4')
    expect(microtonalOctaveKeys('24-edo', 4)).toHaveLength(24)
  })

  it('uses 31 equal steps with close approximations to the 5:4 and 7:4 intervals', () => {
    const steps = microtonalOctaveKeys('31-edo', 4)
    expect(steps).toHaveLength(31)
    for (let i = 1; i < steps.length; i++) expect(steps[i].midi - steps[i - 1].midi).toBeCloseTo(12 / 31)
    expect(centsBetween(steps[10].hz, steps[0].hz * 5 / 4)).toBeCloseTo(0.78, 2)
    expect(centsBetween(steps[25].hz, steps[0].hz * 7 / 4)).toBeCloseTo(-1.08, 2)
    expect(steps[10].centOffset).toBeCloseTo(-12.9032, 4)
    expect(formatMicrotonalNote(steps[10].midi, '31-edo', 'german')).toBe('E4 −13 ct')
  })

  it('uses the exact 5-limit ratios, with a movable root and repeated octaves', () => {
    const steps = microtonalOctaveKeys('just-5', 4)
    const ratios = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8]
    expect(steps).toHaveLength(ratios.length)
    for (const [index, ratio] of ratios.entries()) expect(steps[index].hz / steps[0].hz).toBeCloseTo(ratio, 12)
    expect(steps[4].centOffset).toBeCloseTo(-13.6863, 4)
    expect(steps[7].centOffset).toBeCloseTo(1.955, 3)
    expect(formatMicrotonalNote(steps[4].midi, 'just-5', 'international')).toBe('E4 −14 ct')
    expect(tuningStepsInRange('just-5', 43, 73, 67).filter(step => step.isRoot).map(step => step.midi))
      .toEqual([43, 55, 67])
    expect(microtonalOctaveKeys('just-5', 4, 67)).toHaveLength(12)
    expect(formatMicrotonalNote(71, 'just-5', 'german', 67)).toBe('H4 −14 ct')
  })

  it('measures signed cents and searches across octave boundaries', () => {
    expect(nearestTuningStep(60.62, '24-edo')?.step.midi).toBe(60.5)
    expect(nearestTuningStep(60.62, '24-edo')?.cents).toBeCloseTo(12)
    expect(nearestTuningStep(71.8, '24-edo')?.step.midi).toBe(72)
    expect(nearestTuningStep(71.8, '24-edo')?.cents).toBeCloseTo(-20)
    expect(nearestTuningStep(60.25, '24-edo')?.step.midi).toBe(60)
    expect(nearestTuningStep(63.8631, 'just-5')?.cents).toBeCloseTo(0, 2)
    expect(nearestTuningStep(NaN, 'just-5')).toBeUndefined()
    expect(tuningStepsInRange('24-edo', 61, 60)).toEqual([])
    expect(tuningStepsInRange('24-edo', -Infinity, 60)).toEqual([])
  })

  it('describes a continuous ribbon pitch relative to standard note ticks', () => {
    expect(formatMicrotonalNote(71.13, 'ribbon', 'german')).toBe('H4 +13 ct')
    expect(formatMicrotonalNote(59.78, 'ribbon', 'international')).toBe('C4 −22 ct')
    expect(tuningStepsInRange('ribbon', 71, 72).map(step => step.midi)).toEqual([71, 72])
  })

  it('transposes representative maqam pitch sets without forcing Saba to an octave', () => {
    expect(maqamScaleMidis('bayati', 62)).toEqual([62, 63.5, 65, 67, 69, 70, 72, 74])
    expect(maqamScaleMidis('rast', 60)).toEqual([60, 62, 63.5, 65, 67, 69, 70.5, 72])
    expect(maqamScaleMidis('hijaz', 62)).toEqual([62, 63, 66, 67, 69, 70, 72, 74])
    expect(maqamScaleMidis('saba', 62)).toEqual([62, 63.5, 65, 66, 69, 70, 72, 73])
  })
})
