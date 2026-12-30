import { useEffect, useRef } from 'react'
import type { MouseEvent, PointerEvent, RefObject } from 'react'
import type { ReferenceSynth } from '../audio/synth'
import type { LivePlot } from './usePitchGestures'
import type { PitchView } from './pitchView'

const clamp = (x: number) => Math.max(0, Math.min(1, x))
export function padPoint(x: number, y: number, bounds: LivePlot, range: PitchView) {
  const pitch = clamp((bounds.bottom - y) / (bounds.bottom - bounds.top))
  const level = clamp((x - bounds.left) / (bounds.tip - bounds.left))
  return { x, y, midi: range.min + pitch * (range.max - range.min), level: 0.48 + 0.52 * level }
}

export function padMixLevel(level: number, voices: number) {
  return level / Math.sqrt(Math.max(1, voices))
}

export interface PadTouch {
  x: number; y: number; midi: number; level: number; traceId: number
  synth?: ReferenceSynth
}

export function useSynthPad(enabled: boolean, plot: RefObject<LivePlot | undefined>,
  range: RefObject<PitchView>, getSynth: () => Promise<ReferenceSynth | undefined>) {
  const voices = useRef(new Map<number, PadTouch>())
  const nextTraceId = useRef(0)
  const id = (pointer: number) => 'synth-pad-' + pointer
  function rebalance() {
    for (const [pointer, voice] of voices.current) voice.synth?.updateVoiceLevel(id(pointer), padMixLevel(voice.level, voices.current.size))
  }
  function stop(pointer: number) {
    const voice = voices.current.get(pointer)
    if (!voice) return
    voices.current.delete(pointer)
    voice.synth?.noteOff(voice.midi, id(pointer))
    rebalance()
  }
  function stopAll() { for (const pointer of voices.current.keys()) stop(pointer) }
  useEffect(() => {
    const hide = () => { if (document.hidden) stopAll() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('blur', stopAll)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('blur', stopAll)
      stopAll()
    }
  }, [enabled])

  function position(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!bounds) return
    const rect = event.currentTarget.getBoundingClientRect()
    return { point: padPoint(event.clientX - rect.left, event.clientY - rect.top, bounds, range.current), bounds }
  }
  function down(event: PointerEvent<HTMLCanvasElement>) {
    if (!enabled || event.button !== 0 || voices.current.size >= 8) return
    const result = position(event)
    if (!result) return
    const { point, bounds } = result
    if (point.x < bounds.left || point.x > bounds.tip || point.y < bounds.top || point.y > bounds.bottom) return
    event.preventDefault()
    stop(event.pointerId)
    event.currentTarget.setPointerCapture(event.pointerId)
    const voice: PadTouch = { ...point, traceId: ++nextTraceId.current }
    const pointer = event.pointerId
    voices.current.set(pointer, voice)
    rebalance()
    // Invoke resume directly in the user gesture. A released or replaced
    // pointer must never start a voice after the asynchronous resume arrives.
    void getSynth().then(synth => {
      if (!synth || voices.current.get(pointer) !== voice) return
      voice.synth = synth
      synth.noteOn(voice.midi, id(pointer), true, padMixLevel(voice.level, voices.current.size))
    })
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const voice = voices.current.get(event.pointerId)
    const result = position(event)
    if (!voice || !result) return
    event.preventDefault()
    Object.assign(voice, result.point)
    voice.synth?.updateVoicePitch(id(event.pointerId), voice.midi)
    voice.synth?.updateVoiceLevel(id(event.pointerId), padMixLevel(voice.level, voices.current.size))
  }
  const up = (event: PointerEvent<HTMLCanvasElement>) => stop(event.pointerId)
  return { voices, handlers: {
    onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up,
    onContextMenu: (event: MouseEvent<HTMLCanvasElement>) => event.preventDefault(),
  } }
}
