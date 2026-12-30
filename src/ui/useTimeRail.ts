import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { clampTimeSpan } from './pitchView'
import { timeDrag } from './TimeZoom'
import type { LivePlot } from './usePitchGestures'

/** One-finger drag or two-finger pinch on the bottom time axis, independently captured from playing fingers. */
export function useTimeRail(plot: RefObject<LivePlot | undefined>, seconds: number,
  onTime: (sec: SetStateAction<number>) => void, enabled: boolean) {
  const pointers = useRef(new Map<number, number>())
  const drag = useRef<{ id: number; x: number; seconds: number } | undefined>(undefined)
  const pinch = useRef<{ distance: number; seconds: number } | undefined>(undefined)
  const contains = (event: PointerEvent<HTMLCanvasElement>) => pointers.current.has(event.pointerId)
  function down(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!enabled || pointers.current.size >= 2 || !bounds || event.button !== 0) return false
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left, y = event.clientY - rect.top
    // Generous bottom-edge rail hit area (~36 px) so phone drags grab cleanly without playing bass notes.
    if (x < bounds.left || x > bounds.tip || y < bounds.bottom - 14) return false
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, event.clientX)
    if (pointers.current.size === 1) {
      drag.current = { id: event.pointerId, x: event.clientX, seconds }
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
    if (!start || start.id !== event.pointerId) return
    onTime(timeDrag(start.seconds, event.clientX - start.x))
  }
  function up(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    if (drag.current?.id === event.pointerId) drag.current = undefined
    if (pointers.current.size < 2) pinch.current = undefined
  }
  useEffect(() => {
    if (!enabled) {
      pointers.current.clear()
      drag.current = undefined
      pinch.current = undefined
    }
  }, [enabled])
  return { contains, down, move, up }
}
