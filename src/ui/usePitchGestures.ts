import { useEffect, useEffectEvent, useRef } from 'react'
import type { MouseEvent, PointerEvent, RefObject, SetStateAction } from 'react'
import { clampPitchView, zoomPitchView } from './pitchView'
import type { PitchView } from './pitchView'

interface Point { x: number; y: number }
export interface LivePlot { left: number; tip: number; top: number; bottom: number }

const tapSlop = 8
const holdDelayMs = 200
const gap = (a: Point, b: Point) => ({ x: Math.abs(a.x - b.x), y: Math.abs(a.y - b.y) })

export function usePitchGestures({
  canvas, plot, range, timeSpanSec, onPitch, onTime, onTap, onHoldStart, onHoldMove, onHoldEnd, enabled = true,
}: {
  enabled?: boolean
  canvas: RefObject<HTMLCanvasElement | null>
  plot: RefObject<LivePlot | undefined>
  range: RefObject<PitchView>
  timeSpanSec: number
  onPitch: (range: PitchView) => void
  onTime: (seconds: SetStateAction<number>) => void
  onTap: (point: Point, pitch: number) => void
  onHoldStart?: (point: Point, exactMidi: number) => void
  onHoldMove?: (point: Point, exactMidi: number) => void
  onHoldEnd?: () => void
}) {
  const pointers = useRef(new Map<number, Point>())
  const tap = useRef<{ origin: Point; start: number } | undefined>(undefined)
  const pan = useRef<Point | undefined>(undefined)
  const pinch = useRef<{ distance: Point; view: PitchView; seconds: number; axis?: 'x' | 'y' } | undefined>(undefined)
  const holdTimer = useRef<number | undefined>(undefined)
  const holding = useRef(false)
  const holdStartEvent = useEffectEvent((p: Point, midi: number) => onHoldStart?.(p, midi))
  const holdEndEvent = useEffectEvent(() => onHoldEnd?.())

  function clearHoldTimer() {
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = undefined
    }
  }

  function endHold() {
    clearHoldTimer()
    if (!holding.current) return
    holding.current = false
    holdEndEvent()
  }

  useEffect(() => () => endHold(), [])

  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function pitchFraction(y: number, bounds: LivePlot) {
    return Math.max(0, Math.min(1, (bounds.bottom - y) / (bounds.bottom - bounds.top)))
  }

  function exactMidiAt(y: number, bounds: LivePlot) {
    const { min, max } = range.current
    return min + pitchFraction(y, bounds) * (max - min)
  }

  function insidePlot(p: Point, bounds: LivePlot) {
    return p.x >= bounds.left && p.x <= bounds.tip && p.y >= bounds.top && p.y <= bounds.bottom
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !plot.current) return
    const bounds = plot.current
    const current = point(event)
    if (!pointers.current.size && (current.y < bounds.top || current.y > bounds.bottom)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, current)
    if (pointers.current.size === 1) {
      tap.current = { origin: current, start: performance.now() }
      pan.current = current
      clearHoldTimer()
      if (onHoldStart && insidePlot(current, bounds)) {
        const pointerId = event.pointerId
        holdTimer.current = window.setTimeout(() => {
          holdTimer.current = undefined
          const latest = pointers.current.get(pointerId)
          const activeBounds = plot.current
          if (!latest || !activeBounds || pointers.current.size !== 1 || !tap.current) return
          tap.current = undefined
          pan.current = undefined
          holding.current = true
          holdStartEvent(latest, exactMidiAt(latest.y, activeBounds))
        }, holdDelayMs)
      }
    } else {
      endHold()
      tap.current = pan.current = undefined
      if (pointers.current.size === 2) {
        const [a, b] = pointers.current.values()
        pinch.current = { distance: gap(a, b), view: range.current, seconds: timeSpanSec }
      } else {
        pinch.current = undefined
      }
    }
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!bounds || !pointers.current.has(event.pointerId)) return
    const current = point(event)
    pointers.current.set(event.pointerId, current)
    if (holding.current && pointers.current.size === 1) {
      onHoldMove?.(current, exactMidiAt(current.y, bounds))
      return
    }
    const plotHeight = bounds.bottom - bounds.top
    if (pinch.current && pointers.current.size === 2) {
      const start = pinch.current
      const [a, b] = pointers.current.values()
      const distance = gap(a, b)
      const change = gap(distance, start.distance)
      if (!start.axis) {
        if (Math.max(change.x, change.y) < tapSlop) return
        start.axis = change.x > change.y ? 'x' : 'y'
      }
      const base = Math.max(12, start.distance[start.axis])
      const factor = base / Math.max(12, distance[start.axis])
      if (start.axis === 'x') onTime(start.seconds * factor)
      else onPitch(zoomPitchView(start.view, factor, pitchFraction((a.y + b.y) / 2, bounds)))
    } else if (pointers.current.size === 1 && pan.current) {
      if (tap.current) {
        const delta = gap(tap.current.origin, current)
        if (Math.hypot(delta.x, delta.y) < tapSlop) return
        clearHoldTimer()
        tap.current = undefined
      }
      const span = range.current.max - range.current.min
      const dy = current.y - pan.current.y
      if (dy) onPitch(clampPitchView(range.current.min + dy / plotHeight * span, span))
      pan.current = current
    }
  }

  function cancelPointer(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    endHold()
    tap.current = pan.current = pinch.current = undefined
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.has(event.pointerId)) return
    const wasHolding = holding.current
    const pending = tap.current
    const bounds = plot.current
    const current = point(event)
    cancelPointer(event)
    if (wasHolding || !pending || !bounds || performance.now() - pending.start > 450
      || !insidePlot(current, bounds)) return
    const delta = gap(pending.origin, current)
    if (Math.hypot(delta.x, delta.y) >= tapSlop) return
    onTap(current, Math.round(exactMidiAt(current.y, bounds)))
  }

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!enabled) return
    const element = canvas.current
    const bounds = plot.current
    if (!element || !bounds) return
    const dy = event.deltaY || event.deltaX
    if (!dy) return
    event.preventDefault()
    const plotHeight = bounds.bottom - bounds.top
    const pixels = dy * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? plotHeight : 1)
    const factor = Math.exp(Math.max(-300, Math.min(300, pixels)) * 0.003)
    if (event.shiftKey) onTime(seconds => seconds * factor)
    else if (event.ctrlKey || event.metaKey) {
      onPitch(zoomPitchView(range.current, factor, pitchFraction(event.clientY - element.getBoundingClientRect().top, bounds)))
    } else {
      const span = range.current.max - range.current.min
      onPitch(clampPitchView(range.current.min - pixels / plotHeight * span, span))
    }
  })

  useEffect(() => {
    const element = canvas.current
    const handleWheel = (event: WheelEvent) => wheel(event)
    element?.addEventListener('wheel', handleWheel, { passive: false })
    return () => element?.removeEventListener('wheel', handleWheel)
  }, [canvas])

  const onContextMenu = (event: MouseEvent<HTMLCanvasElement>) => event.preventDefault()

  return {
    handlers: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancelPointer,
      onLostPointerCapture: cancelPointer, onContextMenu,
    },
    isInteracting: () => pointers.current.size > 0,
  }
}
