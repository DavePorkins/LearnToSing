import { afterEach, describe, expect, it, vi } from 'vitest'
import { micFftSize } from '../src/audio/audioEngine'
import { midiToHz } from '../src/audio/pitchMath'
import { fullPitchView, maxTimeSpan } from '../src/ui/pitchView'
import { loadAnalysisLayers, saveAnalysisLayers } from '../src/ui/VoiceAnalysisOverlay'
import { historyViewport, liveRowsPerSemitone, LiveSpectrogram, maxHistorySec, spectrumPalette } from '../src/ui/spectrogram'

const plot = { left: 10, tip: 650, top: 50, bottom: 450 }
const full = fullPitchView
const rate = 48000

function setup(fillBins: (bins: Float32Array) => void = () => {}) {
  const painted = new Map<number, Uint8ClampedArray>()
  const paintedPerTile: Array<Map<number, Uint8ClampedArray>> = []
  const tiles: Array<{ width: number; height: number }> = []
  vi.stubGlobal('document', {
    createElement: vi.fn(() => {
      const tileMap = new Map<number, Uint8ClampedArray>()
      const idx = paintedPerTile.length
      paintedPerTile.push(tileMap)
      const textureContext = {
        createImageData: vi.fn((width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) })),
        putImageData: vi.fn((image: ImageData, x: number) => {
          const copy = image.data.slice()
          tileMap.set(x, copy)
          if (idx === 0) painted.set(x, copy)
        }),
      }
      const tile = { width: 0, height: 0, getContext: vi.fn(() => textureContext) }
      tiles.push(tile)
      return tile
    }),
  })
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
    drawImage, painted, paintedPerTile, readSpectrum, tiles,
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

  it('interpolates short missed columns and leaves larger recording gaps empty', () => {
    let peak = -24
    const view = setup(bins => bins.fill(peak))
    const rowAlpha = (slot: number) => view.painted.get(slot)?.[43]
    view.draw(100)
    peak = -70
    view.draw(160)
    expect(rowAlpha(5)!).toBeGreaterThan(rowAlpha(6)!)
    expect(rowAlpha(6)!).toBeGreaterThan(rowAlpha(7)!)
    expect(rowAlpha(7)!).toBeGreaterThan(rowAlpha(8)!)
    view.draw(260)
    expect(rowAlpha(9)).toBe(0)
    expect(rowAlpha(12)).toBe(0)
  })

  it('clamps a seek to captured history and preserves the visible time window', () => {
    expect(historyViewport(10000, 2000, 3000)).toEqual({ maxBack: 5000, offset: 0, end: 10000 })
    expect(historyViewport(10000, 2000, 3000, 7500)).toEqual({ maxBack: 5000, offset: 2500, end: 7500 })
    expect(historyViewport(10000, 2000, 3000, 4000)).toEqual({ maxBack: 5000, offset: 5000, end: 5000 })
    expect(historyViewport(10000, undefined, 3000, 4000)).toEqual({ maxBack: 0, offset: 0, end: 10000 })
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
    for (const midi of harmonics) expect(alphaAt(midi)).toBeCloseTo(255 * 0.80, 0)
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
    expect(dark?.[pixel + 3]).toBeLessThan(205)
    expect(dark?.[3]).toBe(0)
    view.draw(115, full, 5400, 'light')
    const light = view.painted.get(5)
    expect(light?.[pixel + 3]).toBeGreaterThan(50)
    expect(light?.slice(pixel, pixel + 3)).not.toEqual(dark?.slice(pixel, pixel + 3))
    expect(view.readSpectrum).toHaveBeenCalledTimes(1)
    // Light palettes harmonize with the chosen color theme (e.g., Mint vs Berry differ distinctly).
    expect(Array.from(spectrumPalette('light', 'mint').slice(800, 812))).not.toEqual(
      Array.from(spectrumPalette('light', 'berry').slice(800, 812)),
    )
  })

  it('tiles lazily across 5 full minutes (300 s), crosses the ring seam cleanly, and drops expired history', () => {
    const view = setup(bins => bins.fill(-18))
    const columns = Math.ceil(1000 * maxHistorySec / 20) + 1
    const seam = columns * 20
    view.draw(seam - 30)
    view.draw(seam + 10)
    // Lazy tiling: only tile 0 and the wrapped last tile were allocated, each <= 2048 px!
    expect(view.tiles).toHaveLength(2)
    expect(view.tiles.every(t => t.width <= 2048)).toBe(true)
    expect(view.paintedPerTile[1]?.get((columns - 1) % 2048)?.[3]).toBeGreaterThan(0)
    expect(view.paintedPerTile[0]?.get(0)?.[3]).toBeGreaterThan(0)
    // Wrapping draw splits cleanly across the ring boundary into multiple drawImage calls.
    expect(view.drawImage.mock.calls.length).toBeGreaterThanOrEqual(2)
    view.draw(seam + 170)
    expect(view.paintedPerTile[0]?.get(2)?.[3]).toBe(0)

    view.draw(seam * 2 + 210)
    const reset = view.drawImage.mock.lastCall
    expect(reset?.[1]).toBe(10)
    expect(reset?.[3]).toBe(0.5)
  })

  it('fills the full maxTimeSpan window across tiles and shares spectra without painting when hidden', () => {
    const view = setup(bins => bins.fill(-18))
    const duration = maxTimeSpan * 1000
    for (let time = 0; time <= duration; time += 20) {
      expect(view.draw(time, full, duration, 'dark', true, false, false)?.time).toBe(time)
    }
    expect(view.painted.size).toBe(0)
    view.drawImage.mockClear()
    view.draw(duration + 10, full, duration)
    const calls = view.drawImage.mock.calls
    expect(calls.length).toBeGreaterThanOrEqual(1)
    const minX = Math.min(...calls.map(c => Number(c[5])))
    const totalW = calls.reduce((sum, c) => sum + Number(c[7]), 0)
    expect(minX).toBeCloseTo(plot.left)
    expect(totalW).toBeCloseTo(plot.tip - plot.left)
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
