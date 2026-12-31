import { livePcmHistorySec } from '../audio/livePcm'
import { micFftSize } from '../audio/audioEngine'
import type { AudioEngine } from '../audio/audioEngine'
import { midiToHz } from '../audio/pitchMath'
import type { Palette } from '../storage/db'
import { pitchMaxMidi, pitchMinMidi } from './pitchView'
import type { ResolvedMode } from './themes'

const columnMs = 20
// Tiled GPU ring buffer breaks the 8192 px single-texture ceiling cleanly:
// 300 s (5 full minutes!) = 15,001 columns across 8 lazy 2048 px tiles!
export const maxHistorySec = livePcmHistorySec
export function historyViewport(now: number, earliest: number | undefined, windowMs: number, frozenEnd?: number) {
  const oldest = Math.max(earliest ?? now, now - maxHistorySec * 1000)
  const maxBack = Math.max(0, now - oldest - windowMs)
  const offset = Math.max(0, Math.min(maxBack, now - (frozenEnd ?? now)))
  return { maxBack, offset, end: now - offset }
}

const tileCols = 2048
const columns = Math.ceil(1000 * maxHistorySec / columnMs) + 1
const tileCount = Math.ceil(columns / tileCols)
const minMidi = pitchMinMidi
const maxMidi = pitchMaxMidi
export const liveRowsPerSemitone = 6
const rowsPerSemitone = liveRowsPerSemitone
const rows = (maxMidi - minMidi) * rowsPerSemitone + 1
const floorDb = -86
const peakDb = -22
const sensitiveFloorDb = -88
const sensitivePeakDb = -26

function makePalette(stops: number[][], maxAlpha: number, alphaGamma = 1.3) {
  const rgba = new Uint8ClampedArray(256 * 4)
  for (let i = 0; i < 256; i++) {
    const level = i / 255
    const position = level * (stops.length - 1)
    const first = Math.min(stops.length - 2, Math.floor(position))
    for (let channel = 0; channel < 3; channel++) {
      rgba[i * 4 + channel] = stops[first][channel]
        + (stops[first + 1][channel] - stops[first][channel]) * (position - first)
    }
    rgba[i * 4 + 3] = 255 * maxAlpha * level ** alphaGamma
  }
  return rgba
}

const darkStops: Record<Palette, number[][]> = {
  bi: [
    [35, 18, 83], [67, 45, 193], [22, 111, 247], [38, 224, 240],
    [35, 213, 144], [255, 206, 93], [255, 109, 112], [251, 91, 198],
  ],
  berry: [
    [46, 18, 66], [108, 36, 134], [186, 44, 128], [242, 102, 152],
    [255, 168, 122], [255, 226, 147],
  ],
  sky: [
    [18, 32, 74], [34, 78, 168], [32, 146, 226], [76, 216, 244],
    [168, 240, 255], [255, 242, 192],
  ],
  peach: [
    [54, 24, 22], [128, 48, 38], [206, 96, 52], [245, 158, 82],
    [255, 216, 130], [255, 246, 208],
  ],
  mint: [
    [16, 44, 48], [22, 98, 96], [28, 164, 142], [96, 226, 188],
    [186, 248, 194], [248, 240, 168],
  ],
  rainbow: [
    [28, 24, 82], [44, 88, 204], [28, 178, 198], [62, 218, 146],
    [252, 204, 86], [252, 102, 124],
  ],
  trans: [
    [24, 40, 74], [54, 114, 186], [106, 198, 244], [218, 166, 210],
    [248, 168, 192], [255, 232, 242],
  ],
  lesbian: [
    [58, 20, 40], [134, 42, 82], [208, 82, 78], [244, 144, 88],
    [255, 204, 134], [255, 240, 204],
  ],
}

// Sculptural ink-on-paper Light Mode palettes: matched to each color theme with a clean paper floor
// (alphaGamma = 1.68) so quiet room noise never looks overexposed or washed out!
const lightStops: Record<Palette, number[][]> = {
  bi: [[182, 176, 226], [108, 108, 196], [116, 62, 168], [138, 28, 104], [62, 16, 68]],
  berry: [[224, 184, 206], [180, 104, 152], [156, 42, 106], [112, 22, 76], [56, 16, 48]],
  sky: [[176, 208, 236], [96, 148, 204], [42, 98, 176], [26, 62, 136], [18, 34, 82]],
  peach: [[234, 198, 172], [208, 134, 88], [176, 78, 46], [126, 46, 34], [66, 26, 22]],
  mint: [[172, 218, 204], [78, 166, 148], [26, 126, 108], [16, 86, 76], [14, 48, 46]],
  rainbow: [[178, 206, 232], [68, 154, 164], [64, 96, 184], [148, 62, 146], [84, 28, 86]],
  trans: [[178, 216, 238], [94, 156, 204], [166, 114, 156], [156, 68, 108], [52, 42, 82]],
  lesbian: [[236, 194, 178], [212, 126, 98], [182, 72, 78], [138, 42, 84], [68, 22, 42]],
}

