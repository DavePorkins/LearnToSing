import { describe, expect, it, vi } from 'vitest'
import { ReferenceSynth, timbres } from '../src/audio/synth'
import { PianoSampleBank } from '../src/audio/pianoSampler'
import { midiToHz } from '../src/audio/pitchMath'
import type { ReferenceAutomation } from '../src/audio/pitchProtocol'
import { referenceFrequency } from '../src/audio/voiceDiscriminator'
import { pianoNoteInOctave } from '../src/ui/pianoRange'
import { fakeContext } from './fakeContext'

describe('reference synth octave carry', () => {
  it('glides a piano Hold through octave 0 and 6', () => {
    const { context, time, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.startDrone(53)
    time.currentTime = 0.1
    const low = pianoNoteInOctave(53, 0)
    synth.shiftHeldOctave(low - 53)
    expect(synth.soundingMidi(low, 0.15)).toBe(17)

    time.currentTime = 0.2
    const high = pianoNoteInOctave(low, 6)
    synth.shiftHeldOctave(high - low)
    expect(synth.soundingMidi(high, 0.25)).toBe(89)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(2)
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
    expect(synth.soundingMidi(67, 0.24)).toBe(60)
    synth.stopAll()
    expect(synth.soundingMidi(60, 0.26)).toBeUndefined()
  })
})

describe('fractional reference pitches', () => {
  it('starts exact fractional cues, held notes and drones and carries them across octaves', () => {
    const { context, time, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.playNote(63.8631, 0.25)
    synth.noteOn(60.5, 'quarter-tone')
    synth.startDrone(67.0196)
    for (const [index, midi] of [63.8631, 60.5, 67.0196].entries()) {
      expect(nodes.createOscillator.mock.results[index * 2].value.frequency.value).toBe(midiToHz(midi))
    }

    time.currentTime = 0.2
    synth.shiftHeldOctave(12)
    expect(synth.soundingMidi(72.5, 0.25)).toBeCloseTo(72.5, 10)
    expect(synth.soundingMidi(79.0196, 0.25)).toBeCloseTo(79.0196, 10)
    time.currentTime = 0.26
    synth.noteOff(72.5, 'quarter-tone')
    expect(synth.soundingMidi(72.5, 0.3)).toBeCloseTo(79.0196, 10)
  })

  it('keeps adjacent fractional keys independent when their default IDs are used', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.noteOn(60.5)
    synth.noteOn(60.5001)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(4)
    synth.noteOff(60.5)
    expect(nodes.createOscillator.mock.results[2].value.stop).not.toHaveBeenCalled()
    time.currentTime = 0.05
    expect(synth.soundingMidi(60.5, 0.05)).toBe(60.5001)
  })

  it.each([true, false])('smooths and interrupts one identified voice (native hold: %s)', nativeHold => {
    const { context, time, nodes } = fakeContext(nativeHold)
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.noteOn(60.5, 'finger-1', true)
    synth.noteOn(60.5, 'finger-2', true)
    const first = nodes.createOscillator.mock.results[0].value
    const other = nodes.createOscillator.mock.results[2].value
    time.currentTime = 0.2
    synth.updateVoicePitch('finger-1', 64.5)
    expect(first.detune.setTargetAtTime).toHaveBeenLastCalledWith(400, 0.2, 0.012)
    expect(other.detune.setTargetAtTime).not.toHaveBeenCalled()
    expect(synth.soundingMidi(60.5, 0.212)).toBe(60.5)
    const intermediate = 60.5 + 4 * (1 - Math.exp(-1))
    expect(synth.soundingMidi(65, 0.212)).toBeCloseTo(intermediate, 10)

    time.currentTime = 0.212
    synth.updateVoicePitch('finger-1', 66.75)
    expect(first.detune.setValueAtTime.mock.calls.at(-2)?.[0]).toBeCloseTo((intermediate - 60.5) * 100)
    expect(first.detune.setTargetAtTime).toHaveBeenLastCalledWith(625, 0.212, 0.012)
    expect(synth.soundingMidi(67, 0.32)).toBe(66.75)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(4)
    time.currentTime = 0.32
    synth.noteOff(66.75, 'finger-1')
    expect(synth.soundingMidi(67, 0.36)).toBe(60.5)
  })
})

describe('reference synth transitions', () => {
  it('smooths rapid slider changes and mute on the audio clock without snapping the gain', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    const master = nodes.createGain.mock.results[0].value.gain
    const initial = master.value

    time.currentTime = 0.1
    synth.setVolume(0.5)
    time.currentTime = 0.105
    synth.setVolume(1.2)
    time.currentTime = 0.11
    synth.setVolume(0)
    expect(master.setTargetAtTime.mock.calls).toEqual([
      [0.54, 0.1, 0.015], [1.08, 0.105, 0.015], [0, 0.11, 0.015],
    ])
    expect(master.value).toBe(initial)
    expect(master.setValueAtTime).not.toHaveBeenCalled()
  })

  it('hands a held D3 to the Trainer without starting another voice or letting the piano stop it', () => {
    const { context, time, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.startDrone(50, undefined, 'piano')
    time.currentTime = 0.2
    synth.startDrone(50, undefined, 'trainer')
    synth.stopDrone('piano')
    expect(synth.glideTo(60, 0.2, undefined, 'piano')).toBe(false)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(5)
    for (const { value } of nodes.createOscillator.mock.results) expect(value.stop).not.toHaveBeenCalled()
    expect(synth.soundingMidi(50, 0.3)).toBe(50)

    synth.stopDrone('trainer')
    expect(synth.soundingMidi(50, 0.24)).toBe(50)
    expect(synth.soundingMidi(50, 0.26)).toBeUndefined()
  })

  it.each(timbres)('schedules a %s cue to fade to zero and stop on the audio clock', timbre => {
    const { context, time, nodes } = fakeContext()
    const publish = vi.fn<(hz: number, automation: ReferenceAutomation) => void>()
    const synth = new ReferenceSynth(context, undefined, publish)
    synth.setTimbre(timbre)
    const start = 2
    time.currentTime = start
    synth.startDrone(50)
    const sources = timbre === 'oud' ? nodes.createBufferSource : nodes.createOscillator
    const previous = sources.mock.results[0].value
    const cueSource = sources.mock.results.length
    const cueGain = nodes.createGain.mock.results.length
    time.currentTime = start + 0.3
    const cueEnd = synth.playCue(55, 1.2, 'trainer')
    const stopAt = publish.mock.lastCall![1].stopAt
    expect(cueEnd).toBe(stopAt)
    expect(stopAt).toBeCloseTo(3.5, 6)
    expect(previous.stop.mock.lastCall![0]).toBeCloseTo(2.356, 6)
    for (const { value } of sources.mock.results.slice(cueSource)) {
      expect(value.start).toHaveBeenCalledWith(time.currentTime)
      expect(value.stop).toHaveBeenCalledWith(stopAt)
      expect(value.disconnect).not.toHaveBeenCalled()
    }
    const release = nodes.createGain.mock.results[cueGain + 1].value.gain
    const [level, end] = release.linearRampToValueAtTime.mock.lastCall!
    expect(level).toBe(0)
    expect(end - release.cancelAndHoldAtTime!.mock.lastCall![0]).toBeCloseTo(0.035, 6)
    expect(end).toBeLessThan(stopAt)
    expect(synth.soundingMidi(55, stopAt - 0.02)).toBe(55)
    expect(synth.soundingMidi(55, stopAt + 0.001)).toBeUndefined()
  })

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
    expect(retarget.stopAt).toBeCloseTo(0.531, 6)

    time.currentTime = 0.3
    synth.stopDrone()
    expect(publish.mock.lastCall?.[1].stopAt).toBeCloseTo(0.356, 6)
  })

  it.each(timbres.filter(timbre => timbre !== 'oud'))('plays every C0 through B6 fundamental with %s and reinforces the bass', timbre => {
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
      if (midi === 12) expect(bassMix?.setValueAtTime).toHaveBeenCalledWith(0.85, 0)
      if (midi === 95) expect(bassMix?.setValueAtTime).toHaveBeenCalledWith(0, 0)
    }
    expect(nodes.createBiquadFilter.mock.results[0].value.type).toBe('highpass')
  })

  it.each(timbres.filter(timbre => timbre !== 'oud'))('adds second and third harmonics to octave 2 and attenuates the treble for %s', timbre => {
    const { context, nodes } = fakeContext()
    const synth = new ReferenceSynth(context)
    const [, harmonics] = nodes.createPeriodicWave.mock.calls[0]
    expect(harmonics[1]).toBe(0)
    expect(harmonics[2]).toBeGreaterThan(0.5)
    expect(harmonics[3]).toBeGreaterThan(0.4)
    function levels(midi: number) {
      const start = nodes.createGain.mock.results.length
      synth.startDrone(midi, timbre)
      const register = nodes.createGain.mock.results[start + 2].value.gain
      const bass = nodes.createGain.mock.results.at(-1)!.value.gain
      return { db: 20 * Math.log10(register.setValueAtTime.mock.lastCall![0]), bass: bass.setValueAtTime.mock.lastCall![0] }
    }

    expect(levels(36).bass).toBeCloseTo(0.85)
    expect(levels(47).bass).toBeGreaterThan(0.15)
    expect(levels(48).bass).toBeGreaterThan(0.3)
    expect(levels(54).bass).toBe(0)
    expect([60, 72, 84, 95].map(midi => levels(midi).db)).toEqual([
      0, expect.closeTo(-3.4), expect.closeTo(-6.8), expect.closeTo(-8.5),
    ])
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
    synth.startDrone(95, undefined, 'trainer')
    const oldRelease = nodes.createGain.mock.results[3].value.gain
    const newEnvelope = nodes.createGain.mock.results[8].value.gain
    expect(oldRelease.cancelAndHoldAtTime).toHaveBeenCalledWith(0.3)
    expect(oldRelease.linearRampToValueAtTime).toHaveBeenCalledWith(0, 0.355)
    expect(first.stop).toHaveBeenCalledWith(0.356)
    expect(newEnvelope.setValueAtTime).toHaveBeenCalledWith(0, 0.3)
    expect(newEnvelope.linearRampToValueAtTime).toHaveBeenCalledWith(expect.any(Number), 0.355)
    expect(synth.soundingMidi(12, 0.36)).toBe(95)
  })

  it('ramps the pad cutoff from its current value on interrupted glides', () => {
    const { context, nodes, time } = fakeContext(false)
    const synth = new ReferenceSynth(context)
    synth.setTimbre('softPad')
    synth.startDrone(69)
    const cutoff = nodes.createBiquadFilter.mock.results[1].value.frequency
    time.currentTime = 0.1
    synth.glideTo(81, 0.2)
    expect(cutoff.linearRampToValueAtTime.mock.lastCall![0]).toBeCloseTo(2112)
    time.currentTime = 0.2
    synth.glideTo(57, 0.2)
    const [[held, at], [target, end]] = cutoff.linearRampToValueAtTime.mock.calls.slice(-2)
    expect(held).toBeCloseTo(1584)
    expect(at).toBeCloseTo(0.2)
    expect(target).toBe(650)
    expect(end).toBeCloseTo(0.4)
  })

  it('anchors an interrupted release to its current gain without cancelAndHoldAtTime', () => {
    const { context, nodes, time } = fakeContext(false)
    const synth = new ReferenceSynth(context)
    synth.startDrone(95, 'sine')
    time.currentTime = 0.1
    synth.stopDrone()
    time.currentTime = 0.11
    synth.stopAll()
    const gain = nodes.createGain.mock.results[3].value.gain
    expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.11)
    const [[level, at], [endLevel, end]] = gain.linearRampToValueAtTime.mock.calls.slice(-2)
    expect(level).toBeCloseTo(1 - 0.01 / 0.055)
    expect(at).toBe(0.11)
    expect(endLevel).toBe(0)
    expect(end - at).toBeCloseTo(0.03)
  })
})

