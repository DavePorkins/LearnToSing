import { afterEach, describe, expect, it, vi } from 'vitest'
import { micFftSize } from '../src/audio/audioEngine'
import { midiToHz } from '../src/audio/pitchMath'
import { fullPitchView, maxTimeSpan } from '../src/ui/pitchView'
import { loadAnalysisLayers, saveAnalysisLayers } from '../src/ui/VoiceAnalysisOverlay'
import { liveRowsPerSemitone, LiveSpectrogram } from '../src/ui/spectrogram'

const plot = { left: 10, tip: 650, top: 50, bottom: 450 }
const full = fullPitchView
const rate = 48000

function setup(fillBins: (bins: Float32Array) => void = () => {}) {
  const painted = new Map<number, Uint8ClampedArray>()
  const textureContext = {
    createImageData: vi.fn((width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) })),
    putImageData: vi.fn((image: ImageData, x: number) => painted.set(x, image.data.slice())),
  }
  const texture = { width: 0, height: 0, getContext: vi.fn(() => textureContext) }
  vi.stubGlobal('document', { createElement: vi.fn(() => texture) })
  const drawImage = vi.fn((_texture: unknown, ..._rectangles: number[]) => {})
  const context = { save: vi.fn(), restore: vi.fn(), drawImage } as unknown as CanvasRenderingContext2D
  let time: number | undefined = 0
  const readSpectrum = vi.fn((bins: Float32Array) => {
    if (time === undefined) return
    bins.fill(-Infinity)
    fillBins(bins)
    return { sampleRate: rate, time }
  })
  const spectrogram = new LiveSpectrogram({ readSpectrum })
  return {
    drawImage, painted, readSpectrum, texture,
    draw(now: number, range = full, duration = 5400, mode: 'dark' | 'light' = 'dark', micOn = true, sensitive = false, paint = true) {
      time = micOn ? now : undefined
      const sample = spectrogram.update(now, mode, sensitive, paint)
      if (paint) spectrogram.draw(context, plot, range, now, duration)
      return sample
    },
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('live spectrogram', () => {
  it('shares each new 20 ms capture with the melody tracker exactly once', () => {
    const view = setup(bins => { bins[20] = -36 })
    const first = view.draw(100)
    expect(first?.binsDb[20]).toBe(-36)
    expect(view.draw(117)).toBeUndefined()
    expect(view.draw(133)?.binsDb).toBe(first?.binsDb)
    expect(view.readSpectrum).toHaveBeenCalledTimes(2)
  })

  it('maps the fundamental and harmonic bins to the same MIDI and time coordinates as the note grid', () => {
    const harmonics = [48, 60, 67, 72, 76]
    const view = setup(bins => {
      for (const midi of harmonics) {
        const bin = Math.floor(midiToHz(midi) * micFftSize / rate)
        bins[bin] = -18
        bins[bin + 1] = -18
      }
    })
    view.draw(1010)
    const pixels = view.painted.get(50)
    const alphaAt = (midi: number) => pixels?.[(132 - midi) * liveRowsPerSemitone * 4 + 3]
    for (const midi of harmonics) expect(alphaAt(midi)).toBeCloseTo(255 * 0.78, 0)
    expect(alphaAt(70)).toBe(0)

    for (const [range, duration] of [[full, 5400], [{ min: 42.3, max: 68.7 }, 3400]] as const) {
      view.draw(1060, range, duration, 'dark', false)
      const call = view.drawImage.mock.lastCall
      expect(call).toBeDefined()
      if (!call) throw new Error('Expected rendered history')
      const [, sx, sy, sw, sh, dx, dy, dw, dh] = call
      expect(dx + (50.5 - sx) * dw / sw).toBeCloseTo(plot.tip - (1060 - 1010) * (plot.tip - plot.left) / duration)
      for (const midi of harmonics.filter(note => note >= range.min && note <= range.max)) {
        const sourceY = (132 - midi) * liveRowsPerSemitone + 0.5
        expect(dy + (sourceY - sy) * dh / sh).toBeCloseTo(
          plot.bottom - (midi - range.min) * (plot.bottom - plot.top) / (range.max - range.min),
        )
      }
    }
  })

  it('interpolates dB between bins, clears the noise floor, and recolors history without a capture', () => {
    const bin = midiToHz(60) * micFftSize / rate
    const lower = Math.floor(bin)
    const view = setup(bins => {
      bins.fill(-86)
      bins[lower] = -76
      bins[lower + 1] = -30
    })
    const pixel = (132 - 60) * liveRowsPerSemitone * 4
    view.draw(110)
    const dark = view.painted.get(5)
    expect(dark?.[pixel + 3]).toBeGreaterThan(80)
    expect(dark?.[pixel + 3]).toBeLessThan(200)
    expect(dark?.[3]).toBe(0)
    view.draw(115, full, 5400, 'light')
    const light = view.painted.get(5)
    expect(light?.[pixel + 3]).toBeGreaterThan(dark![pixel + 3])
    expect(light?.slice(pixel, pixel + 3)).not.toEqual(dark?.slice(pixel, pixel + 3))
    expect(view.readSpectrum).toHaveBeenCalledTimes(1)
  })

  it('scrolls across the ring seam, leaves inactive gaps transparent, and drops expired history', () => {
    const view = setup(bins => bins.fill(-18))
    const columns = view.texture.width / 2
    const seam = columns * 20
    view.draw(seam - 30)
    view.draw(seam + 10)
    expect(view.painted.get(columns - 1)?.[3]).toBeGreaterThan(0)
    expect(view.painted.get(columns)).toEqual(view.painted.get(0))
    const wrapped = view.drawImage.mock.lastCall
    expect(wrapped?.[1]).toBe(columns - 2)
    expect(wrapped?.[3]).toBe(2.5)
    view.draw(seam + 170)
    expect(view.painted.get(2)?.[3]).toBe(0)
    view.draw(seam * 2 + 200, full, maxTimeSpan * 1000, 'dark', false)
    expect(view.drawImage).toHaveBeenCalledTimes(3)

    view.draw(seam * 2 + 210)
    const reset = view.drawImage.mock.lastCall
    expect(reset?.[1]).toBe(10)
    expect(reset?.[3]).toBe(0.5)
  })

  it('fills the full 12-second window and shares spectra without painting when hidden', () => {
    const view = setup(bins => bins.fill(-18))
    const duration = maxTimeSpan * 1000
    for (let time = 0; time <= duration; time += 20) {
      expect(view.draw(time, full, duration, 'dark', true, false, false)?.time).toBe(time)
    }
    expect(view.painted.size).toBe(0)
    view.draw(duration + 10, full, duration)
    const drawn = view.drawImage.mock.lastCall
    expect(drawn?.[5]).toBeCloseTo(plot.left)
    expect(drawn?.[7]).toBeCloseTo(plot.tip - plot.left)
  })

  it('boosts quiet room-speaker frequencies when sensitive music mode is enabled', () => {
    const bin = Math.floor(midiToHz(60) * micFftSize / rate)
    const view = setup(bins => {
      bins.fill(-100)
      bins[bin] = -86.5
      bins[bin + 1] = -86.5
    })
    const pixel = (132 - 60) * liveRowsPerSemitone * 4
    view.draw(100, full, 5400, 'dark', true, false)
    expect(view.painted.get(5)?.[pixel + 3]).toBe(0)
    view.draw(120, full, 5400, 'dark', true, true)
    expect(view.painted.get(6)?.[pixel + 3]).toBeGreaterThan(2)
  })

  it('defaults the live spectrogram and pitch trace to on and persists their toggles', () => {
    let saved = '{"spectrum":true}'
    const localStorage = {
      getItem: vi.fn(() => saved),
      setItem: vi.fn((_key: string, value: string) => { saved = value }),
    }
    vi.stubGlobal('window', { localStorage })
    const layers = loadAnalysisLayers()
    expect(layers).toMatchObject({ spectrum: true, spectrogram: true, pitchTrace: true, noteGrid: true })
    saveAnalysisLayers({ ...layers, spectrogram: false, pitchTrace: false, noteGrid: false })
    expect(localStorage.setItem).toHaveBeenCalledWith('learn2sing.analysisLayers.v2', expect.any(String))
    expect(loadAnalysisLayers()).toMatchObject({ spectrum: true, spectrogram: false, pitchTrace: false, noteGrid: false })
  })
})
