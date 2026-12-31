import { padTriad } from '../audio/padChords'
import type { DiatonicChord } from '../audio/chords'
import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent, RefObject } from 'react'
import type { ReferenceSynth, Timbre } from '../audio/synth'
import type { LivePlot } from './usePitchGestures'
import type { PitchView } from './pitchView'

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const pitchDeadbandPx = 2.2
const motionDecayMs = 220
const pinHitRadiusPx = 28
const maxPadVoices = 16

/**
 * True flat-center magnetic semitone well:
 * - Inside the inner lock zone (±8 ct in wide view, narrowing to ±2.5 ct when zoomed close),
 *   locks DEAD ON to exact `nearest` (0 ct · 0.0 Hz)!
 * - Smoothly eases out to full continuous micro-Hz control beyond the lock zone.
 */
export function magneticSnapMidi(rawMidi: number, viewSpan: number) {
  const nearest = Math.round(rawMidi)
  const delta = rawMidi - nearest
  const abs = Math.abs(delta)
  const outer = Math.max(0.05, Math.min(0.18, viewSpan * 0.0055))
  const lock = outer * 0.52
  if (abs <= lock) return nearest
  if (abs >= outer) return rawMidi
  const u = (abs - lock) / (outer - lock)
  // Smooth ease from 0 at `lock` to `delta` at `outer` with zero jump discontinuity.
  return nearest + delta * (u * u * (3 - 2 * u))
}

export function padPoint(x: number, y: number, bounds: LivePlot, range: PitchView, timbre?: Timbre) {
  const pitch = clamp((bounds.bottom - y) / (bounds.bottom - bounds.top))
  const level = clamp((x - bounds.left) / (bounds.tip - bounds.left))
  const span = range.max - range.min
  const rawMidi = range.min + pitch * span
  return { x, y, midi: timbre === 'warmPiano' ? Math.round(rawMidi) : timbre === 'oud' ? rawMidi : magneticSnapMidi(rawMidi, span), level: 0.9, morph: level }
}

export function padMixLevel(level: number, voices: number) {
  return level / Math.sqrt(Math.max(1, voices))
}

export interface PadTouch {
  x: number; y: number; midi: number; level: number; morph: number; motion: number; traceId: number
  notes?: number[]
  pinned?: boolean
  dragging?: boolean
  anchorY: number; lastX: number; lastY: number; lastTime: number; decayTimer?: number
  synth?: ReferenceSynth
}

