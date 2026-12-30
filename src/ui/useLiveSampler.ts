import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { LiveSampler } from '../audio/liveSampler'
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

export interface SamplerDrawState {
  replayTimesMs: number[]
  scrubTimesMs: number[]
  selections: Array<{ startMs: number; endMs: number }>
  loops: Array<{ id: number; startMs: number; endMs: number; playheadMs: number }>
}

export function useLiveSampler(
  active: boolean,
  plot: RefObject<LivePlot | undefined>,
  studio: Studio,
  hold: boolean,
  frozenEndMsRef: RefObject<number | undefined>,
) {
  const samplerRef = useRef<LiveSampler | undefined>(undefined)
  const dragsRef = useRef(new Map<number, DragState>())
  const nextVoiceId = useRef(1)
  const lastCaptureAt = useRef(0)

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
    if (!hold) samplerRef.current?.clearLoops()
  }, [hold])

  useEffect(() => {
    if (!active) {
      dragsRef.current.clear()
      samplerRef.current?.stopAll()
    }
  }, [active])

  useEffect(() => {
    const stopOnHide = () => { if (document.hidden) samplerRef.current?.stopAll() }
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
        if (x >= chipX && x <= chipX + 64 && y >= chipY && y <= chipY + 24) {
          return { kind: 'delete' as const, loop }
        }
        offscreenIdx++
        continue
      }
      const vis1 = Math.max(bounds.left, x1)
      const vis2 = Math.min(bounds.tip, x2)
      const midX = (vis1 + vis2) / 2
      // Generous top-center × delete button hit target works even on ultra-narrow 1-pixel micro-loops!
      if (Math.abs(x - midX) <= 16 && y >= bounds.top && y <= bounds.top + 28) {
        return { kind: 'delete' as const, loop }
      }
      const width = vis2 - vis1
      if (width >= 28 && Math.abs(x - x1) <= 11) return { kind: 'edge-start' as const, loop }
      if (width >= 28 && Math.abs(x - x2) <= 11) return { kind: 'edge-end' as const, loop }
      if (x >= vis1 - 8 && x <= vis2 + 8) {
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
    const nowMs = performance.now()
    const downTimeMs = timeFromX(x, bounds, nowMs)

    if (hold) {
      const hit = hitTestLoop(x, y, bounds, nowMs)
      if (hit?.kind === 'delete') {
        samplerRef.current?.removeLoop(hit.loop.id)
        return
      }
      if (hit && (hit.kind === 'edge-start' || hit.kind === 'edge-end')) {
        const anchorMs = hit.kind === 'edge-start' ? hit.loop.endMs : hit.loop.startMs
        dragsRef.current.set(event.pointerId, {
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
        })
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
    dragsRef.current.set(event.pointerId, drag)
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
      // Non-hold mode plays ONLY while your finger is held down (multi-finger works cleanly!).
      const stillDown = dragsRef.current.get(event.pointerId) === drag
      if (!hold && stillDown && !drag.scrubbing) {
        sampler.playReplay(drag.downTimeMs, performance.now(), drag.voiceId)
      }
    })()
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const drag = dragsRef.current.get(event.pointerId)
    const bounds = plot.current
    if (!drag || !bounds) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(bounds.left, Math.min(bounds.tip, event.clientX - rect.left))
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
    const drag = dragsRef.current.get(event.pointerId)
    if (!drag) return
    dragsRef.current.delete(event.pointerId)
    const sampler = samplerRef.current
    if (!sampler || cancelled) {
      sampler?.stopReplay(drag.voiceId)
      return
    }
    const nowMs = performance.now()
    if (hold) {
      if (!sampler.currentTimeline) return
      if (drag.resize) {
        // Short tap on an edge without dragging deletes the loop cleanly; dragging trims it!
        if (!drag.moved) sampler.removeLoop(drag.resize.loopId)
        else sampler.updateLoop(drag.resize.loopId, drag.resize.anchorMs, drag.currentTimeMs, nowMs)
      } else if (drag.moved) {
        sampler.addLoop(drag.downTimeMs, drag.currentTimeMs, nowMs)
      } else {
        // Single-point tap: exact micro-freeze loop right on that moment!
        sampler.addLoop(drag.downTimeMs, drag.downTimeMs, nowMs)
      }
      return
    }
    // Non-hold mode always stops cleanly when you lift your finger.
    sampler.stopReplay(drag.voiceId)
  }

  function drawState(nowMs: number): SamplerDrawState {
    const state = samplerRef.current?.activeState(nowMs) ?? { replayTimesMs: [], loops: [] }
    const scrubTimesMs: number[] = []
    const selections: Array<{ startMs: number; endMs: number }> = []
    for (const drag of dragsRef.current.values()) {
      if (drag.scrubbing) scrubTimesMs.push(drag.currentTimeMs)
      if (hold && drag.moved) {
        selections.push({ startMs: Math.min(drag.downTimeMs, drag.currentTimeMs), endMs: Math.max(drag.downTimeMs, drag.currentTimeMs) })
      }
    }
    return { replayTimesMs: state.replayTimesMs, scrubTimesMs, selections, loops: state.loops }
  }

  return {
    drawState,
    stopAll: () => { dragsRef.current.clear(); samplerRef.current?.stopAll() },
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => up(e, false),
      onPointerCancel: (e: PointerEvent<HTMLCanvasElement>) => up(e, true),
      onLostPointerCapture: (e: PointerEvent<HTMLCanvasElement>) => up(e, true),
    },
  }
}
