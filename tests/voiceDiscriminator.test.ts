import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { centsBetween, hzToMidi, midiToHz } from '../src/audio/pitchMath'
import { fakeContext } from './fakeContext'
import { ReferenceSynth } from '../src/audio/synth'
import type { AcousticProbe, PitchCommand, PitchFrame, PitchMessage } from '../src/audio/pitchProtocol'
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
    expect(playCue).toHaveBeenCalledWith(55, trainerCueDurationSec, 'trainer')
    const reference = { targetHz: speakerHz, glideEnd: 0, stopAt: trainerCueDurationSec }
    const speaker = (time: number) => {
      if (time < 0 || time >= reference.stopAt) return 0
      const gain = Math.min(1, time / 0.03, (reference.stopAt - time) / 0.035)
      const phase = 2 * Math.PI * speakerHz * time
      return gain * (0.09 * Math.sin(phase) + 0.015 * Math.sin(phase * 2))
    }
    const bleed = (time: number) => speaker(time - 0.03)
      + (0.5 + 0.4 * Math.sin(9 * time)) * speaker(time - 0.24)
    const simEnd = trainerCueDurationSec + 1.3
    const cueOnly = simulate(mode, time => [bleed(time), speaker(time)], reference, simEnd)
    expect(cueOnly.some(frame => frame.referenceActive && frame.frequency > 0)).toBe(true)
    for (const frame of cueOnly) expect(trainer.observe(frame)).toBe(false)
    expect(trainer.heldMs).toBe(0)
    expect(cueOnly.filter(frame => frame.timestamp > scoreAfter).every(frame => frame.frequency === 0)).toBe(true)

    trainer.resetHold()
    const unison = simulate(mode, time => {
      const phase = 2 * Math.PI * speakerHz * time
      const singing = time > trainerCueDurationSec + 0.28 ? 0.09 * (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) : 0
      return [bleed(time) + singing, speaker(time)]
    }, reference, simEnd)
    const earlyVoice = unison.filter(frame => frame.timestamp > trainerCueDurationSec + 0.39 && frame.timestamp < scoreAfter)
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

interface Scene {
  sampleRate?: number
  delay?: number
  gain?: number
  jumpAt?: number
  vibrato?: number
  ignoreProbe?: boolean
  distortion?: 'tanh' | 'reflection' | 'h2' | 'sine' | 'warm'
  amplitude?: number
  phase?: number
  onset?: number
  stop?: number
  cents?: number
  holdMs?: number
  phaseFirst?: boolean
  midi?: number
}

// Close the loop: actual synth commands drive a delayed virtual speaker.
// Feed every posted frame back to the trainer, including transition frames.
function practice(scene: Scene) {
  const rate = scene.sampleRate ?? 48000
  vi.stubGlobal('sampleRate', rate)
  vi.stubGlobal('currentFrame', 0)
  const { context, time } = fakeContext()
  const worklet = new PitchWorklet()
  command(worklet, { type: 'reference-filter', mode: 'speaker' })
  const probes: AcousticProbe[] = []
  const synth = new ReferenceSynth(context, undefined,
    (referenceHz, tone) => command(worklet, { type: 'reference-tone', referenceHz, ...tone }),
    probe => {
      probes.push(probe)
      command(worklet, { type: 'reference-probe', ...probe })
    })
  const midi = scene.midi ?? 55
  const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, minMidi: midi, maxMidi: midi,
    holdMs: scene.holdMs ?? 500 })
  trainer.playTarget(synth, 'hold', 0, undefined, true)
  const mic = new Float32Array(128), speaker = new Float32Array(128)
  const omega = 2 * Math.PI * midiToHz(midi)
  const delay = scene.delay ?? 0.028
  const reference = (at: number) => {
    if (at < 0) return 0
    const p = omega * at
    let odd = 1
    for (const probe of probes) {
      if (scene.ignoreProbe) continue
      const weight = Math.max(0, Math.min(1, (at - probe.start) / 0.03, (probe.end - at) / 0.03))
      odd -= weight * (probe.kind === 'phase' ? 2 : 1)
    }
    const envelope = 0.2 * Math.min(1, at / 0.04)
    if (scene.distortion === 'sine') return envelope * odd * Math.sin(p)
    const stretch = scene.distortion === 'warm' ? 0.0015 : 0
    return envelope * (odd * (0.78 * Math.sin(p) + 0.11 * Math.sin(3 * p * (1 + 2 * stretch)))
      + 0.3 * Math.sin(2 * p * (1 + stretch)) + 0.04 * Math.sin(4 * p * (1 + 3 * stretch)))
  }
  let completion = 0, peakHold = 0
  for (let start = 0; start < rate * 3.6 && !completion; start += mic.length) {
    vi.stubGlobal('currentFrame', start)
    time.currentTime = start / rate

    for (let i = 0; i < mic.length; i++) {
      const t = (start + i) / rate
      speaker[i] = reference(t)
      let echo = reference(t - delay) * (t > (scene.jumpAt ?? 0.405) ? scene.gain ?? 1 : 1)
      if (scene.distortion === 'tanh') echo = 0.25 * Math.tanh(12 * echo)
      if (scene.distortion === 'h2') echo += 0.06 * t * Math.sin(2 * omega * t)
      if (scene.distortion === 'reflection') echo += 0.5 * reference(t - 0.14 - 0.03 / 343 * Math.sin(7 * t))
      const p = (t - delay) * omega * 2 ** ((scene.cents ?? 0) / 1200) + (scene.phase ?? 0)
        + (scene.vibrato ?? 0) * Math.cos(2 * Math.PI * 6 * t) * omega * Math.LN2 / (1200 * 2 * Math.PI * 6)
      const voice = 0.2 * (scene.amplitude ?? 0) * (0.78 * Math.sin(p) + 0.30 * Math.sin(2 * p)
        + 0.11 * Math.sin(3 * p) + 0.04 * Math.sin(4 * p))
      mic[i] = echo + (t >= (scene.onset ?? 0.08) && t < (scene.stop ?? Infinity) ? voice : 0)
    }
    const index = worklet.frames.length
    worklet.process([[mic], [speaker]])
    const frame = worklet.frames[index]
    if (scene.phaseFirst && !probes.length && frame?.voiceEvidence === 'candidate') synth.scheduleProbe('phase')
    if (frame && trainer.observe(frame)) completion = frame.timestamp
    peakHold = Math.max(peakHold, trainer.heldMs)
  }
  vi.stubGlobal('sampleRate', 48000)
  return { frames: worklet.frames, probes, completion, peakHold }
}