describe('speaker trainer sustain', () => {
  it.each(['phase', 'octave'] as const)('routes exact partials and schedules %s only on the odd bus', kind => {
    const { context, nodes, time } = fakeContext()
    const publish = vi.fn()
    const report = vi.fn()
    const synth = new ReferenceSynth(context, undefined, publish, report)
    synth.startDrone(36, undefined, 'trainer', true)
    const oscillators = nodes.createOscillator.mock.results.map(result => result.value)
    expect(oscillators.map(o => o.frequency.value)).toEqual([1, 2, 3, 4].map(h => h * midiToHz(36)))
    expect(publish.mock.lastCall![1].activeSustain).toBe(true)
    type Gain = ReturnType<typeof nodes.createGain>
    const partials = oscillators.map(o => o.connect.mock.calls[0][0] as Gain)
    expect(partials.map(g => g.gain.value)).toEqual([0.78, 0.30, 0.11, 0.04])
    const buses = partials.map(g => g.connect.mock.calls[0][0] as Gain)
    expect(buses[0]).toBe(buses[2])
    expect(buses[1]).toBe(buses[3])
    expect(buses[0]).not.toBe(buses[1])
    time.currentTime = 0.5
    const probe = synth.scheduleProbe(kind)!
    expect(report).toHaveBeenCalledWith(probe)
    expect(probe.plateau - probe.start).toBeCloseTo(0.030)
    expect(probe.end - probe.restore).toBeCloseTo(0.030)
    expect(buses[0].gain.linearRampToValueAtTime.mock.calls).toEqual([
      [kind === 'phase' ? -1 : 0, probe.plateau], [1, probe.end],
    ])
    expect(buses[1].gain.linearRampToValueAtTime).not.toHaveBeenCalled()
    expect(synth.scheduleProbe(kind)).toBeUndefined()
    synth.setTimbre('organ')
    expect(nodes.createOscillator).toHaveBeenCalledTimes(4)
    synth.stopDrone('trainer')
    expect(synth.scheduleProbe(kind)).toBeUndefined()
  })
})

