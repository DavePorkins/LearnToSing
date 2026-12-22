import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { centsBetween, hzToMidi, midiToHz } from '../src/audio/pitchMath'
import type { PitchCommand, PitchFrame, PitchMessage } from '../src/audio/pitchProtocol'
import { defaultTrainerConfig, trainerCueDurationSec, trainerPlaybackMode, WaitForMeTrainer } from '../src/curriculum/trainer'
import { ProgressTracker } from '../src/storage/progress'

const rate = 48000
const speakerHz = midiToHz(55)
const c4 = midiToHz(60)

class WorkletHost {
  readonly frames: PitchFrame[] = []
  readonly port = {
    onmessage: (_event: { data: PitchCommand }) => {},
    postMessage: (message: PitchMessage) => {
      if (message.type === 'frame') this.frames.push({ ...message.frame })
    },
  }
  process(_inputs: Float32Array[][]) { return true }
}

let PitchWorklet: typeof WorkletHost
beforeAll(async () => {
  vi.stubGlobal('sampleRate', rate)
  vi.stubGlobal('currentFrame', 0)
  vi.stubGlobal('AudioWorkletProcessor', WorkletHost)
  vi.stubGlobal('registerProcessor', (name: string, processor: typeof WorkletHost) => {
    if (name === 'learn-to-sing-pitch') PitchWorklet = processor
  })
  await import('../src/audio/worklets/pitchWorklet')
})
afterAll(() => vi.unstubAllGlobals())

function command(worklet: WorkletHost, data: PitchCommand) {
  worklet.port.onmessage({ data })
}

function simulate(mode: 'off' | 'speaker' | 'aec' | 'nlms', render: (time: number) => [number, number],
  reference = { targetHz: speakerHz, glideEnd: 0, stopAt: Infinity }, duration = 2) {
  vi.stubGlobal('currentFrame', 0)
  const worklet = new PitchWorklet()
  command(worklet, { type: 'reference-filter', mode })
  command(worklet, { type: 'reference-tone', id: 1, referenceHz: reference.glideEnd ? speakerHz : reference.targetHz, at: 0, ...reference })
  const mic = new Float32Array(128)
  const speaker = new Float32Array(128)
  for (let start = 0; start + mic.length <= rate * duration; start += mic.length) {
    vi.stubGlobal('currentFrame', start)
    for (let i = 0; i < mic.length; i++) [mic[i], speaker[i]] = render((start + i) / rate)
    worklet.process([[mic], [speaker]])
  }
  return worklet.frames
}

function voice(hz: number, strength: number, end = Infinity) {
  let phase = 0
  return (time: number) => {
    if (time < 0.4 || time >= end) return 0
    const naturalPitch = hz * 2 ** ((12 * Math.sin(time * 2 * Math.PI * 5) + 2 * Math.sin(time * 2 * Math.PI * 19)) / 1200)
    phase += 2 * Math.PI * naturalPitch / rate
    const onset = Math.min(1, (time - 0.4) / 0.03)
    return onset * strength * (Math.sin(phase) + 0.47 * Math.sin(2 * phase) + 0.23 * Math.sin(3 * phase))
  }
}

function trainerForG3() {
  return new WaitForMeTrainer({ ...defaultTrainerConfig, minMidi: 54, maxMidi: 56, holdMs: 350 })
}