const paletteCache = new Map<string, Uint8ClampedArray>()

export function spectrumPalette(mode: ResolvedMode, palette: Palette = 'bi') {
  const key = `${mode}:${palette}`
  const existing = paletteCache.get(key)
  if (existing) return existing
  const built = mode === 'dark'
    ? makePalette(darkStops[palette] ?? darkStops.bi, 0.80, 1.3)
    : makePalette(lightStops[palette] ?? lightStops.bi, 0.86, 1.68)
  paletteCache.set(key, built)
  return built
}

function finiteDb(db: number) {
  return Number.isFinite(db) ? db : -120
}

function spectrumLevel(bins: Float32Array, bin: number, sensitive = false) {
  const lower = Math.floor(bin)
  if (lower + 1 >= bins.length) return 0
  const frac = bin - lower
  const y0 = finiteDb(bins[Math.max(0, lower - 1)])
  const y1 = finiteDb(bins[lower])
  const y2 = finiteDb(bins[lower + 1])
  const y3 = finiteDb(bins[Math.min(bins.length - 1, lower + 2)])
  // Catmull-Rom cubic interpolation clamped to [min(y1,y2), max(y1,y2)] prevents ringing
  // halos next to steep noise floors while staying sharper and smoother than linear!
  const f2 = frac * frac
  const f3 = f2 * frac
  let db = 0.5 * (
    (2 * y1)
    + (-y0 + y2) * frac
    + (2 * y0 - 5 * y1 + 4 * y2 - y3) * f2
    + (-y0 + 3 * y1 - 3 * y2 + y3) * f3
  )
  db = Math.max(Math.min(y1, y2), Math.min(Math.max(y1, y2), db))
  // Keep narrow upper harmonics that span multiple FFT bins per 1/6-semitone row.
  const spanHalf = bin * 0.0048
  if (spanHalf >= 0.75) {
    const lo = Math.max(0, Math.ceil(bin - spanHalf))
    const hi = Math.min(bins.length - 1, Math.floor(bin + spanHalf))
    for (let k = lo; k <= hi; k++) {
      const v = finiteDb(bins[k])
      if (v > db) db = v
    }
  }
  const floor = sensitive ? sensitiveFloorDb : floorDb
  const peak = sensitive ? sensitivePeakDb : peakDb
  const level = Math.max(0, Math.min(1, (db - floor) / (peak - floor)))
  return Math.round(255 * level ** (sensitive ? 0.76 : 0.78))
}

interface PlotBounds {
  left: number
  tip: number
  top: number
  bottom: number
}

interface SpectrumTile {
  canvas: HTMLCanvasElement
  raster: CanvasRenderingContext2D | null
  image: ImageData | undefined
}

/** A byte per 1/6-semitone, tiled lazily across 2048-column GPU canvases for up to 5 minutes of rolling history! */
export class LiveSpectrogram {
  private readonly bins = new Float32Array(micFftSize / 2)
  private readonly rowBins = new Float64Array(rows)
  private readonly levels = new Uint8Array(columns * rows)
  private readonly tiles: Array<SpectrumTile | undefined> = new Array(tileCount)
  private sampleRate = 0
  private firstSlot = 0
  private lastSlot = -Infinity
  private styleKey?: string

  constructor(private readonly engine: Pick<AudioEngine, 'readSpectrum'>) {
    // Eagerly create tile 0 so initial paint has zero allocation jitter.
    this.ensureTile(0)
  }

  private ensureTile(index: number): SpectrumTile {
    const existing = this.tiles[index]
    if (existing) return existing
    const canvas = document.createElement('canvas')
    const remaining = columns - index * tileCols
    canvas.width = Math.min(tileCols, Math.max(1, remaining))
    canvas.height = rows
    const raster = canvas.getContext('2d')
    const image = raster?.createImageData(1, rows)
    const tile: SpectrumTile = { canvas, raster, image }
    this.tiles[index] = tile
    return tile
  }

  /** Earliest captured spectrogram timestamp (ms), or undefined before the first audio frame arrives. */
  get earliestMs() {
    return this.lastSlot >= this.firstSlot ? this.firstSlot * columnMs : undefined
  }

  get latestMs() {
    return this.earliestMs === undefined ? undefined : (this.lastSlot + 1) * columnMs
  }