describe('active acoustic verification', () => {
  it.each<Scene>([{}, { gain: 1.7 }, { gain: 2 }, { delay: 0.08 }, { delay: 0.16 },
    { sampleRate: 44100, midi: 60, delay: 0.16, distortion: 'reflection' },
    { midi: 36, distortion: 'tanh', gain: 2, jumpAt: 1.4 },
    { midi: 84, distortion: 'tanh', gain: 1.7, jumpAt: 1.4 },
    { jumpAt: 1.4, gain: 2, delay: 0.16 }, { jumpAt: 1.4, gain: 1.7, distortion: 'tanh' },
    { ignoreProbe: true }, { distortion: 'reflection', midi: 69 }, { distortion: 'h2', midi: 36 },
    { distortion: 'tanh', gain: 2 }, { distortion: 'h2' }, { distortion: 'reflection' },
    { distortion: 'warm' }, { distortion: 'sine' }, { phaseFirst: true, distortion: 'tanh' },
  ])('never credits speaker-only playback %j', scene => {
    const run = practice(scene)
    expect(run.probes.length).toBeGreaterThan(0)
    if (scene.phaseFirst) expect(run.probes.map(p => p.kind)).toEqual(['phase'])
    expect(run.completion).toBe(0)
    expect(run.peakHold).toBe(0)
    expect(run.frames.filter(frame => frame.voiceEvidence === 'verified')).toHaveLength(0)
  })

  it.each<Scene>([{ amplitude: 1, phase: Math.PI }, { amplitude: 0.25 }, { amplitude: 0.25, phase: 1.57 },
    { amplitude: 0.25, phase: Math.PI, delay: 0.16 }, { amplitude: 0.5, onset: 1.2 },
    { amplitude: 0.25, sampleRate: 44100, midi: 60, phase: Math.PI },
    { amplitude: 0.25, sampleRate: 96000, midi: 84, phase: 2.4 },
    { amplitude: 0.25, onset: 0.4 }, { amplitude: 0.25, onset: 1.4, vibrato: 12 },
    { amplitude: 0.25, onset: 0.08, vibrato: 12 }, { amplitude: 0.25, holdMs: 2000 },
    { amplitude: 0.25, phaseFirst: true }, { amplitude: 0.25, midi: 36 }, { amplitude: 0.25, midi: 69 },
  ])('completes sung unison %j', scene => {
    const run = practice(scene)
    expect(run.completion).toBeGreaterThan(0)
    expect(run.frames.at(-1)?.probeVerified).toBe(true)
    expect(Math.abs(centsBetween(run.frames.at(-1)!.frequency, midiToHz(scene.midi ?? 55)))).toBeLessThan(3 + (scene.vibrato ?? 0))
  })

  it('preserves the actual sung lower octave for octave-aware scoring', () => {
    const run = practice({ amplitude: 0.25, cents: -1200 })
    expect(run.completion).toBeGreaterThan(0)
    expect(Math.abs(centsBetween(run.frames.at(-1)!.frequency, speakerHz / 2))).toBeLessThan(5)
  })

  it('does not finish on the echo when singing ends 200 ms before completion', () => {
    const continuous = practice({ amplitude: 0.25 })
    expect(continuous.completion).toBeGreaterThan(0)
    const stopped = practice({ amplitude: 0.25, stop: continuous.completion - 0.2 })
    expect(stopped.peakHold).toBeGreaterThan(300)
    expect(stopped.completion).toBe(0)
  })

  it.each([-700, -500, -200, -100, 100, 200, 500, 700])('tracks %i cents through loud playback', cents => {
    const run = practice({ amplitude: 0.25, cents })
    const tracked = run.frames.filter(f => f.timestamp > 0.6 && f.frequency > 0
      && Math.abs(centsBetween(f.frequency, speakerHz) - cents) < 14)
    expect(tracked.length).toBeGreaterThan(160)
    expect(run.completion).toBe(0)
  })
})
