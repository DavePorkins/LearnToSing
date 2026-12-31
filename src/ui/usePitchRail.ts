import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { clampPitchView, zoomPitchView } from './pitchView'
import type { PitchView } from './pitchView'
import type { LivePlot } from './usePitchGestures'

type Point = { x: number; y: number }
const fraction = (y: number, plot: LivePlot) => Math.max(0, Math.min(1, (plot.bottom - y) / (plot.bottom - plot.top)))
export function railPan(view: PitchView, dy: number, height: number) {
  const width = view.max - view.min
  return clampPitchView(view.min + dy / height * width, width)
}
export function railPinch(view: PitchView, start: number, current: number, anchor: number) {
  return zoomPitchView(view, Math.max(12, start) / Math.max(12, current), anchor)
}

export function usePitchRail(canvas: RefObject<HTMLCanvasElement | null>, plot: RefObject<LivePlot | undefined>,
  range: RefObject<PitchView>, onPitch: (range: PitchView) => void, onTime: (sec: SetStateAction<number>) => void,
  enabled: boolean, onOctave: (value: number) => void, grabWidthPx = 44, allowTap = true, bottomClearance?: RefObject<number>) {
  const tap = useRef<Point | undefined>(undefined)
  const pointers = useRef(new Map<number, Point>())
  const lastActiveMs = useRef(-Infinity)
  const pinch = useRef<{ view: PitchView; distance: number; anchor: number } | undefined>(undefined)
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const contains = (e: PointerEvent<HTMLCanvasElement>) => pointers.current.has(e.pointerId)
  function down(e: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!enabled || !bounds || e.button !== 0 || pointers.current.size >= 2) return false
    const p = point(e)
    const rightEdge = e.currentTarget.clientWidth
    const threshold = Math.min(bounds.tip - 6, rightEdge - grabWidthPx)
    const railBottom = Math.min(bounds.bottom, e.currentTarget.clientHeight - (bottomClearance?.current ?? 0))
    if (p.x < threshold || p.y < bounds.top || p.y > railBottom) return false
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    lastActiveMs.current = performance.now()
    tap.current = pointers.current.size ? undefined : p
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      const [a,b] = pointers.current.values()
      pinch.current = { view: range.current, distance: Math.abs(a.y - b.y), anchor: fraction((a.y + b.y) / 2, bounds) }
    }
    return true
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const prev = pointers.current.get(e.pointerId), bounds = plot.current
    if (!prev || !bounds) return
    const p = point(e)
    e.preventDefault()
    lastActiveMs.current = performance.now()
    pointers.current.set(e.pointerId, p)
    if (tap.current && Math.hypot(p.x - tap.current.x, p.y - tap.current.y) < 7) return
    tap.current = undefined
    if (pointers.current.size === 2 && pinch.current) {
      const [a,b] = pointers.current.values()
      onPitch(railPinch(pinch.current.view, pinch.current.distance, Math.abs(a.y - b.y), pinch.current.anchor))
    } else if (pointers.current.size === 1) {
      const dy = p.y - prev.y
      if (dy) onPitch(railPan(range.current, dy, bounds.bottom - bounds.top))
    }
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    if (!contains(e)) return
    const bounds = plot.current
    lastActiveMs.current = performance.now()
    // Tap ANY note on the right pitch rail (never after a drag/pinch, and never in Zen Mode with piano hidden!) to shift octave.
    if (allowTap && tap.current && bounds && e.type === 'pointerup') {
      const span = range.current.max - range.current.min
      const midi = range.current.min + fraction(tap.current.y, bounds) * span
      const octave = Math.max(0, Math.min(6, Math.floor(midi / 12) - 1))
      onOctave(octave)
    }
    tap.current = undefined
    pointers.current.delete(e.pointerId)
    pinch.current = undefined
  }
  function cancel() {
    pointers.current.clear()
    tap.current = undefined
    pinch.current = undefined
  }
  useEffect(() => { if (!enabled) cancel() }, [enabled])
  useEffect(() => {
    const el = canvas.current
    const wheel = (e: WheelEvent) => {
      const bounds = plot.current
      if (!enabled || !el || !bounds) return
      const pixels = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bounds.bottom - bounds.top : 1)
      if (!pixels) return
      e.preventDefault()
      lastActiveMs.current = performance.now()
      const factor = Math.exp(Math.max(-300, Math.min(300, pixels)) * .003)
      if (e.shiftKey) onTime(v => v * factor)
      else if (e.ctrlKey || e.metaKey) onPitch(zoomPitchView(range.current, factor, fraction(e.clientY - el.getBoundingClientRect().top, bounds)))
      else onPitch(railPan(range.current, -pixels, bounds.bottom - bounds.top))
    }
    el?.addEventListener('wheel', wheel, { passive: false })
    return () => el?.removeEventListener('wheel', wheel)
  }, [canvas, plot, range, enabled, onPitch, onTime])
  return { contains, down, move, up, cancel, isInteracting: () => pointers.current.size > 0, lastActiveMs }
}
