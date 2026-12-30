import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { clampTimeSpan } from './pitchView'
import { maxHistorySec } from './spectrogram'
import { timeDrag } from './TimeZoom'
import type { LivePlot } from './usePitchGestures'

/**
 * Bottom time-axis rail:
 * - Two-finger pinch ALWAYS zooms the time span (2–12 s).
 * - One-finger drag zooms in Live Synth mode, OR scrolls back through 30s history in Sample mode!
 */
export function useTimeRail(
  plot: RefObject<LivePlot | undefined>,
  seconds: number,
  onTime: (sec: SetStateAction<number>) => void,
  enabled: boolean,
  scrollMode = false,
  offsetSec = 0,
  onOffset?: (offset: number) => void,
) {
  const pointers = useRef(new Map<number, number>())
  const drag = useRef<{ id: number; x: number; seconds: number; offset: number; moved: boolean } | undefined>(undefined)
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
      drag.current = { id: event.pointerId, x: event.clientX, seconds, offset: offsetSec, moved: false }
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
    const bounds = plot.current
    if (!start || !bounds || start.id !== event.pointerId) return
    const deltaX = event.clientX - start.x
    if (Math.abs(deltaX) >= 5) start.moved = true
    if (scrollMode && onOffset) {
      const width = Math.max(80, bounds.tip - bounds.left)
      // Dragging right pulls older past history into view; dragging left returns toward live 0 s.
      const maxOffset = Math.max(0, maxHistorySec - start.seconds)
      const next = Math.max(0, Math.min(maxOffset, start.offset + (deltaX / width) * start.seconds))
      onOffset(next)
      return
    }
    onTime(timeDrag(start.seconds, deltaX))
  }
  function up(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    if (drag.current?.id === event.pointerId) {
      // Quick tap on time bar while scrolled back snaps right back to Live 0 s.
      if (scrollMode && onOffset && !drag.current.moved && offsetSec > 0.1) onOffset(0)
      drag.current = undefined
    }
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
