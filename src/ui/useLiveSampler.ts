import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject, SetStateAction } from 'react'
import { LiveSampler } from '../audio/liveSampler'
import type { FrequencyBand } from '../audio/liveSampler'
import { clampTimeSpan, zoomPitchView } from './pitchView'
import type { PitchView } from './pitchView'
import { maxHistorySec } from './spectrogram'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'

export type SampleTool = 'slice' | 'brush' | 'box'

interface DragState {
  pointerId: number
  voiceId: number
  tool: SampleTool
  downAtMs: number
  downX: number
  downY: number
  lastX: number
  downTimeMs: number
  currentTimeMs: number
  downMidi: number
  currentMidi: number
  currentY: number
  moved: boolean
  scrubbing: boolean
  holdLooping: boolean
  holdTimer?: number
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
  brushSpot?: { timeMs: number; midi: number; radiusSemitones: number }
  selections: Array<{ startMs: number; endMs: number; band?: FrequencyBand }>
  holdLoops: Array<{ id: number; startMs: number; endMs: number; playheadMs: number; band?: FrequencyBand }>
  loops: Array<{ id: number; startMs: number; endMs: number; playheadMs: number; band?: FrequencyBand }>
}

const brushRadiusSemitones = 2.0
const brushBandFor = (midi: number): FrequencyBand => ({ lowMidi: midi - brushRadiusSemitones, highMidi: midi + brushRadiusSemitones })
const sliceHoldDelayMs = 220
const brushHoldDelayMs = 175

