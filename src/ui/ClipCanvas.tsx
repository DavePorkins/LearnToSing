import { BrushWidth } from './CanvasControls'
import { SliceToolIcon, BrushToolIcon, BoxToolIcon } from './TimbreIcon'
import { useLiveSampler } from './useLiveSampler'
import type { LiveSamplePlot, SampleTool } from './useLiveSampler'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSpectrumPinch } from './spectrumPinch'
import type { PointerEvent, ReactNode } from 'react'
import { clipHighMidi, clipHopSec, clipLowMidi, clipRowsPerSemitone, isClipNoteSounding } from '../audio/clipAnalysis'
import type { ClipNote } from '../audio/clipAnalysis'
import { midiToHz } from '../audio/pitchMath'
import type { PlaybackSettings } from '../audio/clipPlayer'
import type { ClipDisplayAnalysis } from './clipWorker'
import { axisLabels } from './pitchView'
import { spectrumPalette } from './spectrogram'
import { themes } from './themes'
import type { ResolvedMode } from './themes'
import type { Studio } from './useStudio'

const left = 44
const tileWidth = 2048
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))

// Tile long imports so no texture exceeds a mobile browser's canvas width.
function paintSpectrum({ columns, rows, spectrogram }: ClipDisplayAnalysis, mode: ResolvedMode, palette: Studio['settings']['palette']) {
  const ramp = new Uint32Array(spectrumPalette(mode, palette).buffer)
  const tiles: HTMLCanvasElement[] = []
  for (let start = 0; start < columns; start += tileWidth) {
    const tile = document.createElement('canvas')
    tile.width = Math.min(tileWidth, columns - start)
    tile.height = rows
    const context = tile.getContext('2d')
    if (!context) break
    const image = context.createImageData(tile.width, rows)
    const pixels = new Uint32Array(image.data.buffer)
    for (let x = 0; x < tile.width; x++) {
      for (let y = 0; y < rows; y++) pixels[y * tile.width + x] = ramp[spectrogram[(start + x) * rows + y]]
    }
    context.putImageData(image, 0, 0)
    tiles.push(tile)
  }
  return tiles
}

interface Props {
  buffer: AudioBuffer
  pause: () => void
  blocked: boolean
  studio: Studio
  result: ClipDisplayAnalysis
  notes: ClipNote[]
  settings: PlaybackSettings
  pianoOnly: boolean
  position: number
  span: number
  zoom: (seconds: number) => void
  scrub: (time: number, velocity: number) => void
  endScrub: (time: number) => void
  seek: (time: number) => void
  audition: (startSec: number, endSec: number, midi: number, held: boolean) => void
  stopAudition: () => void
  renderTools: (tools: ReactNode) => ReactNode
  children?: ReactNode
}

interface Point {
  x: number
  y: number
}

interface PitchRange {
  low: number
  high: number
}

interface Gesture {
  origin: Point
  position: number
  lastTime: number
  lastPosition: number
  range: PitchRange
  axis: boolean
  holdTimer?: number
  auditioning?: boolean
  direction?: 'time' | 'pitch'
  pinch?: { span: number }
}

function pitchRange(low: number, span: number): PitchRange {
  const width = clamp(span, 12, clipHighMidi - clipLowMidi)
  const bottom = clamp(low, clipLowMidi, clipHighMidi - width)
  return { low: bottom, high: bottom + width }
}

function zoomPitch(range: PitchRange, factor: number, fraction: number, to = fraction) {
  const span = range.high - range.low
  const next = clamp(span * factor, 12, clipHighMidi - clipLowMidi)
  return pitchRange(range.high - fraction * span - (1 - to) * next, next)
}