export function useSynthPad(enabled: boolean, plot: RefObject<LivePlot | undefined>,
  range: RefObject<PitchView>, getSynth: () => Promise<ReferenceSynth | undefined>, hold = false,
  snapMidi?: (x: number, rawMidi: number) => number, timbre?: Timbre, chords?: readonly DiatonicChord[]) {
  const voices = useRef(new Map<number, PadTouch>())
  const [pinnedCount, setPinnedCount] = useState(0)
  const nextTraceId = useRef(0)
  const nextPinId = useRef(-1)
  const dragPin = useRef(new Map<number, { pinId: number; originX: number; originY: number; moved: boolean; created?: boolean }>())
  const id = (key: number) => 'synth-pad-' + key
  function syncPinnedCount() {
    let count = 0
    for (const voice of voices.current.values()) if (voice.pinned) count++
    setPinnedCount(count)
  }
  function level(voice: PadTouch) {
    return padMixLevel(voice.level, voices.current.size) / Math.sqrt(voice.notes?.length ?? 1)
  }
  function toneId(key: number, midi: number) { return id(key) + ':' + midi }
  function startVoice(key: number, voice: PadTouch, synth: ReferenceSynth) {
    voice.synth = synth
    if (!voice.notes) synth.noteOn(voice.midi, id(key), true, level(voice))
    else for (const note of voice.notes) synth.noteOn(note, toneId(key, note), true, level(voice))
  }
  function rebalance() {
    for (const [key, voice] of voices.current) {
      if (!voice.notes) voice.synth?.updateVoiceLevel(id(key), level(voice))
      else for (const note of voice.notes) voice.synth?.updateVoiceLevel(toneId(key, note), level(voice))
    }
  }
  function stop(key: number) {
    const voice = voices.current.get(key)
    if (!voice) return
    if (voice.decayTimer !== undefined) window.clearTimeout(voice.decayTimer)
    voices.current.delete(key)
    if (!voice.notes) voice.synth?.noteOff(voice.midi, id(key))
    else for (const note of voice.notes) voice.synth?.noteOff(note, toneId(key, note), .075)
    rebalance()
    if (voice.pinned) syncPinnedCount()
  }
  function stopPinned() {
    for (const [key, voice] of Array.from(voices.current.entries())) {
      if (voice.pinned) stop(key)
    }
    dragPin.current.clear()
    setPinnedCount(0)
  }
  function stopAll() {
    dragPin.current.clear()
    for (const key of Array.from(voices.current.keys())) stop(key)
  }
  useEffect(() => {
    // Only stop active in-progress pointer drags when switching modes; keep pinned voices alive so you can layer over loops!
    if (!enabled) {
      for (const id of dragPin.current.keys()) finish(id, true)
      for (const [key, voice] of Array.from(voices.current.entries())) {
        if (!voice.pinned) stop(key)
        else voice.dragging = false
      }
    }
  }, [enabled])
  useEffect(() => {
    const hide = () => { if (document.hidden) stopAll() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('blur', stopAll)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('blur', stopAll)
      stopAll()
    }
  }, [])

  const chordKey = chords?.map(c => c.pitchClasses.join(',')).join('|')
  useEffect(() => { stopAll() }, [chordKey])

  function position(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!bounds) return
    const rect = event.currentTarget.getBoundingClientRect()
    const point = padPoint(event.clientX - rect.left, event.clientY - rect.top, bounds, range.current, timbre)
    if (snapMidi) point.midi = snapMidi(point.x, point.midi)
    if (timbre === 'warmPiano') point.midi = Math.round(point.midi)
    return { point, bounds }
  }
  function findPinnedNear(x: number, y: number, bounds: LivePlot) {
    const span = range.current.max - range.current.min
    let bestKey: number | undefined
    let bestDist = pinHitRadiusPx
    for (const [key, voice] of voices.current) {
      if (!voice.pinned || voice.dragging) continue
      const vy = bounds.bottom - (voice.midi - range.current.min) / span * (bounds.bottom - bounds.top)
      const visibleY = Math.max(bounds.top, Math.min(bounds.bottom, vy))
      const d = Math.hypot(x - Math.max(bounds.left, Math.min(bounds.tip, voice.x)), y - visibleY)
      if (d < bestDist) {
        bestDist = d
        bestKey = key
      }
    }
    return bestKey
  }
  function editPin(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !pinnedCount) return false
    const result = position(event)
    if (!result) return false
    const { point, bounds } = result
    const key = findPinnedNear(point.x, point.y, bounds)
    if (key === undefined) return false
    const voice = voices.current.get(key)
    if (!voice) return false
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    voice.dragging = true
    dragPin.current.set(event.pointerId, { pinId: key, originX: point.x, originY: point.y, moved: false })
    return true
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    if (!enabled || event.button !== 0) return
    const result = position(event)
    if (!result) return
    const { point, bounds } = result
    if (point.x < bounds.left || point.x > bounds.tip || point.y < bounds.top || point.y > bounds.bottom) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)

    const notes = chords?.length ? padTriad(point.midi, chords) : undefined
    if (notes) point.midi = notes[0]
    if (hold) {
      if (voices.current.size >= maxPadVoices) return
      const pinKey = nextPinId.current--
      const now = performance.now()
      const voice: PadTouch = {
        ...point, notes, motion: 0.15, traceId: ++nextTraceId.current, pinned: true, dragging: true,
        anchorY: point.y, lastX: point.x, lastY: point.y, lastTime: now,
      }
      voices.current.set(pinKey, voice)
      dragPin.current.set(event.pointerId, { pinId: pinKey, originX: point.x, originY: point.y, moved: true, created: true })
      rebalance()
      syncPinnedCount()
      voice.decayTimer = window.setTimeout(() => {
        voice.decayTimer = undefined
        if (voices.current.get(pinKey) !== voice) return
        voice.motion = 0
        voice.synth?.updateVoiceMotion(id(pinKey), 0)
      }, motionDecayMs)
      void getSynth().then(synth => {
        if (!synth || voices.current.get(pinKey) !== voice) return
        startVoice(pinKey, voice, synth)
      })
      return
    }

    if (voices.current.size >= maxPadVoices) return
    stop(event.pointerId)
    const now = performance.now()
    const voice: PadTouch = {
      ...point, notes, motion: 0.25, traceId: ++nextTraceId.current,
      anchorY: point.y, lastX: point.x, lastY: point.y, lastTime: now,
    }
    const pointer = event.pointerId
    voices.current.set(pointer, voice)
    rebalance()
    voice.decayTimer = window.setTimeout(() => {
      voice.decayTimer = undefined
      if (voices.current.get(pointer) !== voice) return
      voice.motion = 0
      voice.synth?.updateVoiceMotion(id(pointer), 0)
    }, motionDecayMs)
    // Invoke resume directly in the user gesture. A released or replaced
    // pointer must never start a voice after the asynchronous resume arrives.
    void getSynth().then(synth => {
      if (!synth || voices.current.get(pointer) !== voice) return
      startVoice(pointer, voice, synth)
    })
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const pinDrag = dragPin.current.get(event.pointerId)
    const voiceKey = pinDrag ? pinDrag.pinId : event.pointerId
    const voice = voices.current.get(voiceKey)
    const result = position(event)
    if (!voice || !result) return
    event.preventDefault()
    if (pinDrag && !pinDrag.moved) {
      if (Math.hypot(result.point.x - pinDrag.originX, result.point.y - pinDrag.originY) < 7) return
      pinDrag.moved = true
    }
    if (!enabled) return
    const now = performance.now()
    const dt = Math.max(0.008, (now - voice.lastTime) / 1000)
    const dist = Math.hypot(result.point.x - voice.lastX, result.point.y - voice.lastY)
    const speed = dist / dt
    // Smooth glide without harsh velocity-whipping ("record scratching").
    const targetMotion = clamp((speed - 60) / 1400) * 0.35
    voice.motion = Math.max(targetMotion, voice.motion * Math.exp(-dt / 0.16))
    voice.lastX = result.point.x
    voice.lastY = result.point.y
    voice.lastTime = now
    voice.x = result.point.x
    voice.morph = result.point.morph
    // Ignore tiny resting-finger micro-jitter so sustained pad notes never wobble,
    // while keeping intentional slides continuous and immediate.
    if (Math.abs(result.point.y - voice.anchorY) >= pitchDeadbandPx) {
      voice.anchorY = result.point.y
      voice.y = result.point.y
      if (voice.notes && chords?.length) {
        const next = padTriad(result.point.midi, chords, voice.midi)
        for (const note of voice.notes) if (!next.includes(note))
          voice.synth?.noteOff(note, toneId(voiceKey, note), .085)
        for (const note of next) if (!voice.notes.includes(note))
          voice.synth?.noteOn(note, toneId(voiceKey, note), true, level(voice))
        voice.notes = next
        voice.midi = next[0]
      } else {
        voice.midi = result.point.midi
        voice.synth?.updateVoicePitch(id(voiceKey), voice.midi)
      }
    }
    if (voice.decayTimer !== undefined) window.clearTimeout(voice.decayTimer)
    voice.decayTimer = window.setTimeout(() => {
      voice.decayTimer = undefined
      if (voices.current.get(voiceKey) !== voice) return
      voice.motion = 0
      voice.synth?.updateVoiceMotion(id(voiceKey), 0)
    }, motionDecayMs)
  }
  function finish(pointerId: number, cancelled: boolean) {
    const pinDrag = dragPin.current.get(pointerId)
    if (pinDrag) {
      dragPin.current.delete(pointerId)
      const voice = voices.current.get(pinDrag.pinId)
      if (voice) voice.dragging = false
      if (cancelled ? pinDrag.created : !pinDrag.moved) stop(pinDrag.pinId)
      return
    }
    stop(pointerId)
  }

  return { voices, pinnedCount, clearPinned: stopPinned, editPin,
    cancelTouches: (ids: Iterable<number>) => { for (const id of ids) finish(id, true) },
    handlers: {
      onPointerDown: down, onPointerMove: move,
      onPointerUp: (event: PointerEvent<HTMLCanvasElement>) => finish(event.pointerId, false),
      onContextMenu: (event: MouseEvent<HTMLCanvasElement>) => event.preventDefault(),
    },
  }
}
