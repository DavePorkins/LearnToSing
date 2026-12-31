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
  pendingBox?: boolean
  replayToStop?: number
  box?: { loopId: number; anchorMs?: number }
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
  pin: boolean,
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
  const gestureEpoch = useRef(0)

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
      if (samplerRef.current) return samplerRef.current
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

  function cancelGesture() {
    gestureEpoch.current++
    pointersRef.current.clear()
    gestureRef.current = undefined
    cancelDragAudio(dragRef.current)
    dragRef.current = undefined
  }

  useEffect(() => { cancelGesture() }, [tool])

  useEffect(() => {
    const stop = () => {
      cancelGesture()
      samplerRef.current?.stopAll()
    }
    const stopOnHide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', stopOnHide)
    return () => {
      document.removeEventListener('visibilitychange', stopOnHide)
      stop()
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
      if (!replay.band && Math.abs(x - rx) <= 18) return replay.id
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
      gestureEpoch.current++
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

    const replayToStop = tool === 'slice' ? hitTestReplay(x, bounds, nowMs) : undefined
    const boxHit = tool === 'box' ? hitTestLoop(x, y, bounds, nowMs) : undefined
    const box = boxHit && {
      loopId: boxHit.loop.id,
      anchorMs: boxHit.kind === 'edge-start' ? boxHit.loop.endMs
        : boxHit.kind === 'edge-end' ? boxHit.loop.startMs : undefined,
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
      replayToStop,
      box,
    }
    dragRef.current = drag
    const epoch = ++gestureEpoch.current
    const existing = samplerRef.current?.currentTimeline
    const existingStartMs = existing ? existing.capturedAtMs - (existing.samples.length / existing.sampleRate) * 1000 : Infinity
    const needsOlder = drag.downTimeMs < existingStartMs + 250
    const shouldRefresh = !existing || needsOlder || nowMs - lastCaptureAt.current > 900

    void (async () => {
      const sampler = await ensureSampler()
      if (!sampler || epoch !== gestureEpoch.current) return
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
      if (!sampler.currentTimeline || epoch !== gestureEpoch.current) return
      const stillDown = dragRef.current === drag
      const band = drag.tool === 'brush' ? brushBandFor(drag.downMidi) : undefined
      if (drag.moved) {
        if (drag.pendingBox) commitBox(sampler, drag, performance.now())
        if (stillDown && drag.tool !== 'box' && !drag.scrubbing) {
          drag.scrubbing = true
          sampler.scrubAt(drag.currentTimeMs, 1, performance.now(), drag.voiceId,
            band && brushBandFor(drag.currentMidi))
        }
        return
      }
      if (!stillDown && drag.tool === 'brush') return
      if (drag.replayToStop === undefined && !drag.box) {
        sampler.playReplay(drag.downTimeMs - 70, performance.now(), drag.voiceId, 1.65, band)
      }
      if (!stillDown) return
      const delay = band ? brushHoldDelayMs : sliceHoldDelayMs
      drag.holdTimer = window.setTimeout(() => {
        drag.holdTimer = undefined
        if (dragRef.current !== drag || drag.moved || drag.scrubbing) return
        const loop = sampler.startHoldLoop(drag.downTimeMs - 150, drag.downTimeMs + 260,
          performance.now(), drag.voiceId, band)
        if (!loop) return
        drag.holdLooping = true
        sampler.stopReplay(drag.voiceId)
      }, Math.max(0, delay - (performance.now() - drag.downAtMs)))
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
    const slop = drag.holdLooping ? 16 : 12
    if (!drag.moved && Math.hypot(x - drag.downX, y - drag.downY) >= slop) {
      drag.moved = true
      if (drag.tool === 'box') {
        cancelDragAudio(drag)
        drag.holdLooping = false
      }
    }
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
    if (cancelled) {
      gestureEpoch.current++
      cancelDragAudio(drag)
      return
    }
    const nowMs = performance.now()
    if (drag.tool === 'box' && drag.moved) {
      if (sampler?.currentTimeline) commitBox(sampler, drag, nowMs)
      else drag.pendingBox = true
      return
    }
    if (!sampler) return

    if (!drag.moved && !drag.holdLooping) {
      if (drag.replayToStop !== undefined) sampler.stopReplay(drag.replayToStop)
      if (drag.box) sampler.removeLoop(drag.box.loopId)
    }
    if (drag.tool !== 'brush') {
      const quickTap = !drag.moved && !drag.scrubbing && !drag.holdLooping
      if (quickTap) return // Let the short excerpt finish playing cleanly!
      sampler.stopReplay(drag.voiceId)
      sampler.stopHoldLoop(drag.voiceId)
      if (pin && drag.tool === 'slice' && drag.holdLooping && sampler.currentTimeline) {
        sampler.addLoop(drag.downTimeMs - 140, drag.downTimeMs + 280, nowMs)
      }
      return
    }

    // Pin turns a stationary brush gesture into a persistent loop.
    sampler.stopReplay(drag.voiceId)
    sampler.stopHoldLoop(drag.voiceId)
    if (pin && !drag.scrubbing && sampler.currentTimeline) {
      sampler.addLoop(drag.downTimeMs - 160, drag.downTimeMs + 240, nowMs, brushBandFor(drag.downMidi))
    }
  }

  function commitBox(sampler: LiveSampler, drag: DragState, nowMs: number) {
    if (drag.box?.anchorMs !== undefined) {
      sampler.updateLoop(drag.box.loopId, drag.box.anchorMs, drag.currentTimeMs, nowMs)
    } else {
      sampler.addLoop(drag.downTimeMs, drag.currentTimeMs, nowMs, bandForDrag(drag))
    }
  }

  function drawState(nowMs: number): SamplerDrawState {
    const state = samplerRef.current?.activeState(nowMs) ?? { replayTimesMs: [], activeReplays: [], holdLoops: [], loops: [] }
    const drag = dragRef.current
    const activeBrush = drag && drag.tool === 'brush'
      ? { timeMs: drag.moved ? drag.currentTimeMs : drag.downTimeMs, midi: drag.currentMidi, radiusSemitones: brushRadiusSemitones }
      : undefined
    return {
      // Strictly separate tool visuals: only full-spectrum Slice replays/scrubs/holdLoops draw vertical slice columns!
      replayTimesMs: state.activeReplays.filter(r => !r.band).map(r => r.timeMs),
      scrubTimesMs: drag?.tool === 'slice' && drag.scrubbing ? [drag.currentTimeMs] : [],
      brushSpot: activeBrush,
      selections: drag && drag.tool === 'box' && drag.moved
        ? [{
          startMs: Math.min(drag.box?.anchorMs ?? drag.downTimeMs, drag.currentTimeMs),
          endMs: Math.max(drag.box?.anchorMs ?? drag.downTimeMs, drag.currentTimeMs),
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
      cancelGesture()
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
