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

  const rendered = useRef<{ step: PinchStep; at: number } | undefined>(undefined)

  function stop() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    latest.current = undefined
    gesture.current = undefined
    rendered.current = undefined
  }

  function paint(now: number) {
    frame.current = undefined
    const update = latest.current
    if (!update) return
    const target = gesture.current?.(update.a, update.b)
    if (!target) return
    const previous = rendered.current
    let step = target
    if (previous) {
      const ease = 1 - Math.exp(-Math.max(1, now - previous.at) / 22)
      const interpolate = (from: number, to: number) => from + (to - from) * ease
      step = { ...target,
        factor: interpolate(previous.step.factor, target.factor),
        panX: interpolate(previous.step.panX, target.panX),
        centerY: interpolate(previous.step.centerY, target.centerY),
      }
      const remaining = Math.max(Math.abs(step.factor - target.factor) * 100,
        Math.abs(step.panX - target.panX), Math.abs(step.centerY - target.centerY))
      if (remaining > 0.2) frame.current = requestAnimationFrame(paint)
      else step = target
    }
    rendered.current = { step, at: now }
    update.apply(step)
  }

  useEffect(() => stop, [])

  return {
    start(a: Point, b: Point) {
      stop()
      gesture.current = startSpectrumPinch(a, b)
    },
    move(a: Point, b: Point, apply: (step: PinchStep) => void) {
      latest.current = { a, b, apply }
      if (frame.current === undefined) frame.current = requestAnimationFrame(paint)
    },
    stop,
  }
}