describe('pad expression', () => {
  it('keeps piano swipes on fixed semitones, retriggering only when crossing a key boundary', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.noteOn(60.27, 'finger', true)
    const first = nodes.createOscillator.mock.results[0].value
    synth.updateVoicePitch('finger', 60.49)
    expect(nodes.createOscillator).toHaveBeenCalledTimes(5)
    expect(synth.soundingMidi(60, 0.02)).toBe(60)
    time.currentTime = 0.04
    synth.updateVoicePitch('finger', 60.51)
    expect(first.detune.setTargetAtTime).not.toHaveBeenCalled()
    expect(first.detune.linearRampToValueAtTime).not.toHaveBeenCalled()
    expect(first.stop).toHaveBeenCalledWith(expect.closeTo(0.096, 6))
    expect(synth.soundingMidi(61, 0.1)).toBe(61)
  })

  it('plays Oud with a pluck decay, fixed body resonances and a continuous fractional glide', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('oud')
    synth.noteOn(57.5, 'finger', true)
    const first = nodes.createBufferSource.mock.results[0].value
    expect(first.playbackRate.value).toBeCloseTo(2 ** (-0.5 / 12))
    expect(nodes.createBiquadFilter.mock.results.slice(-2).map(({ value }) => value.frequency.value)).toEqual([215, 540])
    const pcm: Float32Array = first.buffer!.getChannelData(0)
    const power = (start: number) => pcm.subarray(start, start + 2400).reduce((sum, value) => sum + value * value, 0)
    expect(power(200)).toBeGreaterThan(power(24000) * 10)
    expect(power(200)).toBeGreaterThan(1)
    expect(power(60000)).toBeGreaterThan(power(200) * 0.005)
    expect(Math.abs(pcm[pcm.length - 1])).toBe(0)
    time.currentTime = 0.1
    synth.updateVoicePitch('finger', 58.26)
    expect(first.detune.setTargetAtTime).toHaveBeenCalledWith(expect.closeTo(76, 5), 0.1, 0.012)
    expect(synth.soundingMidi(58, 0.21)).toBeCloseTo(58.26)
    expect(nodes.createOscillator).not.toHaveBeenCalled()
    expect(nodes.createBufferSource).toHaveBeenCalledOnce()
  })

  it('changes only the chosen voice and preserves expression when changing timbre', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('sine')
    synth.noteOn(60, 'pad-a', true, 0.2)
    synth.noteOn(67, 'pad-b', true, 0.6)
    const first = nodes.createGain.mock.results[5].value.gain
    const second = nodes.createGain.mock.results[11].value.gain
    expect(first.value).toBe(0.2)
    expect(second.value).toBe(0.6)
    time.currentTime = 0.1
    synth.updateVoiceLevel('pad-a', 0.9)
    expect(first.setTargetAtTime).toHaveBeenLastCalledWith(0.9, 0.1, 0.015)
    expect(second.setTargetAtTime).not.toHaveBeenCalled()
    synth.setTimbre('organ')
    expect(nodes.createGain.mock.results.some(({ value }) => value.gain.value === 0.9)).toBe(true)
    synth.noteOff(60, 'pad-a')
    expect(synth.soundingMidi(60, 0.3)).toBe(67)
  })

  it('keeps the sampled attack, loops the body of held notes and releases them on cue', () => {
    const { context, nodes, time } = fakeContext()
    const buffer = context.createBuffer(1, 4 * nodes.sampleRate, nodes.sampleRate)
    const pcm = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) {
      const seconds = i / nodes.sampleRate
      pcm[i] = Math.sin(2 * Math.PI * midiToHz(60) * seconds) * Math.exp(-3 * seconds)
    }
    const pick = vi.spyOn(PianoSampleBank.prototype, 'pick').mockReturnValue({ rootMidi: 60, buffer })
    try {
      const synth = new ReferenceSynth(context)
      synth.noteOn(60, 'held-piano', true)
      const voice = nodes.createBufferSource.mock.results[0].value
      expect(voice.loop).toBe(true)
      const body = voice.buffer!.getChannelData(0)
      const loopFrame = Math.round(voice.loopStart * nodes.sampleRate)
      expect(body.slice(0, loopFrame)).toEqual(pcm.slice(0, loopFrame))
      expect(body.at(-1)).toBe(pcm[loopFrame - 1])
      expect(synth.soundingMidi(60, 8)).toBe(60)
      time.currentTime = 8
      synth.noteOff(60, 'held-piano')
      expect(voice.stop).toHaveBeenCalled()
      expect(synth.soundingMidi(60, 8.3)).toBeUndefined()
      synth.playNote(60, 2.4)
      const tap = nodes.createBufferSource.mock.results[1].value
      expect(tap.buffer).toBe(buffer)
      expect(tap.loop).toBe(false)
    } finally {
      pick.mockRestore()
    }
  })

  it('keeps warmPiano volume and overtones steady while held or droned and fades cleanly on release', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('warmPiano')
    synth.noteOn(60, 'piano-key', true)
    const heldEnvelope = nodes.createGain.mock.results[2].value.gain
    const heldH2 = nodes.createGain.mock.results[7].value.gain
    expect(heldEnvelope.exponentialRampToValueAtTime).not.toHaveBeenCalled()
    expect(heldH2.setTargetAtTime).not.toHaveBeenCalled()
    time.currentTime = 3.0
    synth.noteOff(60, 'piano-key')
    const heldRelease = nodes.createGain.mock.results[3].value.gain
    expect(heldRelease.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, expect.closeTo(3.055, 6))

    const beforeDrone = nodes.createGain.mock.results.length
    synth.startDrone(64)
    const droneEnvelope = nodes.createGain.mock.results[beforeDrone].value.gain
    const droneH2 = nodes.createGain.mock.results[beforeDrone + 5].value.gain
    expect(droneEnvelope.exponentialRampToValueAtTime).not.toHaveBeenCalled()
    expect(droneH2.setTargetAtTime).not.toHaveBeenCalled()
    time.currentTime = 6.0
    synth.stopDrone()
    const droneRelease = nodes.createGain.mock.results[beforeDrone + 1].value.gain
    expect(droneRelease.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, expect.closeTo(6.055, 6))
  })

  it('sweeps pad filter cutoff, saw companion and motion bloom cleanly without affecting piano voices', () => {
    const { context, nodes, time } = fakeContext()
    const synth = new ReferenceSynth(context)
    synth.setTimbre('warmPiano')
    const filterBefore = nodes.createBiquadFilter.mock.results.length
    synth.noteOn(60, 'pad-morph', true, 0.9, 0)
    const padFilter = nodes.createBiquadFilter.mock.results[filterBefore].value
    const initialCutoff = padFilter.frequency.value
    time.currentTime = 0.1
    synth.updateVoiceMorph('pad-morph', 1)
    const brightCutoff = padFilter.frequency.setTargetAtTime.mock.lastCall![0]
    expect(brightCutoff).toBeGreaterThan(initialCutoff * 4)
    time.currentTime = 0.2
    synth.updateVoiceMotion('pad-morph', 0.9)
    const movingCutoff = padFilter.frequency.setTargetAtTime.mock.lastCall![0]
    expect(movingCutoff).toBeGreaterThan(brightCutoff)
    expect(synth.soundingMidi(60, 0.25)).toBe(60)
    synth.noteOff(60, 'pad-morph')
  })
})
