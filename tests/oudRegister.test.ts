import { expect, it } from 'vitest'
import { renderOudString } from '../src/audio/oud'

it.each([44100, 48000])('keeps C7 audible after the attack with headroom at %i Hz', rate => {
  const pcm = renderOudString(96, rate)
  const body = pcm.subarray(rate * .03, rate * .16)
  expect(Math.sqrt(body.reduce((sum, x) => sum + x * x, 0) / body.length)).toBeGreaterThan(.05)
  expect(pcm.every(x => Math.abs(x) < .97)).toBe(true)
})
