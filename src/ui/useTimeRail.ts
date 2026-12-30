import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { timeDrag } from './TimeZoom'
import type { LivePlot } from './usePitchGestures'

/** One-finger time-axis drag, independently captured from playing fingers. */
export function useTimeRail(plot: RefObject<LivePlot | undefined>, seconds: number,
  onTime: (sec: SetStateAction<number>) => void, enabled: boolean) {
  const pointer = useRef<{ id: number; x: number; seconds: number } | undefined>(undefined)
  const contains = (event: PointerEvent<HTMLCanvasElement>) => pointer.current?.id === event.pointerId
  function down(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!enabled || pointer.current || !bounds || event.button !== 0) return false
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left, y = event.clientY - rect.top
    if (x < bounds.left || x > bounds.tip || y <= bounds.bottom) return false
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = { id: event.pointerId, x: event.clientX, seconds }
    return true
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const start = pointer.current
    if (!start || !contains(event)) return
    onTime(timeDrag(start.seconds, event.clientX - start.x))
  }
  function up(event: PointerEvent<HTMLCanvasElement>) { if (contains(event)) pointer.current = undefined }
  useEffect(() => { if (!enabled) pointer.current = undefined }, [enabled])
  return { contains, down, move, up }
}
