import { useEffect, useEffectEvent, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { clampPitchView, zoomPitchView } from './pitchView'
import type { PitchView } from './pitchView'

interface Point { x: number; y: number }
export interface LivePlot { left: number; tip: number; top: number; bottom: number }

const tapSlop = 8
const gap = (a: Point, b: Point) => ({ x: Math.abs(a.x - b.x), y: Math.abs(a.y - b.y) })

export function usePitchGestures({ canvas, plot, range, timeSpanSec, onPitch, onTime, onTap }: {
  canvas: RefObject<HTMLCanvasElement | null>
  plot: RefObject<LivePlot | undefined>
  range: RefObject<PitchView>
  timeSpanSec: number
  onPitch: (range: PitchView) => void
  onTime: (seconds: SetStateAction<number>) => void
  onTap: (point: Point, pitch: number) => void
}) {
  const pointers = useRef(new Map<number, Point>())
  const tap = useRef<{ origin: Point; start: number } | undefined>(undefined)
  const pan = useRef<Point | undefined>(undefined)
  const pinch = useRef<{ distance: Point; view: PitchView; seconds: number; axis?: 'x' | 'y' } | undefined>(undefined)

  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function pitchFraction(y: number, bounds: LivePlot) {
    return Math.max(0, Math.min(1, (bounds.bottom - y) / (bounds.bottom - bounds.top)))
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !plot.current) return
    const current = point(event)
    if (!pointers.current.size && (current.y < plot.current.top || current.y > plot.current.bottom)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, current)
    if (pointers.current.size === 1) {
      tap.current = { origin: current, start: performance.now() }
      pan.current = current
    } else {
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
    tap.current = pan.current = pinch.current = undefined
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.has(event.pointerId)) return
    const pending = tap.current
    const bounds = plot.current
    const current = point(event)
    cancelPointer(event)
    if (!pending || !bounds || performance.now() - pending.start > 450
      || current.x < bounds.left || current.x > bounds.tip || current.y < bounds.top || current.y > bounds.bottom) return
    const delta = gap(pending.origin, current)
    if (Math.hypot(delta.x, delta.y) >= tapSlop) return
    const { min, max } = range.current
    onTap(current, Math.round(min + pitchFraction(current.y, bounds) * (max - min)))
  }

  const wheel = useEffectEvent((event: WheelEvent) => {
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

  return {
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancelPointer, onLostPointerCapture: cancelPointer },
    isInteracting: () => pointers.current.size > 0,
  }
}
