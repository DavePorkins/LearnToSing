import { describe, expect, it, vi } from 'vitest'
import { ReferenceSynth } from '../src/audio/synth'

function fakeContext() {
  const param = () => ({
    value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
  })
  const node = () => ({ connect: <T>(destination: T) => destination, disconnect: vi.fn() })
  const time = { currentTime: 0 }
  const context = {
    get currentTime() { return time.currentTime },
    destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createDynamicsCompressor: () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createOscillator: vi.fn(() => ({
      ...node(), frequency: param(), detune: param(), start: vi.fn(), stop: vi.fn(),
    })),
  }
  return { context: context as unknown as AudioContext, createOscillator: context.createOscillator, time }
}

describe('reference synth octave carry', () => {
  it('glides a sustained and a pressed voice without retriggering or losing the held key ID', () => {
    const { context, time, createOscillator } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.noteOn(55, 'KeyG')
    synth.startDrone(48)
    expect(synth.soundingMidi(55, 0)).toBe(55)

    time.currentTime = 0.1
    synth.shiftHeldOctave(12)
    expect(createOscillator).toHaveBeenCalledTimes(2)
    expect(synth.soundingMidi(61, 0.12)).toBeCloseTo(61)
    expect(synth.soundingMidi(67, 0.15)).toBe(67)
    expect(synth.soundingMidi(60, 0.15)).toBe(60)

    time.currentTime = 0.2
    synth.noteOff(67, 'KeyG')
    expect(synth.soundingMidi(67, 0.21)).toBe(67)
    expect(synth.soundingMidi(67, 0.23)).toBe(60)
    synth.stopAll()
    expect(synth.soundingMidi(60, 0.24)).toBeUndefined()
  })
})
