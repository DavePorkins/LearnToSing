import { micFftSize } from '../audio/audioEngine'
import type { AudioEngine } from '../audio/audioEngine'
import { midiToHz } from '../audio/pitchMath'
import { maxTimeSpan, pitchMaxMidi, pitchMinMidi } from './pitchView'
import type { ResolvedMode } from './themes'

const columnMs = 20
// 75s rolling spectrogram stays strictly under the 8192 px mobile GPU texture limit (3751 * 2 = 7502 px).
export const maxHistorySec = 75
const columns = Math.ceil(1000 * maxHistorySec / columnMs) + 1
const minMidi = pitchMinMidi
const maxMidi = pitchMaxMidi
export const liveRowsPerSemitone = 4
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

const makePalettes = () => ({
  dark: makePalette([
    [35, 18, 83], [67, 45, 193], [22, 111, 247], [38, 224, 240],
    [35, 213, 144], [255, 206, 93], [255, 109, 112], [251, 91, 198],
  ], 0.78, 1.3),
  // Vivid studio jewel-ink ramp for Light Mode: crisp bold contrast so melodies pop cleanly without looking washed out!
  light: makePalette([
    [102, 128, 224], [46, 118, 226], [18, 158, 174],
    [136, 62, 206], [216, 42, 122],
  ], 0.88, 1.02),
})
let cachedPalettes: ReturnType<typeof makePalettes> | undefined

export function spectrumPalette(mode: ResolvedMode) {
  return (cachedPalettes ??= makePalettes())[mode]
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
  // Keep narrow upper harmonics that span multiple FFT bins per quarter-tone row.
  const spanHalf = bin * 0.0072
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

/** A byte per half-semitone, with each column indexed by a 20 ms timestamp. */
export class LiveSpectrogram {
  private readonly bins = new Float32Array(micFftSize / 2)
  private readonly rowBins = new Float64Array(rows)
  private readonly levels = new Uint8Array(columns * rows)
  private readonly texture = document.createElement('canvas')
  private readonly raster: CanvasRenderingContext2D | null
  private readonly image: ImageData | undefined
  private sampleRate = 0
  private firstSlot = 0
  private lastSlot = -Infinity
  private mode?: ResolvedMode

  constructor(private readonly engine: Pick<AudioEngine, 'readSpectrum'>) {
    // Duplicate the texture so a wrapped window can be drawn in one smooth pass.
    this.texture.width = columns * 2
    this.texture.height = rows
    this.raster = this.texture.getContext('2d')
    this.image = this.raster?.createImageData(1, rows)
  }

  /** Earliest captured spectrogram timestamp (ms), or undefined before the first audio frame arrives. */
  get earliestMs() {
    return this.lastSlot >= this.firstSlot ? this.firstSlot * columnMs : undefined
  }

  /** One read per 20 ms slot. The tracker consumes these bins before the next update. */
  update(now: number, mode: ResolvedMode, sensitive = false, paint = true) {
    const frame = Math.floor(now / columnMs) > this.lastSlot ? this.engine.readSpectrum(this.bins) : undefined
    const slot = frame ? Math.floor(frame.time / columnMs) : -Infinity
    const changedFrom = frame && slot > this.lastSlot ? this.capture(slot, frame.sampleRate, sensitive) : Infinity
    if (paint) {
      const repaintFrom = mode === this.mode ? changedFrom : this.firstSlot
      for (let slot = repaintFrom; slot <= this.lastSlot; slot++) this.paintColumn(slot % columns, mode)
    }
    this.mode = paint ? mode : undefined
    if (frame && changedFrom !== Infinity) return { ...frame, binsDb: this.bins }
  }

  draw(context: CanvasRenderingContext2D, plot: PlotBounds, range: { min: number; max: number },
    now: number, duration: number) {
    if (!this.raster) return
    const start = Math.max(now - duration, this.firstSlot * columnMs)
    const end = Math.min(now, (this.lastSlot + 1) * columnMs)
    const high = Math.min(range.max, maxMidi + 0.5 / rowsPerSemitone)
    const low = Math.max(range.min, minMidi - 0.5 / rowsPerSemitone)
    if (end <= start || high <= low) return
    const xScale = (plot.tip - plot.left) / duration
    const yScale = (plot.bottom - plot.top) / (range.max - range.min)
    const sourceX = this.firstSlot % columns + (start / columnMs - this.firstSlot)
    const sourceY = (maxMidi - high) * rowsPerSemitone + 0.5
    context.save()
    context.imageSmoothingEnabled = true
    context.drawImage(this.texture,
      sourceX, sourceY, (end - start) / columnMs, (high - low) * rowsPerSemitone,
      plot.tip + (start - now) * xScale, plot.top + (range.max - high) * yScale,
      (end - start) * xScale, (high - low) * yScale)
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
    // Fill an ordinary missed paint (e.g. at 30 Hz), and leave longer capture gaps transparent.
    for (let missed = from; missed < slot; missed++) {
      const start = (missed % columns) * rows
      if (slot - this.lastSlot <= 3) this.levels.copyWithin(start, offset, offset + rows)
      else this.levels.fill(0, start, start + rows)
    }
    this.firstSlot = reset ? slot : Math.max(this.firstSlot, slot - columns + 1)
    this.lastSlot = slot
    return from
  }

  private paintColumn(column: number, mode: ResolvedMode) {
    if (!this.image || !this.raster) return
    const palette = spectrumPalette(mode)
    const pixels = this.image.data
    const offset = column * rows
    for (let row = 0; row < rows; row++) {
      const color = this.levels[offset + row] * 4
      const pixel = row * 4
      pixels[pixel] = palette[color]
      pixels[pixel + 1] = palette[color + 1]
      pixels[pixel + 2] = palette[color + 2]
      pixels[pixel + 3] = palette[color + 3]
    }
    this.raster.putImageData(this.image, column, 0)
    this.raster.putImageData(this.image, column + columns, 0)
  }
}
