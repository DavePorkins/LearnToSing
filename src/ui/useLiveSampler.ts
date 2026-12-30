import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { LiveSampler } from '../audio/liveSampler'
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
    return Math.max(nowMs - 30_000 + durationMs, Math.min(nowMs, frozen))
  }

  function timeFromX(x: number, bounds: LivePlot, nowMs: number) {
    const durationMs = studio.timeSpanSec * 1000
    const ratio = Math.max(0, Math.min(1, (bounds.tip - x) / Math.max(1, bounds.tip - bounds.left)))
    return viewEndAt(nowMs) - ratio * durationMs
  }

  function findLoopAt(x: number, y: number, bounds: LivePlot, nowMs: number) {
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
        if (x >= chipX && x <= chipX + 58 && y >= chipY && y <= chipY + 24) return loop.id
        offscreenIdx++
      } else if (x >= Math.max(bounds.left, x1) - 10 && x <= Math.min(bounds.tip, x2) + 10) {
        return loop.id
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
      const hitLoop = findLoopAt(x, y, bounds, nowMs)
      if (hitLoop !== undefined) {
        samplerRef.current?.removeLoop(hitLoop)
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
          const snap = await studio.engine.snapshot(30)
          sampler.loadTimeline(snap.samples, snap.sampleRate, performance.now())
        } catch {
          // Keep existing timeline if mic paused.
        }
      }
      if (!sampler.currentTimeline) return
      const stillDown = dragsRef.current.get(event.pointerId) === drag
      if (!hold && stillDown && !drag.scrubbing) {
        sampler.playReplay(drag.downTimeMs, performance.now(), drag.voiceId)
      } else if (!hold && !stillDown && performance.now() - drag.downAtMs < 260) {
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
    if (!drag.moved && Math.abs(x - drag.downX) >= 8) drag.moved = true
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
      if (drag.moved) {
        sampler.addLoop(drag.downTimeMs, drag.currentTimeMs, nowMs)
      } else {
        sampler.addLoop(drag.downTimeMs, drag.downTimeMs + 1400, nowMs)
      }
      return
    }
    const quickTap = !drag.moved && !drag.scrubbing && (nowMs - drag.downAtMs) < 240
    if (!quickTap) sampler.stopReplay(drag.voiceId)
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
