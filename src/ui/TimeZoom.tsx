import { useRef } from 'react'
import type { PointerEvent, SetStateAction } from 'react'
import { clampTimeSpan, defaultTimeSpan } from './pitchView'

// Timeline flows right-to-left (0 s on the right): pushing right compresses/zooms out
// to the bigger picture (more seconds); pulling left stretches/zooms in (faster detail).
export function timeDrag(start: number, deltaX: number) {
  return clampTimeSpan(start * Math.exp(deltaX / 140))
}

export function TimeZoom({ seconds, setSeconds, label, valueLabel, title }: {
  seconds: number; setSeconds: (action: SetStateAction<number>) => void; label: string; valueLabel: string; title: string
}) {
  const drag = useRef<{ id: number; x: number; start: number; moved: boolean } | undefined>(undefined)
  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, x: event.clientX, start: seconds, moved: false }
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.x
    if (Math.abs(dx) >= 5) state.moved = true
    if (state.moved) setSeconds(timeDrag(state.start, dx))
  }
  function finish(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    drag.current = undefined
    if (!cancelled && !state.moved) setSeconds(defaultTimeSpan)
  }
  return <button type="button" className="studio-pill time-zoom-pill" aria-label={label + ' · ' + valueLabel}
    title={title} onPointerDown={down} onPointerMove={move}
    onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)}
    onLostPointerCapture={event => finish(event, true)}
    onClick={event => { if (event.detail === 0) setSeconds(defaultTimeSpan) }}
    onKeyDown={event => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        setSeconds(value => timeDrag(value, event.key === 'ArrowRight' ? 18 : -18))
      }
    }}><span aria-hidden="true">↔</span>{valueLabel}</button>
}
