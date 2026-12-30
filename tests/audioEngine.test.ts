import { afterEach, expect, it, vi } from 'vitest'
import { AudioEngine } from '../src/audio/audioEngine'
import type { PitchFrame, PitchMessage } from '../src/audio/pitchProtocol'
import { PitchHistory, voiceBridgeMs } from '../src/ui/useStudio'

afterEach(() => vi.unstubAllGlobals())

function frame(timestamp: number, frequency = 0): PitchFrame {
  return { timestamp, frequency, rms: 0.002, peak: 0.004, clarity: frequency ? 1 : 0,
    isLikelyReference: false, brightness: 0, vocalFry: 0, stability: 0 }
}

async function openMic() {
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() })
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } })

  class Node extends EventTarget {
    connect<T>(next: T) { return next }
    disconnect() {}
  }
  const worklets = new Map<string, Worklet>()
  class Worklet extends Node {
    port = { onmessage: (_event: { data: PitchMessage }) => {}, postMessage: vi.fn() }
    constructor(_context: unknown, name: string) {
      super()
      worklets.set(name, this)
    }
  }
  vi.stubGlobal('AudioWorkletNode', Worklet)
  const createGain = vi.fn(() => Object.assign(new Node(), { gain: {
    value: 1, setTargetAtTime: vi.fn<(target: number, now: number, smoothing: number) => void>(),
    cancelScheduledValues: vi.fn(),
  } }))
  vi.stubGlobal('AudioContext', class extends EventTarget {
    state = 'running'
    currentTime = 0
    sampleRate = 48000
    destination = new Node()
    audioWorklet = { addModule: async () => {} }
    createGain = createGain
    createMediaStreamSource() { return new Node() }
    createMediaStreamDestination() { return { stream } }
    createAnalyser() { return Object.assign(new Node(), { getFloatTimeDomainData: vi.fn() }) }
    createDynamicsCompressor() {
      return Object.assign(new Node(), { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} })
    }
  })
  const engine = new AudioEngine()
  await engine.startMicFromGesture()
  const pitch = worklets.get('learn-to-sing-pitch')!
  const recorder = worklets.get('learn-to-sing-recorder')!
  return { engine, track, recorder, level: createGain.mock.results[2].value.gain.setTargetAtTime,
    send: (timestamp: number) => pitch.port.onmessage({ data: { type: 'frame', frame: frame(timestamp) } }) }
}

it('lifts quiet Android peaks, freezes calibration, and resets gain and voice analysis across music mode', async () => {
  const { engine, send, level } = await openMic()
  const analyze = vi.fn()
  engine.onAnalysis(analyze)
  send(0.1)
  expect(level.mock.lastCall?.[0]).toBeGreaterThan(1)
  engine.setCalibrating(true)
  expect(level.mock.lastCall?.[0]).toBe(1)
  level.mockClear()
  send(0.2)
  expect(level).not.toHaveBeenCalled()
  engine.setCalibrating(false)
  send(0.3)
  expect(level.mock.lastCall?.[0]).toBeGreaterThan(1)
  engine.setMusicMode(true)
  expect(level.mock.lastCall?.[0]).toBe(1)
  analyze.mockClear()
  send(0.4)
  expect(analyze).not.toHaveBeenCalled()
  expect(level.mock.lastCall?.[0]).toBeGreaterThan(1)
  engine.setMusicMode(false)
  expect(level.mock.lastCall?.[0]).toBe(1)
  send(0.5)
  expect(analyze).toHaveBeenCalledOnce()
  engine.stopMic()
})

it('interrupts the mic session cleanly on a recorder processor error', async () => {
  const { engine, track, recorder } = await openMic()
  const state = vi.fn()
  engine.onMicState(state)
  recorder.dispatchEvent(new Event('processorerror'))
  expect(state).toHaveBeenCalledWith('interrupted')
  expect(track.stop).toHaveBeenCalledOnce()
  expect(engine.recordingInput).toBeUndefined()
})

it('bridges audible candidate gaps, takes confirmed octave drops immediately and breaks on silence or reference', () => {
  const history = new PitchHistory()
  history.push(frame(1, 440), 1)
  const start = history.latest!.time
  for (let i = 1; i < 7; i++) {
    history.push(frame(1 + i * 0.016), 1.12)
    expect(history.latest?.breakTrace).toBe(false)
  }
  history.push(frame(1.112, 220), 1.12)
  expect(history.latest!.time - start).toBeLessThan(voiceBridgeMs)
  expect(history.latest?.visualMidi).toBe(57)
  history.push({ ...frame(1.128, 220), rms: 0, peak: 0 }, 1.13)
  expect(history.latest?.breakTrace).toBe(true)
  history.push({ ...frame(1.144, 220), isLikelyReference: true }, 1.15)
  expect(history.latest?.breakTrace).toBe(true)
})

it('bridges evidence pauses while breaking the trace on echo and silence', () => {
  const history = new PitchHistory()
  history.push(frame(1, 220), 1)
  for (const voiceEvidence of ['verifying', 'uncertain'] as const) {
    history.push({ ...frame(1.05), voiceEvidence, isLikelyReference: true }, 1.05)
    expect(history.latest?.breakTrace).toBe(false)
  }
  history.push({ ...frame(1.1), voiceEvidence: 'echo' }, 1.1)
  expect(history.latest?.breakTrace).toBe(true)
  history.push({ ...frame(1.2), voiceEvidence: 'verifying', rms: 0, peak: 0 }, 1.2)
  expect(history.latest?.breakTrace).toBe(true)
})

it('does not request new mic permission or instantiate audio on an ungranted automatic entry', async () => {
  const request = vi.fn()
  const context = vi.fn()
  vi.stubGlobal('navigator',{permissions:{query: async()=>({state:'prompt'})}, mediaDevices:{getUserMedia:request}})
  vi.stubGlobal('AudioContext',context)
  vi.stubGlobal('document',{hidden:false})
  expect(await new AudioEngine().startMicIfAlreadyPermitted()).toBe('not-permitted')
  expect(request).not.toHaveBeenCalled(); expect(context).not.toHaveBeenCalled()
})

it('does not open a mic stream if a previously granted browser blocks automatic audio startup', async () => {
  const request = vi.fn()
  vi.stubGlobal('document',{hidden:false})
  vi.stubGlobal('navigator',{permissions:{query:async()=>({state:'granted'})}, mediaDevices:{getUserMedia:request}})
  vi.stubGlobal('AudioContext',class extends EventTarget {
    state='suspended'
    createGain(){return {connect:()=>{}}}
  })
  expect(await new AudioEngine().startMicIfAlreadyPermitted()).toBe('gesture-needed')
  expect(request).not.toHaveBeenCalled()
})

it('prompts for microphone on fresh / incognito entry unless explicitly denied', async () => {
  const deniedRequest = vi.fn()
  vi.stubGlobal('document', { hidden: false })
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'denied' }) }, mediaDevices: { getUserMedia: deniedRequest } })
  expect(await new AudioEngine().startMicOnEntry()).toBe('denied')
  expect(deniedRequest).not.toHaveBeenCalled()

  const promptRequest = vi.fn(async () => { throw new DOMException('Denied', 'NotAllowedError') })
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'prompt' }) }, mediaDevices: { getUserMedia: promptRequest } })
  expect(await new AudioEngine().startMicOnEntry()).toBe('denied')
  expect(promptRequest).toHaveBeenCalledOnce()
})
