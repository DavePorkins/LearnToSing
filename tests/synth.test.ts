import { describe, expect, it, vi } from 'vitest'
import { ReferenceSynth, timbres } from '../src/audio/synth'
import { midiToHz } from '../src/audio/pitchMath'
import type { ReferenceAutomation } from '../src/audio/pitchProtocol'
import { referenceFrequency } from '../src/audio/voiceDiscriminator'
import { pianoNoteInOctave } from '../src/ui/pianoRange'

function fakeContext(nativeHold = true) {
  const param = () => ({
    value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    cancelAndHoldAtTime: nativeHold ? vi.fn() : undefined,
  })
  const node = () => ({ connect: <T>(destination: T) => destination, disconnect: vi.fn() })
  const time = { currentTime: 0 }
  const context = {
    get currentTime() { return time.currentTime },
    destination: node(),
    createGain: vi.fn(() => ({ ...node(), gain: param() })),
    createBiquadFilter: vi.fn(() => ({ ...node(), type: '', frequency: param(), Q: param() })),
    createPeriodicWave: vi.fn(() => ({})),
    createDynamicsCompressor: () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createOscillator: vi.fn(() => ({
      ...node(), frequency: param(), detune: param(), start: vi.fn(), stop: vi.fn(), setPeriodicWave: vi.fn(),
    })),
  }
  return { context: context as unknown as AudioContext, nodes: context, time }
}

describe('reference synth octave carry', () => {
  it('glides a piano Hold through octave 0 and 6 independently of the Trainer cue', () => {
    const { context, time, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.startDrone(53)
    synth.startDrone(60, undefined, 'trainer')
    time.currentTime = 0.1
    const low = pianoNoteInOctave(53, 0)
    synth.shiftHeldOctave(low - 53)
    expect(synth.soundingMidi(low, 0.15)).toBe(17)
    expect(synth.soundingMidi(60, 0.15)).toBe(60)

    time.currentTime = 0.2
    const high = pianoNoteInOctave(low, 6)
    synth.shiftHeldOctave(high - low)
    synth.stopDrone('trainer')
    expect(synth.soundingMidi(high, 0.25)).toBe(89)
    expect(synth.soundingMidi(60, 0.25)).toBe(89)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(4)
  })

  it('glides a sustained and a pressed voice without retriggering or losing the held key ID', () => {
    const { context, time, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.noteOn(55, 'KeyG')
    synth.startDrone(48)
    expect(synth.soundingMidi(55, 0)).toBe(55)

    time.currentTime = 0.1
    synth.shiftHeldOctave(12)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(4)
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

describe('reference synth transitions', () => {
  it('reports the playback clock, interrupted glides and release end to the engine', () => {
    const { context, time } = fakeContext()
    const publish = vi.fn<(hz: number, automation: ReferenceAutomation) => void>()
    const synth = new ReferenceSynth(context, undefined, publish)
    synth.setTimbre('sine')
    synth.startDrone(55)
    expect(publish).toHaveBeenLastCalledWith(midiToHz(55), {
      id: 1, at: 0, targetHz: midiToHz(55), glideEnd: 0, stopAt: Infinity,
    })

    time.currentTime = 0.1
    synth.glideTo(67, 0.2)
    const [referenceHz, glide] = publish.mock.lastCall!
    expect(referenceFrequency({ ...glide, referenceHz }, 0.2)).toBeCloseTo(midiToHz(61))

    time.currentTime = 0.2
    synth.glideTo(55, 0.2, 0.1)
    const [retargetHz, retarget] = publish.mock.lastCall!
    expect(retargetHz).toBeCloseTo(midiToHz(61))
    expect(retarget.stopAt).toBeCloseTo(0.525)

    time.currentTime = 0.3
    synth.stopDrone()
    expect(publish.mock.lastCall?.[1].stopAt).toBeCloseTo(0.325)
  })

  it.each(timbres)('plays every C0 through B6 fundamental with %s and reinforces the bass', timbre => {
    const { context, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre(timbre)
    for (let midi = 12; midi <= 95; midi++) {
      nodes.createOscillator.mockClear()
      nodes.createGain.mockClear()
      synth.startDrone(midi)
      expect(nodes.createOscillator.mock.results[0].value.frequency.value).toBeCloseTo(midiToHz(midi))
      expect(synth.soundingMidi(midi, 0.03)).toBe(midi)
      const bassMix = nodes.createGain.mock.results.at(-1)?.value.gain
      if (midi === 12) expect(bassMix?.setValueAtTime).toHaveBeenCalledWith(0.6, 0)
      if (midi === 95) expect(bassMix?.setValueAtTime).toHaveBeenCalledWith(0, 0)
    }
    expect(nodes.createBiquadFilter.mock.results[0].value.type).toBe('highpass')
  })

  it('crossfades a replacement drone from silence and holds the pitch when retargeted mid-glide', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.startDrone(12)
    const first = nodes.createOscillator.mock.results[0].value
    time.currentTime = 0.1
    synth.glideTo(24, 0.2)
    time.currentTime = 0.2
    expect(synth.soundingMidi(18, 0.2)).toBeCloseTo(18)
    synth.glideTo(36, 0.01)
    expect(first.detune.cancelAndHoldAtTime).toHaveBeenLastCalledWith(0.2)
    expect(first.detune.linearRampToValueAtTime).toHaveBeenLastCalledWith(2400, 0.225)
    expect(synth.soundingMidi(18, 0.2)).toBeCloseTo(18)

    time.currentTime = 0.3
    synth.startDrone(95)
    const oldRelease = nodes.createGain.mock.results[3].value.gain
    const newEnvelope = nodes.createGain.mock.results[6].value.gain
    expect(oldRelease.cancelAndHoldAtTime).toHaveBeenCalledWith(0.3)
    expect(oldRelease.linearRampToValueAtTime).toHaveBeenCalledWith(0, 0.325)
    expect(first.stop).toHaveBeenCalledWith(0.325)
    expect(newEnvelope.setValueAtTime).toHaveBeenCalledWith(0, 0.3)
    expect(newEnvelope.linearRampToValueAtTime).toHaveBeenCalledWith(expect.any(Number), 0.325)
  })

  it('anchors an interrupted release to its current gain without cancelAndHoldAtTime', () => {
    const { context, nodes, time } = fakeContext(false)
    const synth = new ReferenceSynth(context)
    synth.playNote(95, 0.2, 'sine')
    time.currentTime = 0.17
    synth.stopAll()
    const gain = nodes.createGain.mock.results[3].value.gain
    expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.17)
    const [[level, at], [endLevel, end]] = gain.linearRampToValueAtTime.mock.calls.slice(-2)
    expect(level).toBeCloseTo(1 - 0.005 / 0.035)
    expect(at).toBe(0.17)
    expect(endLevel).toBe(0)
    expect(end - at).toBeCloseTo(0.025)
  })
})
