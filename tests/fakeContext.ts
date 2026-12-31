import { vi } from 'vitest'

export function fakeContext(nativeHold = true) {
  const param = () => ({
    value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn<(value: number, at: number) => void>(),
    exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    cancelAndHoldAtTime: nativeHold ? vi.fn() : undefined,
  })
  const node = () => ({ connect: vi.fn(<T>(destination: T) => destination), disconnect: vi.fn() })
  const time = { currentTime: 0 }
  const context = {
    get currentTime() { return time.currentTime },
    destination: node(),
    createGain: vi.fn(() => ({ ...node(), gain: param() })),
    createBiquadFilter: vi.fn(() => ({ ...node(), type: '', frequency: param(), Q: param(), gain: param() })),
    createPeriodicWave: vi.fn<(real: Float32Array, imaginary: Float32Array, options: PeriodicWaveConstraints) => object>(() => ({})),
    createDynamicsCompressor: () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    sampleRate: 24000,
    createBuffer: vi.fn((channels: number, length: number, rate: number) => {
      const pcm = Array.from({ length: channels }, () => new Float32Array(length))
      return { length, sampleRate: rate, numberOfChannels: channels, duration: length / rate, getChannelData: (channel: number) => pcm[channel] }
    }),
    createBufferSource: vi.fn(() => ({
      ...node(), buffer: undefined as AudioBuffer | undefined, loop: false, loopStart: 0, loopEnd: 0,
      playbackRate: param(), detune: param(), start: vi.fn(), stop: vi.fn(),
    })),
    createOscillator: vi.fn(() => ({
      ...node(), frequency: param(), detune: param(), start: vi.fn(), stop: vi.fn(), setPeriodicWave: vi.fn(),
    })),
  }
  return { context: context as unknown as AudioContext, nodes: context, time }
}