export function useLiveSampler(
  tool: SampleTool | undefined,
  plot: RefObject<LivePlot | undefined>,
  pitchRange: RefObject<PitchView>,
  onPitch: (range: PitchView) => void,
  onTime: (sec: SetStateAction<number>) => void,
  studio: Studio,
  hold: boolean,
  frozenEndMsRef: RefObject<number | undefined>,
  onFrozenEnd: (endMs: number | undefined) => void,
  earliestMsRef: RefObject<number | undefined>,
  snapMidi?: (x: number, rawMidi: number) => number,
) {
  const samplerRef = useRef<LiveSampler | undefined>(undefined)
  const [counts, setCounts] = useState({ replays: 0, loops: 0 })
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<TwoFingerGesture | undefined>(undefined)
  const dragRef = useRef<DragState | undefined>(undefined)
  const nextVoiceId = useRef(1)
  const lastCaptureAt = useRef(0)

  function cancelDragAudio(drag: DragState | undefined) {
    if (!drag) return
    if (drag.holdTimer !== undefined) {
      window.clearTimeout(drag.holdTimer)
      drag.holdTimer = undefined
    }
    samplerRef.current?.stopReplay(drag.voiceId)
    samplerRef.current?.stopHoldLoop(drag.voiceId)
  }

  async function ensureSampler() {
    if (samplerRef.current) return samplerRef.current
    try {
      const context = await studio.engine.resumeFromGesture()
      const sampler = new LiveSampler(context, studio.engine.referenceOutput ?? context.destination, setCounts)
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
    // Switching tools (or leaving Sample -> Synth) immediately cancels any in-flight drag while keeping pinned Box loops alive!
    pointersRef.current.clear()
    gestureRef.current = undefined
    cancelDragAudio(dragRef.current)
    dragRef.current = undefined
  }, [tool])

  useEffect(() => {
    const stopOnHide = () => {
      if (document.hidden) samplerRef.current?.stopAll()
    }
    document.addEventListener('visibilitychange', stopOnHide)
    return () => {
      document.removeEventListener('visibilitychange', stopOnHide)
      cancelDragAudio(dragRef.current)
      samplerRef.current?.stopAll()
    }
  }, [])

  function viewEndAt(nowMs: number) {
    const frozen = frozenEndMsRef.current
    if (frozen === undefined) return nowMs
    const durationMs = studio.timeSpanSec * 1000
    const earliest = earliestMsRef.current
    const oldestMs = earliest !== undefined ? Math.max(earliest, nowMs - maxHistorySec * 1000) : nowMs
    const minEnd = Math.min(nowMs, oldestMs + durationMs)
    return Math.max(minEnd, Math.min(nowMs, frozen))
  }

  function timeFromX(x: number, bounds: LivePlot, nowMs: number) {
    const durationMs = studio.timeSpanSec * 1000
    const ratio = Math.max(0, Math.min(1, (bounds.tip - x) / Math.max(1, bounds.tip - bounds.left)))
    return viewEndAt(nowMs) - ratio * durationMs
  }

  function midiFromY(x: number, y: number, bounds: LivePlot) {
    const range = pitchRange.current
    const frac = Math.max(0, Math.min(1, (bounds.bottom - y) / Math.max(1, bounds.bottom - bounds.top)))
    const raw = range.min + frac * (range.max - range.min)
    return snapMidi ? snapMidi(x, raw) : raw
  }

  function bandForDrag(drag: DragState): FrequencyBand {
    if (Math.abs(drag.currentY - drag.downY) < 16) {
      return brushBandFor((drag.downMidi + drag.currentMidi) / 2)
    }
    const lo = Math.min(drag.downMidi, drag.currentMidi)
    const hi = Math.max(drag.downMidi, drag.currentMidi)
    if (hi - lo < 1.5) return brushBandFor((lo + hi) / 2)
    return { lowMidi: lo, highMidi: hi }
  }

  function hitTestReplay(x: number, bounds: LivePlot, nowMs: number) {
    const sampler = samplerRef.current
    if (!sampler) return undefined
    const durationMs = studio.timeSpanSec * 1000
    const viewEnd = viewEndAt(nowMs)
    const xFor = (time: number) => bounds.tip + ((time - viewEnd) * (bounds.tip - bounds.left)) / durationMs
    const { activeReplays } = sampler.activeState(nowMs)
    for (const replay of activeReplays) {
      const rx = xFor(replay.timeMs)
      if (Math.abs(x - rx) <= 18) return replay.id
    }
    return undefined
  }

  function hitTestLoop(x: number, y: number, bounds: LivePlot, nowMs: number) {
    const sampler = samplerRef.current
    if (!sampler) return undefined
    const durationMs = studio.timeSpanSec * 1000
    const viewEnd = viewEndAt(nowMs)
    const range = pitchRange.current
    const xFor = (time: number) => bounds.tip + ((time - viewEnd) * (bounds.tip - bounds.left)) / durationMs
    const yFor = (midi: number) => bounds.bottom - ((midi - range.min) / Math.max(1, range.max - range.min)) * (bounds.bottom - bounds.top)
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
      const yTop = loop.band ? Math.max(bounds.top, yFor(loop.band.highMidi)) : bounds.top
      const yBot = loop.band ? Math.min(bounds.bottom, yFor(loop.band.lowMidi)) : bounds.bottom
      if (y < yTop - 10 || y > yBot + 10) continue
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
    if (!tool || event.button !== 0) return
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
      cancelDragAudio(dragRef.current)
      dragRef.current = undefined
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
    const downMidi = midiFromY(x, y, bounds)

    if (tool === 'slice') {
      const hitReplay = hitTestReplay(x, bounds, nowMs)
      if (hitReplay !== undefined) {
        samplerRef.current?.stopReplay(hitReplay)
        return
      }
    }

    if (tool === 'box') {
      const hit = hitTestLoop(x, y, bounds, nowMs)
      if (hit?.kind === 'delete') {
        samplerRef.current?.removeLoop(hit.loop.id)
        return
      }
      if (hit && (hit.kind === 'edge-start' || hit.kind === 'edge-end')) {
        const anchorMs = hit.kind === 'edge-start' ? hit.loop.endMs : hit.loop.startMs
        dragRef.current = {
          pointerId: event.pointerId,
          voiceId: nextVoiceId.current++,
          tool,
          downAtMs: nowMs,
          downX: x,
          downY: y,
          lastX: x,
          downTimeMs: anchorMs,
          currentTimeMs: downTimeMs,
          downMidi,
          currentMidi: downMidi,
          currentY: y,
          moved: false,
          scrubbing: false,
          holdLooping: false,
          resize: { loopId: hit.loop.id, anchorMs },
        }
        return
      }
    }

    const drag: DragState = {
      pointerId: event.pointerId,
      voiceId: nextVoiceId.current++,
      tool,
      downAtMs: nowMs,
      downX: x,
      downY: y,
      lastX: x,
      downTimeMs,
      currentTimeMs: downTimeMs,
      downMidi,
      currentMidi: downMidi,
      currentY: y,
      moved: false,
      scrubbing: false,
      holdLooping: false,
    }
    dragRef.current = drag
    const existing = samplerRef.current?.currentTimeline
    const existingStartMs = existing ? existing.capturedAtMs - (existing.samples.length / existing.sampleRate) * 1000 : Infinity
    const needsOlder = drag.downTimeMs < existingStartMs + 250
    const shouldRefresh = !existing || needsOlder || nowMs - lastCaptureAt.current > 900

    void (async () => {
      const sampler = await ensureSampler()
      if (!sampler) return
      if (studio.mic === 'on' && shouldRefresh) {
        lastCaptureAt.current = performance.now()
        const backSec = Math.max(35, (nowMs - drag.downTimeMs) / 1000 + studio.timeSpanSec + 15)
        try {
          const snap = await studio.engine.snapshot(Math.min(maxHistorySec, Math.ceil(backSec)))
          sampler.loadTimeline(snap.samples, snap.sampleRate, performance.now())
        } catch {
          // Keep existing timeline if mic paused.
        }
      }
      if (!sampler.currentTimeline) return
      if (gestureRef.current) return
      const stillDown = dragRef.current === drag

      if (drag.tool === 'slice') {
        // Quick tap plays a crisp full-spectrum excerpt; holding transitions seamlessly into a continuous slice loop!
        if (stillDown && !drag.scrubbing) {
          sampler.playReplay(Math.max(0, drag.downTimeMs - 70), performance.now(), drag.voiceId, 1.65)
          const elapsed = performance.now() - drag.downAtMs
          const waitMs = Math.max(0, sliceHoldDelayMs - elapsed)
          drag.holdTimer = window.setTimeout(() => {
            drag.holdTimer = undefined
            if (dragRef.current !== drag || drag.moved || drag.scrubbing || !sampler.currentTimeline) return
            drag.holdLooping = true
            sampler.stopReplay(drag.voiceId)
            sampler.startHoldLoop(drag.downTimeMs - 140, drag.downTimeMs + 280, performance.now(), drag.voiceId)
          }, waitMs)
        } else if (!stillDown && performance.now() - drag.downAtMs < 280) {
          sampler.playReplay(Math.max(0, drag.downTimeMs - 70), performance.now(), drag.voiceId, 1.5)
        }
        return
      }

      if (drag.tool === 'brush') {
        // Selective Brush: active ONLY while holding & gliding — isolates that exact (time, freq) spot!
        if (stillDown && !drag.scrubbing) {
          const spotBand = brushBandFor(drag.downMidi)
          sampler.playReplay(Math.max(0, drag.downTimeMs - 80), performance.now(), drag.voiceId, 1.8, spotBand)
          const elapsed = performance.now() - drag.downAtMs
          const waitMs = Math.max(0, brushHoldDelayMs - elapsed)
          drag.holdTimer = window.setTimeout(() => {
            drag.holdTimer = undefined
            if (dragRef.current !== drag || drag.moved || drag.scrubbing || !sampler.currentTimeline) return
            drag.holdLooping = true
            sampler.stopReplay(drag.voiceId)
            sampler.startHoldLoop(drag.downTimeMs - 160, drag.downTimeMs + 240, performance.now(), drag.voiceId, spotBand)
          }, waitMs)
        }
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
        const earliest = earliestMsRef.current
        const oldestMs = earliest !== undefined ? Math.max(earliest, now - maxHistorySec * 1000) : now
        const minEnd = Math.min(now, oldestMs + spanSec * 1000)
        const rawEnd = gesture.startEndMs - (deltaX / width) * spanSec * 1000
        if (rawEnd >= now - 80 || minEnd >= now - 80) onFrozenEnd(undefined)
        else onFrozenEnd(Math.max(minEnd, rawEnd))
      }
      return
    }

    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = x - drag.lastX
    if (!drag.moved && Math.hypot(x - drag.downX, y - drag.downY) >= 6) drag.moved = true
    const nowMs = performance.now()
    drag.currentTimeMs = timeFromX(x, bounds, nowMs)
    drag.currentMidi = midiFromY(x, y, bounds)
    drag.currentY = y
    drag.lastX = x

    if ((drag.tool === 'slice' || drag.tool === 'brush') && drag.moved) {
      const sampler = samplerRef.current
      if (drag.holdTimer !== undefined) {
        window.clearTimeout(drag.holdTimer)
        drag.holdTimer = undefined
      }
      if (sampler?.currentTimeline) {
        if (!drag.scrubbing) {
          drag.scrubbing = true
          drag.holdLooping = false
          sampler.stopReplay(drag.voiceId)
          sampler.stopHoldLoop(drag.voiceId)
        }
        const band = drag.tool === 'brush' ? brushBandFor(drag.currentMidi) : undefined
        sampler.scrubAt(drag.currentTimeMs, dx < 0 ? -1 : 1, nowMs, drag.voiceId, band)
      }
    }
  }

  function up(event: PointerEvent<HTMLCanvasElement>, cancelled = false) {
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) gestureRef.current = undefined
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = undefined
    if (drag.holdTimer !== undefined) {
      window.clearTimeout(drag.holdTimer)
      drag.holdTimer = undefined
    }
    const sampler = samplerRef.current
    if (!sampler || cancelled) {
      sampler?.stopReplay(drag.voiceId)
      sampler?.stopHoldLoop(drag.voiceId)
      return
    }
    const nowMs = performance.now()

    if (drag.tool === 'box') {
      if (!sampler.currentTimeline) return
      if (drag.resize) {
        if (!drag.moved) sampler.removeLoop(drag.resize.loopId)
        else sampler.updateLoop(drag.resize.loopId, drag.resize.anchorMs, drag.currentTimeMs, nowMs)
      } else if (drag.moved) {
        sampler.addLoop(drag.downTimeMs, drag.currentTimeMs, nowMs, bandForDrag(drag))
      } else {
        sampler.addLoop(drag.downTimeMs - 200, drag.downTimeMs + 220, nowMs, brushBandFor(drag.downMidi))
      }
      return
    }

    if (drag.tool === 'slice') {
      const quickTap = !drag.moved && !drag.scrubbing && !drag.holdLooping && (nowMs - drag.downAtMs) < sliceHoldDelayMs
      if (quickTap) return // Let the short excerpt finish playing cleanly!
      sampler.stopReplay(drag.voiceId)
      sampler.stopHoldLoop(drag.voiceId)
      if (hold && drag.holdLooping && sampler.currentTimeline) {
        sampler.addLoop(drag.downTimeMs - 140, drag.downTimeMs + 280, nowMs)
      }
      return
    }

    // Selective Brush: immediately stop when finger lifts (unless Hold is explicitly active to pin the spotlight).
    sampler.stopReplay(drag.voiceId)
    sampler.stopHoldLoop(drag.voiceId)
    if (hold && !drag.scrubbing && sampler.currentTimeline) {
      sampler.addLoop(drag.downTimeMs - 160, drag.downTimeMs + 240, nowMs, brushBandFor(drag.downMidi))
    }
  }

  function drawState(nowMs: number): SamplerDrawState {
    const state = samplerRef.current?.activeState(nowMs) ?? { replayTimesMs: [], activeReplays: [], holdLoops: [], loops: [] }
    const drag = dragRef.current
    const activeBrush = drag && drag.tool === 'brush'
      ? { timeMs: drag.currentTimeMs, midi: drag.currentMidi, radiusSemitones: brushRadiusSemitones }
      : undefined
    return {
      // Strictly separate tool visuals: only full-spectrum Slice replays/scrubs/holdLoops draw vertical slice columns!
      replayTimesMs: state.activeReplays.filter(r => !r.band).map(r => r.timeMs),
      scrubTimesMs: drag?.tool === 'slice' && drag.scrubbing ? [drag.currentTimeMs] : [],
      brushSpot: activeBrush,
      selections: drag && drag.tool === 'box' && drag.moved
        ? [{
          startMs: Math.min(drag.downTimeMs, drag.currentTimeMs),
          endMs: Math.max(drag.downTimeMs, drag.currentTimeMs),
          band: bandForDrag(drag),
        }]
        : [],
      holdLoops: state.holdLoops.filter(l => !l.band),
      loops: state.loops,
    }
  }

  return {
    drawState,
    loopCount: counts.loops,
    activeCount: counts.loops + counts.replays,
    clearLoops: () => samplerRef.current?.clearLoops(),
    stopAll: () => {
      pointersRef.current.clear()
      gestureRef.current = undefined
      cancelDragAudio(dragRef.current)
      dragRef.current = undefined
      samplerRef.current?.stopAll()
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
