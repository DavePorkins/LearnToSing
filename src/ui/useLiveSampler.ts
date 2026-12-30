import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { LiveSampler } from '../audio/liveSampler'
import { clampTimeSpan, zoomPitchView } from './pitchView'
import type { PitchView } from './pitchView'
import { maxHistorySec } from './spectrogram'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'

interface DragState {
  pointerId: number
  voiceId: number
  downAtMs: number
  downX: number
  lastX: number
  downTimeMs: number
  currentTimeMs: number
  moved: boolean
  scrubbing: boolean
  resize?: { loopId: number; anchorMs: number }
}

interface TwoFingerGesture {
  startSpanSec: number
  startEndMs: number
  startPitch: PitchView
  startDistX: number
  startDistY: number
  startMidX: number
  anchorY: number
}

export interface SamplerDrawState {
  replayTimesMs: number[]
  scrubTimesMs: number[]
  selections: Array<{ startMs: number; endMs: number }>
  loops: Array<{ id: number; startMs: number; endMs: number; playheadMs: number }>
}

export function useLiveSampler(
  active: boolean,
  plot: RefObject<LivePlot | undefined>,
  pitchRange: RefObject<PitchView>,
  onPitch: (range: PitchView) => void,
  onTime: (sec: SetStateAction<number>) => void,
  studio: Studio,
  hold: boolean,
  frozenEndMsRef: RefObject<number | undefined>,
  onFrozenEnd: (endMs: number | undefined) => void,
) {
  const samplerRef = useRef<LiveSampler | undefined>(undefined)
  const [loopCount, setLoopCount] = useState(0)
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<TwoFingerGesture | undefined>(undefined)
  const dragRef = useRef<DragState | undefined>(undefined)
  const nextVoiceId = useRef(1)
  const lastCaptureAt = useRef(0)
  const syncLoopCount = () => setLoopCount(samplerRef.current?.loopCount ?? 0)

  async function ensureSampler() {
    if (samplerRef.current) return samplerRef.current
    try {
      const context = await studio.engine.resumeFromGesture()
      const sampler = new LiveSampler(context, studio.engine.referenceOutput ?? context.destination)
      sampler.setVolume(studio.settings.referenceVolume)
      samplerRef.current = sampler
      return sampler
    } catch {
      return undefined
    }
  }

  useEffect(() => {
    samplerRef.current?.setVolume(studio.settings.referenceVolume)
  }, [studio.settings.referenceVolume])

  useEffect(() => {
    // Switching from Sample -> Synth keeps pinned vocal loops playing so you can jam/harmonize over your own loops!
    if (!active) {
      pointersRef.current.clear()
      gestureRef.current = undefined
      if (dragRef.current) {
        samplerRef.current?.stopReplay(dragRef.current.voiceId)
        dragRef.current = undefined
      }
    }
  }, [active])

  useEffect(() => {
    const stopOnHide = () => {
      if (document.hidden) {
        samplerRef.current?.stopAll()
        setLoopCount(0)
      }
    }
    document.addEventListener('visibilitychange', stopOnHide)
    return () => {
      document.removeEventListener('visibilitychange', stopOnHide)
      samplerRef.current?.stopAll()
    }
  }, [])

  function viewEndAt(nowMs: number) {
    const frozen = frozenEndMsRef.current
    if (frozen === undefined) return nowMs
    const durationMs = studio.timeSpanSec * 1000
    return Math.max(nowMs - maxHistorySec * 1000 + durationMs, Math.min(nowMs, frozen))
  }

  function timeFromX(x: number, bounds: LivePlot, nowMs: number) {
    const durationMs = studio.timeSpanSec * 1000
    const ratio = Math.max(0, Math.min(1, (bounds.tip - x) / Math.max(1, bounds.tip - bounds.left)))
    return viewEndAt(nowMs) - ratio * durationMs
  }

  function hitTestLoop(x: number, y: number, bounds: LivePlot, nowMs: number) {
    const sampler = samplerRef.current
    if (!sampler) return undefined
    const durationMs = studio.timeSpanSec * 1000
    const viewEnd = viewEndAt(nowMs)
    const xFor = (time: number) => bounds.tip + ((time - viewEnd) * (bounds.tip - bounds.left)) / durationMs
    const { loops } = sampler.activeState(nowMs)
    let offscreenIdx = 0
    for (const loop of loops) {
      const x1 = xFor(loop.startMs)
      const x2 = xFor(loop.endMs)
      if (x2 < bounds.left + 8) {
        const chipX = bounds.left + 8
        const chipY = bounds.top + 8 + offscreenIdx * 28
        if (x >= chipX && x <= chipX + 58 && y >= chipY && y <= chipY + 24) {
          return { kind: 'delete' as const, loop }
        }
        offscreenIdx++
        continue
      }
      const vis1 = Math.max(bounds.left, x1)
      const vis2 = Math.min(bounds.tip, x2)
      const width = vis2 - vis1
      if (width >= 28 && Math.abs(x - x1) <= 11) return { kind: 'edge-start' as const, loop }
      if (width >= 28 && Math.abs(x - x2) <= 11) return { kind: 'edge-end' as const, loop }
      if (x >= vis1 - 10 && x <= vis2 + 10) {
        return { kind: 'delete' as const, loop }
      }
    }
    return undefined
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    if (!active || event.button !== 0) return
    const bounds = plot.current
    if (!bounds) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (x < bounds.left || x > bounds.tip || y < bounds.top || y > bounds.bottom) return

    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointersRef.current.set(event.pointerId, { x, y })

    // Second finger on canvas: immediately switch into buttery 2-finger Timeline Zoom & Pan!
    if (pointersRef.current.size === 2) {
      if (dragRef.current) {
        samplerRef.current?.stopReplay(dragRef.current.voiceId)
        dragRef.current = undefined
      }
      const [a, b] = Array.from(pointersRef.current.values())
      const nowMs = performance.now()
      const anchorY = Math.max(0, Math.min(1, (bounds.bottom - (a.y + b.y) / 2) / Math.max(1, bounds.bottom - bounds.top)))
      gestureRef.current = {
        startSpanSec: studio.timeSpanSec,
        startEndMs: viewEndAt(nowMs),
        startPitch: pitchRange.current,
        startDistX: Math.abs(a.x - b.x),
        startDistY: Math.abs(a.y - b.y),
        startMidX: (a.x + b.x) / 2,
        anchorY,
      }
      return
    }
    if (pointersRef.current.size > 2) return

    const nowMs = performance.now()
    const downTimeMs = timeFromX(x, bounds, nowMs)

    if (hold) {
      const hit = hitTestLoop(x, y, bounds, nowMs)
      if (hit?.kind === 'delete') {
        samplerRef.current?.removeLoop(hit.loop.id)
        syncLoopCount()
        return
      }
      if (hit && (hit.kind === 'edge-start' || hit.kind === 'edge-end')) {
        const anchorMs = hit.kind === 'edge-start' ? hit.loop.endMs : hit.loop.startMs
        dragRef.current = {
          pointerId: event.pointerId,
          voiceId: nextVoiceId.current++,
          downAtMs: nowMs,
          downX: x,
          lastX: x,
          downTimeMs: anchorMs,
          currentTimeMs: downTimeMs,
          moved: false,
          scrubbing: false,
          resize: { loopId: hit.loop.id, anchorMs },
        }
        return
      }
    }

    const drag: DragState = {
      pointerId: event.pointerId,
      voiceId: nextVoiceId.current++,
      downAtMs: nowMs,
      downX: x,
      lastX: x,
      downTimeMs,
      currentTimeMs: downTimeMs,
      moved: false,
      scrubbing: false,
    }
    dragRef.current = drag
    const shouldRefresh = nowMs - lastCaptureAt.current > 220

    void (async () => {
      const sampler = await ensureSampler()
      if (!sampler) return
      if (studio.mic === 'on' && (shouldRefresh || !sampler.currentTimeline)) {
        lastCaptureAt.current = performance.now()
        try {
          const snap = await studio.engine.snapshot(maxHistorySec)
          sampler.loadTimeline(snap.samples, snap.sampleRate, performance.now())
        } catch {
          // Keep existing timeline if mic paused.
        }
      }
      if (!sampler.currentTimeline) return
      if (gestureRef.current) return
      const stillDown = dragRef.current === drag
      if (!hold && stillDown && !drag.scrubbing) {
        sampler.playReplay(drag.downTimeMs, performance.now(), drag.voiceId)
      } else if (!hold && !stillDown && performance.now() - drag.downAtMs < 240) {
        // Short tap echo-replay completes cleanly even if snapshot took ~15 ms.
        sampler.playReplay(drag.downTimeMs, performance.now(), drag.voiceId)
      }
    })()
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    if (!bounds || !pointersRef.current.has(event.pointerId)) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(bounds.left, Math.min(bounds.tip, event.clientX - rect.left))
    const y = Math.max(bounds.top, Math.min(bounds.bottom, event.clientY - rect.top))
    pointersRef.current.set(event.pointerId, { x, y })

    const gesture = gestureRef.current
    if (gesture && pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values())
      const distX = Math.abs(a.x - b.x)
      const distY = Math.abs(a.y - b.y)
      const midX = (a.x + b.x) / 2
      const width = Math.max(80, bounds.tip - bounds.left)
      let spanSec = gesture.startSpanSec
      if (gesture.startDistX >= 22 || distX >= 26) {
        const ratioX = Math.max(20, gesture.startDistX) / Math.max(20, distX)
        spanSec = clampTimeSpan(gesture.startSpanSec * ratioX)
        onTime(spanSec)
      }
      if (gesture.startDistY >= 28 && Math.abs(distY - gesture.startDistY) >= 10) {
        const ratioY = Math.max(24, gesture.startDistY) / Math.max(24, distY)
        onPitch(zoomPitchView(gesture.startPitch, ratioY, gesture.anchorY))
      }
      const deltaX = midX - gesture.startMidX
      if (Math.abs(deltaX) >= 4) {
        const now = performance.now()
        const minEnd = now - maxHistorySec * 1000 + spanSec * 1000
        const rawEnd = gesture.startEndMs - (deltaX / width) * spanSec * 1000
        if (rawEnd >= now - 80) onFrozenEnd(undefined)
        else onFrozenEnd(Math.max(minEnd, rawEnd))
      }
      return
    }

    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = x - drag.lastX
    if (!drag.moved && Math.abs(x - drag.downX) >= 6) drag.moved = true
    const nowMs = performance.now()
    drag.currentTimeMs = timeFromX(x, bounds, nowMs)
    drag.lastX = x

    if (!hold && drag.moved) {
      const sampler = samplerRef.current
      if (sampler?.currentTimeline) {
        if (!drag.scrubbing) {
          drag.scrubbing = true
          sampler.stopReplay(drag.voiceId)
        }
        sampler.scrubAt(drag.currentTimeMs, dx < 0 ? -1 : 1, nowMs, drag.voiceId)
      }
    }
  }

  function up(event: PointerEvent<HTMLCanvasElement>, cancelled = false) {
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) gestureRef.current = undefined
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = undefined
    const sampler = samplerRef.current
    if (!sampler || cancelled) {
      sampler?.stopReplay(drag.voiceId)
      return
    }
    const nowMs = performance.now()
    if (hold) {
      if (!sampler.currentTimeline) return
      if (drag.resize) {
        if (!drag.moved) sampler.removeLoop(drag.resize.loopId)
        else sampler.updateLoop(drag.resize.loopId, drag.resize.anchorMs, drag.currentTimeMs, nowMs)
      } else if (drag.moved) {
        sampler.addLoop(drag.downTimeMs, drag.currentTimeMs, nowMs)
      } else {
        sampler.addLoop(drag.downTimeMs, drag.downTimeMs, nowMs)
      }
      syncLoopCount()
      return
    }
    // Quick tap (< 220 ms, no drag): lets Echo Replay play smoothly; long-hold/scrub stops on release!
    const quickTap = !drag.moved && !drag.scrubbing && (nowMs - drag.downAtMs) < 220
    if (!quickTap) sampler.stopReplay(drag.voiceId)
  }

  function drawState(nowMs: number): SamplerDrawState {
    const state = samplerRef.current?.activeState(nowMs) ?? { replayTimesMs: [], loops: [] }
    const drag = dragRef.current
    return {
      replayTimesMs: state.replayTimesMs,
      scrubTimesMs: drag?.scrubbing ? [drag.currentTimeMs] : [],
      selections: drag && hold && drag.moved
        ? [{ startMs: Math.min(drag.downTimeMs, drag.currentTimeMs), endMs: Math.max(drag.downTimeMs, drag.currentTimeMs) }]
        : [],
      loops: state.loops,
    }
  }

  return {
    drawState,
    loopCount,
    clearLoops: () => { samplerRef.current?.clearLoops(); setLoopCount(0) },
    stopAll: () => {
      pointersRef.current.clear()
      gestureRef.current = undefined
      dragRef.current = undefined
      samplerRef.current?.stopAll()
      setLoopCount(0)
    },
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => up(e, false),
      onPointerCancel: (e: PointerEvent<HTMLCanvasElement>) => up(e, true),
      onLostPointerCapture: (e: PointerEvent<HTMLCanvasElement>) => up(e, true),
    },
  }
}