describe('speaker mode pitch worklet', () => {
  it.each([[speakerHz, 1.7, 0], [speakerHz, 2, 0], [65.406, 2, 0], [440, 2, 1.5], [220, 1.7, 0.8]])(
    'rejects a %f Hz speaker level increase by a factor of %f at phase %f', (hz, factor, phase) => {
      const frames = simulate('speaker', time => {
        const reference = 0.1 * Math.sin(2 * Math.PI * hz * time + phase)
        return [reference * (time < 0.5 ? 1 : factor), reference]
      }, { targetHz: hz, glideEnd: 0, stopAt: Infinity })
      const target = Math.round(hzToMidi(hz))
      const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, minMidi: target, maxMidi: target, holdMs: 350 })
      trainer.setPlayback(trainerPlaybackMode('speaker', true), 0.2)
      expect(frames.some(frame => trainer.observe(frame))).toBe(false)
      expect(frames.every(frame => frame.frequency === 0)).toBe(true)
    })

  it('rejects a 15560 Hz sine before it can alias to 440 Hz', () => {
    const frames = simulate('off', time => [Math.sin(2 * Math.PI * 15560 * time), 0])
    expect(frames.every(frame => frame.frequency === 0)).toBe(true)
  })

  it.each([
    ['aec', 0, false],
    ['aec', 0.08, false],
    ['aec', 0.48, false],
    ['nlms', 0.48, false],
    ['aec', 0.42, true],
  ] as const)('blocks self-scoring in %s mode (partial strength %f, piano envelope %s)', (mode, richness, piano) => {
    const frames = simulate(mode, time => {
      const tone = (at: number) => {
        if (at < 0) return 0
        const phase = 2 * Math.PI * speakerHz * at
        const envelope = piano ? Math.min(1, at / 0.025) * (0.65 + 0.35 * Math.exp(-at / 0.35)) : 1
        const partials = piano ? Math.sin(phase * 2.003) + 0.6 * Math.sin(phase * 3.009)
          : Math.sin(phase * 2) + 0.6 * Math.sin(phase * 3)
        const overtones = piano ? 0.22 + 0.78 * Math.exp(-at / 0.22) : 1
        return 0.12 * envelope * (Math.sin(phase) + richness * overtones * partials)
      }
      return [tone(time - 0.025), tone(time)]
    })
    const tracker = new ProgressTracker()
    const trainer = trainerForG3()
    for (const frame of frames) {
      expect(trainer.observe(frame)).toBe(false)
      tracker.add(frame)
      expect(frame.frequency).toBe(0)
    }
    expect(frames.some(frame => frame.isLikelyReference)).toBe(true)
    expect(trainer.heldMs).toBe(0)
    expect(tracker.drain()).toEqual([])
  })

  it('recovers off-pitch C4 under a much louder G3 speaker reference', () => {
    const singing = voice(c4, 0.042)
    const frames = simulate('aec', time => {
      const phase = 2 * Math.PI * speakerHz * time
      return [0.18 * Math.sin(phase) + 0.065 * Math.sin(phase * 2) + singing(time), 0]
    })
    expect(frames.some(frame => frame.timestamp < 0.4 && frame.isLikelyReference)).toBe(true)
    for (const frame of frames.filter(frame => frame.timestamp > 0.62)) {
      expect(frame.isLikelyReference).toBe(false)
      expect(frame.clarity).toBeGreaterThanOrEqual(0.78)
      expect(Math.abs(centsBetween(frame.frequency, c4))).toBeLessThan(24)
    }
  })

  it('preserves a sung lower octave once the reference fundamental is attenuated', () => {
    const singing = voice(speakerHz / 2, 0.047)
    const frames = simulate('aec', time => [
      0.18 * Math.sin(2 * Math.PI * speakerHz * time) + singing(time), 0,
    ])
    for (const frame of frames.filter(frame => frame.timestamp > 0.65)) {
      expect(frame.isLikelyReference).toBe(false)
      expect(Math.abs(centsBetween(frame.frequency, speakerHz / 2))).toBeLessThan(25)
    }
  })

  it('counts sung unison for Trainer and Routine, then blocks speaker-only frames again', () => {
    const singing = voice(speakerHz, 0.16, 1.48)
    const frames = simulate('aec', time => [
      0.06 * Math.sin(2 * Math.PI * speakerHz * time) + singing(time), 0,
    ])
    const trainer = trainerForG3()
    const tracker = new ProgressTracker()
    let completed = false
    for (const frame of frames) {
      if (!completed) completed = trainer.observe(frame)
      tracker.add(frame)
    }
    expect(completed).toBe(true)
    const [day] = tracker.drain()
    expect(day.notes[55].bestStreakMs).toBeGreaterThan(350)
    expect(day.minMidi).toBe(55)
    expect(frames.filter(frame => frame.timestamp > 1.65).every(frame => frame.isLikelyReference)).toBe(true)
  })

  it('keeps a steady sung unison with no pitch modulation visible over a continuous reference', () => {
    const frames = simulate('aec', time => {
      const phase = 2 * Math.PI * speakerHz * time
      const singing = Math.max(0, Math.min(1, (time - 0.6) / 0.04))
      return [0.08 * Math.sin(phase) + singing * 0.05 * (Math.sin(phase) + 0.8 * Math.sin(2 * phase)), 0]
    })
    expect(frames.filter(frame => frame.timestamp > 0.3 && frame.timestamp < 0.6)
      .every(frame => frame.isLikelyReference)).toBe(true)
    for (const frame of frames.filter(frame => frame.timestamp > 0.8)) {
      expect(frame.isLikelyReference).toBe(false)
      expect(frame.referenceActive).toBe(true)
      expect(Math.abs(centsBetween(frame.frequency, speakerHz))).toBeLessThan(3)
    }
  })

  it('retains the fundamental as a harmonic voice approaches within 15 cents of a sine speaker', () => {
    function render() {
      let phase = 0
      return (time: number): [number, number] => {
        const speaker = 0.08 * Math.sin(2 * Math.PI * speakerHz * time)
        const onset = Math.max(0, Math.min(1, (time - 0.6) / 0.04))
        const cents = 15 + 25 * Math.max(0, 1 - (time - 0.6) / 0.25)
        phase += 2 * Math.PI * speakerHz * 2 ** (cents / 1200) / rate
        const singing = 0.115 * onset * (Math.sin(phase) + 0.72 * Math.sin(2 * phase)
          + 0.36 * Math.sin(3 * phase) + 0.2 * Math.sin(4 * phase))
        return [speaker + singing, speaker]
      }
    }
    const frames = simulate('aec', render())
    const raw = simulate('off', render())
    expect(frames.filter(frame => frame.timestamp > 0.3 && frame.timestamp < 0.6)
      .every(frame => frame.isLikelyReference && frame.frequency === 0)).toBe(true)
    const nearUnison = raw.filter(frame => frame.timestamp > 0.9 && frame.timestamp < 1.4
      && Math.abs(centsBetween(frame.frequency, speakerHz) - 15) < 5)
    expect(nearUnison.length).toBeGreaterThan(5)
    for (const frame of nearUnison) {
      const filtered = frames.find(item => item.timestamp === frame.timestamp)
      expect(filtered?.isLikelyReference).toBe(false)
      expect(filtered?.frequency).toBeCloseTo(frame.frequency, 4)
    }
  })

  it.each(['aec', 'nlms'] as const)('scores only after the %s cue and echo have ended', mode => {
    const trainer = trainerForG3()
    const playCue = vi.fn((_midi: number, duration: number) => duration)
    const scoreAfter = trainer.playTarget({
      playCue, glideTo: vi.fn(), stopDrone: vi.fn(), startDrone: vi.fn(),
    }, trainerPlaybackMode(mode, false), 0)
    expect(playCue).toHaveBeenCalledWith(55, 1.2, 'trainer')
    const reference = { targetHz: speakerHz, glideEnd: 0, stopAt: trainerCueDurationSec }
    const speaker = (time: number) => {
      if (time < 0 || time >= reference.stopAt) return 0
      const gain = Math.min(1, time / 0.03, (reference.stopAt - time) / 0.035)
      const phase = 2 * Math.PI * speakerHz * time
      return gain * (0.09 * Math.sin(phase) + 0.015 * Math.sin(phase * 2))
    }
    const bleed = (time: number) => speaker(time - 0.03)
      + (0.5 + 0.4 * Math.sin(9 * time)) * speaker(time - 0.24)
    const cueOnly = simulate(mode, time => [bleed(time), speaker(time)], reference, 2.5)
    expect(cueOnly.some(frame => frame.referenceActive && frame.frequency > 0)).toBe(true)
    for (const frame of cueOnly) expect(trainer.observe(frame)).toBe(false)
    expect(trainer.heldMs).toBe(0)
    expect(cueOnly.filter(frame => frame.timestamp > scoreAfter).every(frame => frame.frequency === 0)).toBe(true)

    trainer.resetHold()
    const unison = simulate(mode, time => {
      const phase = 2 * Math.PI * speakerHz * time
      const singing = time > 1.48 ? 0.09 * (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) : 0
      return [bleed(time) + singing, speaker(time)]
    }, reference, 2.5)
    const earlyVoice = unison.filter(frame => frame.timestamp > 1.59 && frame.timestamp < scoreAfter)
    expect(earlyVoice.length).toBeGreaterThan(0)
    for (const frame of earlyVoice) {
      expect(Math.abs(centsBetween(frame.frequency, speakerHz))).toBeLessThan(5)
      expect(frame.referenceActive).toBe(true)
    }
    const completion = unison.find(frame => trainer.observe(frame))
    expect(completion?.timestamp).toBeGreaterThanOrEqual(scoreAfter + trainer.config.holdMs / 1000)
    expect(trainer.target).toBe(56)
  })

  it('bypasses the discriminator with headphones and once the scheduled reference has stopped', () => {
    const render = (time: number): [number, number] => [0.08 * Math.sin(2 * Math.PI * speakerHz * time), 0]
    const headphones = simulate('off', render)
    const speaker = simulate('aec', render, { targetHz: speakerHz, glideEnd: 0, stopAt: 0.5 })
    expect(headphones.every(frame => !frame.isLikelyReference)).toBe(true)
    expect(speaker.some(frame => frame.timestamp < 0.5 && frame.isLikelyReference)).toBe(true)
    const compare = (frames: PitchFrame[]) => frames.filter(frame => frame.timestamp > 0.8)
      .map(frame => [frame.frequency, frame.clarity, frame.isLikelyReference])
    expect(compare(speaker)).toEqual(compare(headphones))
  })

  it('uses the scheduled glide and blocks the final target during sustained playback', () => {
    let phase = 0
    const frames = simulate('aec', time => {
      phase += 2 * Math.PI * speakerHz * (c4 / speakerHz) ** Math.min(1, time / 0.28) / rate
      return [0.1 * Math.sin(phase), 0]
    }, { targetHz: c4, glideEnd: 0.28, stopAt: Infinity })
    expect(frames.filter(frame => frame.timestamp > 0.3).every(frame => frame.isLikelyReference)).toBe(true)
    expect(frames.every(frame => frame.frequency === 0)).toBe(true)
  })

  it('hands off to M0 during a sustained fry pulse train and reacquires a regular voiced tone', () => {
    const frames = simulate('off', time => {
      const pulse = ((time % 0.026) - 0.007) / 0.00055
      return [time < 0.8 ? 0.18 * Math.exp(-(pulse ** 2)) : 0.1 * Math.sin(2 * Math.PI * 220 * time), 0]
    })
    for (const frame of frames.filter(frame => frame.timestamp > 0.28 && frame.timestamp < 0.8)) {
      expect(frame.vocalFry).toBeGreaterThanOrEqual(0.55)
      expect(frame.frequency).toBe(0)
    }
    expect(frames.at(-1)?.vocalFry).toBe(0)
    expect(frames.at(-1)?.frequency).toBeCloseTo(220, 0)
  })
})
