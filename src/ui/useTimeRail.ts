import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { clampTimeSpan } from './pitchView'
import { maxHistorySec } from './spectrogram'
import { timeDrag } from './TimeZoom'
import type { LivePlot } from './usePitchGestures'

/**
 * Bottom time-axis rail:
 * - Two-finger pinch ALWAYS zooms the time span (2–12 s).
 * - One-finger drag zooms in Live Synth mode, OR pans & freezes the 30s timeline in Sample mode!
 */
export function useTimeRail(
  plot: RefObject<LivePlot | undefined>,
  seconds: number,
  onTime: (sec: SetStateAction<number>) => void,
  enabled: boolean,
  scrollMode = false,
  frozenEndMs?: number,
  onFrozenEnd?: (endMs: number | undefined) => void,
  earliestMsRef?: RefObject<number | undefined>,
  grabHeightPx = 42,
) {
  const pointers = useRef(new Map<number, number>())
  const lastActiveMs = useRef(-Infinity)
  const drag = useRef<{ id: number; x: number; seconds: number; startEndMs: number; moved: boolean } | undefined>(undefined)
  const pinch = useRef<{ distance: number; seconds: number } | undefined>(undefined)
  const contains = (event: PointerEvent<HTMLCanvasElement>) => pointers.current.has(event.pointerId)
  function down(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!enabled || pointers.current.size >= 2 || !bounds || event.button !== 0) return false
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left, y = event.clientY - rect.top
    const bottomThreshold = Math.min(bounds.bottom - 14, rect.height - grabHeightPx)
    if (x < bounds.left || x > bounds.tip || y < bottomThreshold) return false
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    lastActiveMs.current = performance.now()
    pointers.current.set(event.pointerId, event.clientX)
    if (pointers.current.size === 1) {
      const now = performance.now()
      drag.current = { id: event.pointerId, x: event.clientX, seconds, startEndMs: frozenEndMs ?? now, moved: false }
      pinch.current = undefined
    } else {
      const [a, b] = pointers.current.values()
      drag.current = undefined
      pinch.current = { distance: Math.abs(a - b), seconds }
    }
    return true
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!contains(event)) return
    lastActiveMs.current = performance.now()
    pointers.current.set(event.pointerId, event.clientX)
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = pointers.current.values()
      const current = Math.max(16, Math.abs(a - b))
      const start = Math.max(16, pinch.current.distance)
      // Pinching together (current < start) zooms out to the bigger picture (more seconds).
      onTime(clampTimeSpan(pinch.current.seconds * start / current))
      return
    }
    const start = drag.current
    const bounds = plot.current
    if (!start || !bounds || start.id !== event.pointerId) return
    const deltaX = event.clientX - start.x
    if (Math.abs(deltaX) >= 5) start.moved = true
    if (scrollMode && onFrozenEnd) {
      const width = Math.max(80, bounds.tip - bounds.left)
      const now = performance.now()
      const earliest = earliestMsRef?.current
      // Never scroll back into empty void before actual recorded history exists!
      const oldestMs = earliest !== undefined ? Math.max(earliest, now - maxHistorySec * 1000) : now
      const minEnd = Math.min(now, oldestMs + start.seconds * 1000)
      if (minEnd >= now - 80) {
        onFrozenEnd(undefined)
        return
      }
      // 1:1 Grab-to-Pan: dragging RIGHT grabs and pulls the spectrogram to the right (revealing past on the left); dragging LEFT pushes back toward Live!
      const rawEnd = start.startEndMs - (deltaX / width) * start.seconds * 1000
      if (rawEnd >= now - 80) onFrozenEnd(undefined)
      else onFrozenEnd(Math.max(minEnd, rawEnd))
      return
    }
    onTime(timeDrag(start.seconds, deltaX))
  }
  function up(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    lastActiveMs.current = performance.now()
    if (drag.current?.id === event.pointerId) drag.current = undefined
    if (pointers.current.size < 2) pinch.current = undefined
  }
  function cancel() {
    pointers.current.clear()
    drag.current = undefined
    pinch.current = undefined
  }
  useEffect(() => { if (!enabled) cancel() }, [enabled])
  return { contains, down, move, up, cancel, isInteracting: () => pointers.current.size > 0, lastActiveMs }
}