  /** One read per 20 ms slot. The tracker consumes these bins before the next update. */
  update(now: number, mode: ResolvedMode, sensitive = false, paint = true, palette: Palette = 'bi') {
    const frame = Math.floor(now / columnMs) > this.lastSlot ? this.engine.readSpectrum(this.bins) : undefined
    const slot = frame ? Math.floor(frame.time / columnMs) : -Infinity
    const changedFrom = frame && slot > this.lastSlot ? this.capture(slot, frame.sampleRate, sensitive) : Infinity
    const nextStyle = `${mode}:${palette}`
    if (paint) {
      const repaintFrom = nextStyle === this.styleKey ? changedFrom : this.firstSlot
      for (let s = repaintFrom; s <= this.lastSlot; s++) this.paintColumn(s % columns, mode, palette)
    }
    this.styleKey = paint ? nextStyle : undefined
    if (frame && changedFrom !== Infinity) return { ...frame, binsDb: this.bins }
  }

  draw(context: CanvasRenderingContext2D, plot: PlotBounds, range: { min: number; max: number },
    now: number, duration: number) {
    const start = Math.max(now - duration, this.firstSlot * columnMs)
    const end = Math.min(now, (this.lastSlot + 1) * columnMs)
    const high = Math.min(range.max, maxMidi + 0.5 / rowsPerSemitone)
    const low = Math.max(range.min, minMidi - 0.5 / rowsPerSemitone)
    if (end <= start || high <= low) return
    const xScale = (plot.tip - plot.left) / duration
    const yScale = (plot.bottom - plot.top) / (range.max - range.min)
    const sourceY = (maxMidi - high) * rowsPerSemitone + 0.5
    const sourceH = (high - low) * rowsPerSemitone
    const destY = plot.top + (range.max - high) * yScale
    const destH = (high - low) * yScale

    context.save()
    context.imageSmoothingEnabled = true
    if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high'

    // Walk across ring-wrapped column segments & tile boundaries cleanly.
    let cursorSlot = start / columnMs
    const endSlot = end / columnMs
    while (cursorSlot < endSlot - 1e-6) {
      const ringPos = ((cursorSlot % columns) + columns) % columns
      const tileIdx = Math.floor(ringPos / tileCols)
      const tileStart = tileIdx * tileCols
      const tileWidth = Math.min(tileCols, columns - tileStart)
      const inTileX = ringPos - tileStart
      const maxSpan = Math.min(endSlot - cursorSlot, tileWidth - inTileX)
      const tile = this.tiles[tileIdx]
      if (tile?.raster && maxSpan > 0) {
        const segStartMs = cursorSlot * columnMs
        const segDurMs = maxSpan * columnMs
        context.drawImage(
          tile.canvas,
          inTileX, sourceY, maxSpan, sourceH,
          plot.tip + (segStartMs - now) * xScale, destY,
          segDurMs * xScale, destH,
        )
      }
      cursorSlot += Math.max(1e-4, maxSpan)
    }
    context.restore()
  }

  private capture(slot: number, sampleRate: number, sensitive: boolean) {
    if (sampleRate !== this.sampleRate) {
      this.sampleRate = sampleRate
      for (let row = 0; row < rows; row++) {
        this.rowBins[row] = midiToHz(maxMidi - row / rowsPerSemitone) * micFftSize / this.sampleRate
      }
    }

    const reset = slot - this.lastSlot >= columns
    const from = reset ? slot : this.lastSlot + 1
    const offset = (slot % columns) * rows
    for (let row = 0; row < rows; row++) this.levels[offset + row] = spectrumLevel(this.bins, this.rowBins[row], sensitive)
    // A dropped paint can leave one or two empty 20 ms slots at 30 Hz.
    // Blend nearby captured columns there, and don't smear across longer capture gaps.
    const gap = slot - this.lastSlot
    if (gap > 1 && gap <= 3) {
      const previous = (this.lastSlot % columns) * rows
      for (let missed = from; missed < slot; missed++) {
        const start = (missed % columns) * rows
        const weight = (missed - this.lastSlot) / gap
        for (let row = 0; row < rows; row++) {
          const left = this.levels[previous + row]
          this.levels[start + row] = Math.round(left + (this.levels[offset + row] - left) * weight)
        }
      }
    } else {
      for (let missed = from; missed < slot; missed++) {
        const start = (missed % columns) * rows
        this.levels.fill(0, start, start + rows)
      }
    }
    this.firstSlot = reset ? slot : Math.max(this.firstSlot, slot - columns + 1)
    this.lastSlot = slot
    return from
  }

  private paintColumn(column: number, mode: ResolvedMode, palette: Palette) {
    const tileIdx = Math.floor(column / tileCols)
    const tile = this.ensureTile(tileIdx)
    if (!tile.image || !tile.raster) return
    const ramp = spectrumPalette(mode, palette)
    const pixels = tile.image.data
    const offset = column * rows
    for (let row = 0; row < rows; row++) {
      const color = this.levels[offset + row] * 4
      const pixel = row * 4
      pixels[pixel] = ramp[color]
      pixels[pixel + 1] = ramp[color + 1]
      pixels[pixel + 2] = ramp[color + 2]
      pixels[pixel + 3] = ramp[color + 3]
    }
    tile.raster.putImageData(tile.image, column - tileIdx * tileCols, 0)
  }
}