export function clipRange(notes: ClipNote[]) {
  if (!notes.length) return { low: 36, high: 84 }
  let min = clipHighMidi, max = clipLowMidi
  for (const note of notes) {
    min = Math.min(min, note.midi)
    max = Math.max(max, note.midi)
  }
  const center = Math.floor((min + max) / 2)
  const low = Math.min(min - 3, center - 9)
  const high = Math.max(max + 3, center + 9)
  const defaultCeiling = 96
  const ceiling = max <= defaultCeiling ? defaultCeiling : clipHighMidi
  return { low: clamp(low, clipLowMidi, ceiling - 18), high: clamp(high, clipLowMidi + 18, ceiling) }
}

export function ClipCanvas({ buffer, pause, blocked, studio, result, notes, position, span, settings, pianoOnly, zoom, scrub, endScrub,
  seek, audition, stopAudition, renderTools, children }: Props) {
  const { copy, resolvedMode } = studio
  const colors = themes[studio.settings.palette][resolvedMode]
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 1, height: 1 })
  const pinch = useSpectrumPinch()
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture>(undefined)
  const [manualRange, setManualRange] = useState<PitchRange>()
  const [ping, setPing] = useState<{ x: number; y: number; midi: number; noteId?: number; brush?: boolean }>()
  const pingTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    window.clearTimeout(pingTimer.current)
    window.clearTimeout(gesture.current?.holdTimer)
  }, [])
  useEffect(() => {
    const cancel = () => {
      if (document.hidden && gesture.current) cancelHold(gesture.current)
    }
    document.addEventListener('visibilitychange', cancel)
    return () => document.removeEventListener('visibilitychange', cancel)
  }, [stopAudition])
  const autoRange = useMemo(() => clipRange(result.notes), [result.notes])
  const range = manualRange ?? autoRange
  const tiles = useMemo(() => paintSpectrum(result, resolvedMode, studio.settings.palette), [result, resolvedMode, studio.settings.palette])
  const { width, height } = size
  const duration = result.durationSec
  const scale = Math.max(1, width - left) / span
  const head = left + (width - left) / 2
  const start = position - span / 2
  const plotHeight = Math.max(1, height - 36)
  const step = plotHeight / (range.high - range.low)
  const yAt = (midi: number) => 12 + (range.high - midi) * step
  const xAt = (time: number) => head + (time - position) * scale
  const pitchFraction = (y: number) => clamp((y - 12) / plotHeight, 0, 1)

  const [tool, setTool] = useState<SampleTool>()
  const bounds = useRef<LiveSamplePlot | undefined>(undefined)
  const pitches = useRef({ min: range.low, max: range.high })
  const active = !blocked && !pianoOnly ? tool : undefined
  const sampler = useLiveSampler(active, bounds, pitches, studio, false, undefined, buffer)
  const overlay = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    pitches.current = { min: range.low, max: range.high }
    bounds.current = { left, tip: width, top: 12, bottom: height - 24,
      viewEndMs: (position + span / 2) * 1000, durationMs: span * 1000, live: false }
  })
  useEffect(() => {
    if (!active) { sampler.stopAll(); if (tool) setTool(undefined); return }
    const el = overlay.current!
    const ctx = el.getContext('2d')
    if (!ctx) return
    let frame = 0
    const paint = () => {
      ctx.clearRect(0, 0, width, height)
      const state = sampler.drawState(performance.now())
      ctx.fillStyle = colors.accent
      ctx.globalAlpha = .28
      for (const box of [...state.loops, ...state.selections]) {
        const x = xAt(box.startMs / 1000)
        const y = box.band ? yAt(box.band.highMidi) : 12
        ctx.fillRect(x, y, xAt(box.endMs / 1000) - x, (box.band ? yAt(box.band.lowMidi) : height - 24) - y)
      }
      ctx.globalAlpha = .9
      const heads = [...state.scrubTimesMs, ...state.replayTimesMs, ...state.loops.map(loop => loop.playheadMs)]
      for (const ms of heads) ctx.fillRect(xAt(ms / 1000), 12, 2, plotHeight)
      // Follow note onsets along each moving playhead, including those after pointer-down.
      if (state.brushSpot) heads.push(state.brushSpot.timeMs)
      for (const ms of heads) {
        const band = state.brushSpot?.band ?? state.loops.find(loop => loop.playheadMs === ms)?.band
        for (const note of notes) {
          if (note.startSec * 1000 > ms) break
          if (note.endSec * 1000 <= ms || (band && (note.midi < band.lowMidi || note.midi > band.highMidi))) continue
          ctx.beginPath()
          ctx.arc(xAt(ms / 1000), yAt(note.midi), 4, 0, 2 * Math.PI)
          ctx.fill()
        }
      }
      if (state.brushSpot) {
        const spot = state.brushSpot
        ctx.fillRect(xAt(spot.timeMs / 1000) - 3, yAt(spot.band.highMidi), 6, yAt(spot.band.lowMidi) - yAt(spot.band.highMidi))
      }
      frame = requestAnimationFrame(paint)
    }
    paint()
    return () => cancelAnimationFrame(frame)
  }, [active, width, height, position, span, range, colors, notes])

  function setPitch(next: PitchRange) {
    setManualRange(next.low === autoRange.low && next.high === autoRange.high ? undefined : next)
  }

  useLayoutEffect(() => {
    const element = canvas.current!
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const wheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    const raw = event.deltaY || event.deltaX
    const delta = clamp(raw * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1), -150, 150)
    if (event.altKey || event.ctrlKey) {
      const fraction = pitchFraction(event.clientY - canvas.current!.getBoundingClientRect().top)
      setPitch(zoomPitch(range, Math.exp(delta * 0.004), fraction))
    } else if (event.shiftKey) {
      setPitch(pitchRange(range.low - delta / step, range.high - range.low))
    } else zoom(span * Math.exp(delta * 0.003))
  })

  useEffect(() => {
    const element = canvas.current!
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  useLayoutEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')
    if (!ctx || width <= left || height < 44) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (element.width !== Math.round(width * dpr)) element.width = Math.round(width * dpr)
    if (element.height !== Math.round(height * dpr)) element.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = colors.canvas
    ctx.fillRect(0, 0, width, height)
    ctx.font = '600 11px system-ui'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    const firstMidi = Math.ceil(range.low)
    const lastMidi = Math.floor(range.high)
    for (let midi = firstMidi; midi <= lastMidi; midi++) {
      ctx.fillStyle = midi % 12 ? colors.grid : colors.border
      ctx.fillRect(left, Math.round(yAt(midi)), width - left, midi % 12 ? 0.65 : 1.5)
    }
    const labels = axisLabels(firstMidi, lastMidi, step, { kind: 'off', rootMidi: 60 }, undefined, false)
    for (const label of labels) {
      ctx.fillStyle = label.isC ? colors.text : colors.muted
      ctx.fillText(copy.note(label.midi), left - 5, yAt(label.midi))
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(left, 0, width - left, height - 14)
    ctx.clip()
    ctx.imageSmoothingEnabled = true
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high'
    tiles.forEach((tile, i) => {
      const x = xAt(i * tileWidth * clipHopSec)
      const w = tile.width * clipHopSec * scale
      if (x + w > left && x < width) {
        ctx.drawImage(tile, x, yAt(clipHighMidi + 0.5 / clipRowsPerSemitone), w, tile.height * step / clipRowsPerSemitone)
      }
    })
    const { a, b } = settings
    if (a !== undefined && b !== undefined && b > a) {
      ctx.fillStyle = colors.canvas + 'a0'
      ctx.fillRect(left, 0, xAt(a) - left, height)
      ctx.fillRect(xAt(b), 0, width - xAt(b), height)
    }
    ctx.textAlign = 'center'
    let current: ClipNote | undefined
    for (const note of notes) {
      if (note.endSec < start || note.startSec > start + span
        || note.midi < range.low - 0.5 || note.midi > range.high + 0.5) continue
      const x = Math.max(left, xAt(note.startSec))
      const w = Math.max(2, Math.min(width, xAt(note.endSec)) - x - 1)
      const y = yAt(note.midi)
      const lead = note.track === 'lead'
      const sounding = isClipNoteSounding(note, position, settings.reverse) || ping?.noteId === note.id
      if (sounding && lead && (!current || note.startSec > current.startSec)) current = note
      const h = lead || sounding ? clamp(step, 2, 17) : clamp(step * 0.6, 2, 8)
      if (sounding) {
        ctx.shadowColor = colors.glow
        ctx.shadowBlur = 10
      }
      ctx.fillStyle = sounding ? colors.glow : lead ? colors.accent : colors.reference + '72'
      ctx.beginPath()
      ctx.roundRect(x, y - h / 2, w, h, 4)
      ctx.fill()
      ctx.shadowBlur = 0
      if (lead && w >= 22 && h >= 11) {
        ctx.fillStyle = sounding && resolvedMode === 'light' ? colors.text : colors.accentText
        ctx.fillText(copy.note(note.midi), x + w / 2, y, w - 3)
      }
    }
    for (const mark of [a, b]) {
      if (mark === undefined) continue
      ctx.fillStyle = colors.reference
      ctx.fillRect(xAt(mark), 0, 2, height)
    }
    ctx.fillStyle = colors.text
    ctx.fillRect(head - 1, 0, 2, height)
    if (current) {
      const y = yAt(current.midi)
      const top = y > 45 ? y - 40 : y + 14
      ctx.fillStyle = colors.text
      ctx.beginPath()
      ctx.roundRect(head - 24, top, 48, 23, 8)
      ctx.fill()
      ctx.fillStyle = colors.canvas
      ctx.font = '700 14px system-ui'
      ctx.fillText(copy.note(current.midi), head, top + 11.5)
    }
    if (ping) {
      const py = yAt(ping.midi)
      const label = `${copy.note(ping.midi)} · ${Math.round(midiToHz(ping.midi))} Hz`
      ctx.font = '700 12px system-ui'
      const pw = ctx.measureText(label).width + 16
      const px = clamp(ping.x - pw / 2, left + 4, width - pw - 4)
      const pillY = py > 62 ? py - 48 : py + 24
      const ringR = ping.brush ? Math.max(12, step * 1.8) : 7
      if (ping.brush) {
        ctx.fillStyle = colors.accent + '28'
        ctx.beginPath()
        ctx.arc(ping.x, py, ringR, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.strokeStyle = colors.accent
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(ping.x, py, ringR, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = colors.accent
      ctx.beginPath()
      ctx.roundRect(px, pillY, pw, 22, 11)
      ctx.fill()
      ctx.fillStyle = colors.accentText
      ctx.fillText(label, px + pw / 2, pillY + 11.5)
    }
    ctx.restore()
    ctx.fillStyle = colors.muted
    ctx.textAlign = 'left'
    if (start > 0) ctx.fillText(copy.clipTime(start), left, height - 8)
    ctx.textAlign = 'right'
    if (start + span < duration) ctx.fillText(copy.clipTime(start + span), width - 4, height - 8)
    ctx.textAlign = 'center'
    ctx.fillStyle = colors.text
    ctx.fillText(copy.clipTime(position) + ' / ' + copy.clipTime(duration), head, height - 8)
  })

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (sampler.contains(event)) return sampler.handlers.onPointerMove(event)
    const drag = gesture.current
    if (!drag || !pointers.current.has(event.pointerId)) return
    const point = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, point)
    if (drag.pinch) {
      if (pointers.current.size !== 2) return
      const [a, b] = pointers.current.values()
      const { span } = drag.pinch
      const top = event.currentTarget.getBoundingClientRect().top
      pinch.move(a, b, step => {
        if (step.axis === 'time') zoom(span * step.factor)
        else setPitch(zoomPitch(drag.range, step.factor,
          pitchFraction(step.anchorY - top), pitchFraction(step.centerY - top)))
      })
      return
    }

    const dx = point.x - drag.origin.x
    const dy = point.y - drag.origin.y
    if (!drag.direction && Math.hypot(dx, dy) > (drag.auditioning ? 14 : 8)) {
      cancelHold(drag)
      setPing(undefined)
      drag.direction = drag.axis || Math.abs(dy) > Math.abs(dx) ? 'pitch' : 'time'
    }
    if (drag.direction === 'pitch') {
      const span = drag.range.high - drag.range.low
      setPitch(pitchRange(drag.range.low + dy * span / plotHeight, span))
    } else if (drag.direction === 'time') {
      const time = clamp(drag.position - dx / scale, 0, duration)
      const velocity = (time - drag.lastPosition) * 1000 / Math.max(1, event.timeStamp - drag.lastTime)
      drag.lastTime = event.timeStamp
      drag.lastPosition = time
      scrub(time, velocity)
    }
  }

  function findNearestNote(timeSec: number, rawMidi: number, maxTimePad: number, maxSemiPad: number) {
    let best: ClipNote | undefined
    let bestScore = Infinity
    for (const note of notes) {
      if (note.endSec < timeSec - maxTimePad) continue
      if (note.startSec > timeSec + maxTimePad) break
      const timeDist = timeSec < note.startSec ? note.startSec - timeSec : timeSec > note.endSec ? timeSec - note.endSec : 0
      const pitchDist = Math.abs(note.midi - rawMidi)
      if (pitchDist > maxSemiPad) continue
      const score = pitchDist + timeDist * 8
      if (score < bestScore) {
        bestScore = score
        best = note
      }
    }
    return best
  }

  function cancelHold(drag: Gesture) {
    window.clearTimeout(drag.holdTimer)
    if (drag.auditioning) stopAudition()
  }

  function auditionSpot(tapX: number, tapY: number, tapTime: number, rawMidi: number, held: boolean) {
    const radius = Math.min(2.2, Math.max(0.35, 28 / Math.max(1, step)))
    const seconds = Math.min(0.16, Math.max(0.035, 28 / Math.max(1, scale)))
    const note = findNearestNote(tapTime, rawMidi, seconds, radius)
    const midi = note?.midi ?? (pianoOnly ? Math.round(rawMidi) : rawMidi)
    const length = Math.min(duration, held ? 0.72 : 1.15)
    const from = clamp(tapTime - length * 0.35, 0, duration - length)
    audition(from, from + length, midi, held)
    setPing({ x: tapX, y: tapY, midi, noteId: note?.id, brush: !pianoOnly })
    window.clearTimeout(pingTimer.current)
    if (!held) pingTimer.current = window.setTimeout(() => setPing(undefined), 1150)
  }

  function auditionAt(point: Point, rect: DOMRect, atPosition: number, held: boolean) {
    const x = point.x - rect.left
    const y = point.y - rect.top
    const time = clamp(atPosition + (x - head) / scale, 0, duration)
    auditionSpot(x, y, time, clamp(range.high - (y - 12) / step, clipLowMidi, clipHighMidi), held)
  }

  function release(event: PointerEvent<HTMLCanvasElement>) {
    if (sampler.contains(event)) return event.type === 'pointerup'
      ? sampler.handlers.onPointerUp(event) : sampler.handlers.onPointerCancel(event)
    if (!pointers.current.delete(event.pointerId)) return
    pinch.stop()
    if (pointers.current.size) return
    const drag = gesture.current
    gesture.current = undefined
    if (!drag) return
    cancelHold(drag)
    if (drag.auditioning) setPing(undefined)
    if (drag.pinch || drag.direction === 'pitch') return
    const released = event.type === 'pointerup'
    if (drag.direction === 'time') {
      endScrub(released ? clamp(drag.position + (drag.origin.x - event.clientX) / scale, 0, duration) : drag.lastPosition)
      return
    }
    if (!released || drag.axis || drag.auditioning) return
    if (Math.hypot(drag.origin.x - event.clientX, drag.origin.y - event.clientY) > 8) return
    auditionAt(drag.origin, event.currentTarget.getBoundingClientRect(), drag.position, false)
  }

  const t = copy.t
  return <>
    {renderTools(!pianoOnly && <div className="segmented-control clip-sampler">
      {(['slice', 'brush', 'box'] as const).map((item, i) =>
        <button type="button" key={item} aria-pressed={active === item}
          aria-label={[t.sampleSlice, t.sampleBrush, t.sampleBox][i]}
          title={[t.sampleSliceHint, t.sampleBrushHint, t.sampleBoxHint][i]}
          onClick={() => { pause(); sampler.stopAll(); setTool(item === active ? undefined : item) }}>
          {[<SliceToolIcon size={19} />, <BrushToolIcon size={19} />, <BoxToolIcon size={19} />][i]}
        </button>)}
      {!!sampler.activeCount && <button type="button" aria-label={t.clearLoop} onClick={sampler.stopAll}>× {sampler.activeCount}</button>}
    </div>)}
    {active === 'brush' && <BrushWidth studio={studio} brush={sampler.brush} />}
    <div className="pitch-canvas clip-canvas">
    <canvas ref={canvas} role="slider" tabIndex={0} aria-label={copy.t.clipPosition} aria-describedby="clip-audition-hint" title={copy.t.clipPitchGestures}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position} aria-valuetext={copy.clipTime(position)}
      onKeyDown={event => {
        if (event.altKey) {
          const span = range.high - range.low
          switch (event.key) {
            case 'ArrowUp': setPitch(pitchRange(range.low + 12, span)); break
            case 'ArrowDown': setPitch(pitchRange(range.low - 12, span)); break
            case '+': case '=': setPitch(zoomPitch(range, 0.75, 0.5)); break
            case '-': setPitch(zoomPitch(range, 1 / 0.75, 0.5)); break
            default: return
          }
          event.preventDefault()
          return
        }
        let next = position
        switch (event.key) {
          case 'ArrowLeft': case 'ArrowDown': next -= clipHopSec; break
          case 'ArrowRight': case 'ArrowUp': next += clipHopSec; break
          case 'Home': next = 0; break
          case 'End': next = duration; break
          case 'PageUp': next += span / 2; break
          case 'PageDown': next -= span / 2; break
          default: return
        }
        event.preventDefault()
        seek(clamp(next, 0, duration))
      }}
      onPointerDown={event => {
        if (event.button !== 0 || pointers.current.size >= 2) return
        if (active && !pointers.current.size && sampler.handlers.onPointerDown(event)) return
        if (active) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const point = { x: event.clientX, y: event.clientY }
        pointers.current.set(event.pointerId, point)
        const rect = event.currentTarget.getBoundingClientRect()
        if (pointers.current.size === 1) {
          const drag: Gesture = { origin: point, position, range, axis: point.x - rect.left < left,
            lastTime: event.timeStamp, lastPosition: position }
          gesture.current = drag
          if (!drag.axis) drag.holdTimer = window.setTimeout(() => {
            if (gesture.current !== drag || drag.direction || drag.pinch) return
            drag.auditioning = true
            auditionAt(point, rect, drag.position, true)
          }, 210)
        } else {
          const drag = gesture.current!
          cancelHold(drag)
          setPing(undefined)
          if (!drag.pinch && drag.direction === 'time') endScrub(drag.lastPosition)
          const [a, b] = pointers.current.values()
          drag.range = range
          drag.direction = undefined
          drag.pinch = { span }
          pinch.start(a, b)
        }
      }}
      onContextMenu={event => event.preventDefault()} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} />
    {active && <canvas aria-hidden="true" className="clip-overlay" ref={overlay} width={width} height={height} />}
    {children}
  </div></>
}
