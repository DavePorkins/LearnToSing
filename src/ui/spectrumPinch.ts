import { useEffect, useRef } from 'react'

type Point = { x: number; y: number }
type Axis = 'time' | 'pitch'

const lockDistance = 8
const minimumGap = 32
const measure = (a: Point, b: Point) => ({
  x: Math.abs(a.x - b.x), y: Math.abs(a.y - b.y), centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2,
})

export interface PinchStep {
  axis: Axis
  factor: number
  panX: number
  anchorY: number
  centerY: number
}

export function startSpectrumPinch(a: Point, b: Point) {
  const origin = measure(a, b)
  let axis: Axis | undefined
  let baseGap = minimumGap
  return (a: Point, b: Point): PinchStep | undefined => {
    const current = measure(a, b)
    const panX = current.centerX - origin.centerX
    if (!axis) {
      const horizontal = Math.max(Math.abs(current.x - origin.x), Math.abs(panX))
      const vertical = Math.abs(current.y - origin.y)
      if (Math.max(horizontal, vertical) < lockDistance) return
      axis = horizontal >= vertical ? 'time' : 'pitch'
      // The dead zone absorbs resting-finger jitter. Start the zoom at 1× when it locks.
      baseGap = Math.max(minimumGap, axis === 'time' ? current.x : current.y)
    }
    const distance = axis === 'time' ? current.x : current.y
    return { axis, factor: baseGap / Math.max(minimumGap, distance),
      panX, anchorY: origin.centerY, centerY: current.centerY }
  }
}

/** Apply the latest pair of points once per paint, even if both fingers sent move events. */
export function useSpectrumPinch() {
  const gesture = useRef<ReturnType<typeof startSpectrumPinch> | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  const latest = useRef<{ a: Point; b: Point; apply: (step: PinchStep) => void } | undefined>(undefined)

  function stop() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    latest.current = undefined
    gesture.current = undefined
  }

  useEffect(() => stop, [])

  return {
    start(a: Point, b: Point) {
      stop()
      gesture.current = startSpectrumPinch(a, b)
    },
    move(a: Point, b: Point, apply: (step: PinchStep) => void) {
      latest.current = { a, b, apply }
      if (frame.current !== undefined) return
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined
        const update = latest.current
        if (!update) return
        const step = gesture.current?.(update.a, update.b)
        if (step) update.apply(step)
      })
    },
    stop,
  }
}
