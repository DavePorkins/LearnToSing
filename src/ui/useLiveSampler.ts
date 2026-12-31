import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { LiveSampler, sampleBandCutoffs } from '../audio/liveSampler'
import type { FrequencyBand } from '../audio/liveSampler'
import { hzToMidi } from '../audio/pitchMath'
import type { PitchView } from './pitchView'
import { historyViewport, maxHistorySec } from './spectrogram'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'

export function loopChipPosition(left: number, top: number, index: number, zen: boolean) {
  return { x: left + (zen ? 14 : 8), y: top + (zen ? 64 : 8) + index * 28 }
}

export type SampleTool = 'slice' | 'brush' | 'box'

interface DragState {
  pointerId: number
  voiceId: number
  tool: SampleTool
  downAtMs: number
  downX: number
  downY: number
  lastX: number
  auditionX: number
  auditionY: number
  downTimeMs: number
  currentTimeMs: number
  downMidi: number
  currentMidi: number
  currentY: number
  moved: boolean
  scrubbing: boolean
  holdLooping: boolean
  holdTimer?: number
  soundingBand?: FrequencyBand
  box?: { loopId: number; anchorMs?: number; band?: FrequencyBand }
}

export interface SamplerDrawState {
  replayTimesMs: number[]
  scrubTimesMs: number[]
  brushSpot?: { timeMs: number; midi: number; band: FrequencyBand }
  selections: Array<{ startMs: number; endMs: number; band?: FrequencyBand }>
  loops: Array<{ id: number; startMs: number; endMs: number; playheadMs: number; band?: FrequencyBand }>
}

const brushRadiusSemitones = 2.0
const brushBandFor = (midi: number): FrequencyBand => ({ lowMidi: midi - brushRadiusSemitones, highMidi: midi + brushRadiusSemitones })
const sliceHoldDelayMs = 220
const brushHoldDelayMs = 175
const dragSlop = 12

export function useLiveSampler(
  tool: SampleTool | undefined,
  plot: RefObject<LivePlot | undefined>,
  pitchRange: RefObject<PitchView>,
  studio: Studio,
  frozenEndMsRef: RefObject<number | undefined>,
  earliestMsRef: RefObject<number | undefined>,
  latestMsRef: RefObject<number | undefined>,
  zenMode: boolean,
  snapMidi?: (x: number, rawMidi: number) => number,
) {
  const samplerRef = useRef<LiveSampler | undefined>(undefined)
  const [counts, setCounts] = useState({ replays: 0, loops: 0 })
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
    cancelDragAudio(dragRef.current)
    dragRef.current = undefined
  }

  useEffect(() => {
    cancelGesture()
    samplerRef.current?.stopReplay()
    samplerRef.current?.stopHoldLoop()
  }, [tool])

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
    const liveEdge = studio.mic === 'on' ? nowMs : latestMsRef.current ?? nowMs
    return historyViewport(liveEdge, earliestMsRef.current, studio.timeSpanSec * 1000, frozenEndMsRef.current).end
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

  function hitTestLoop(x: number, y: number, bounds: LivePlot, nowMs: number) {
    const sampler = samplerRef.current
    if (!sampler) return undefined
    const durationMs = studio.timeSpanSec * 1000
    const viewEnd = viewEndAt(nowMs)
    const range = pitchRange.current
    const xFor = (time: number) => bounds.tip + ((time - viewEnd) * (bounds.tip - bounds.left)) / durationMs
    const yFor = (midi: number) => bounds.bottom - ((midi - range.min) / Math.max(1, range.max - range.min)) * (bounds.bottom - bounds.top)
    const { loops } = sampler.activeState(nowMs)
    const offscreen = loops.filter(loop => xFor(loop.endMs) < bounds.left + 8)
    for (const [index, loop] of offscreen.entries()) {
      const chip = loopChipPosition(bounds.left, bounds.top, index, zenMode)
      if (x >= chip.x && x <= chip.x + 56 && y >= chip.y && y <= chip.y + 24) {
        return { kind: 'delete' as const, loop }
      }
    }
    // Boxes are drawn in order, so the topmost overlapping box gets the tap.
    for (let i = loops.length - 1; i >= 0; i--) {
      const loop = loops[i]
      const x1 = xFor(loop.startMs)
      const x2 = xFor(loop.endMs)
      if (x2 < bounds.left + 8) continue
      const vis1 = Math.max(bounds.left, x1)
      const vis2 = Math.min(bounds.tip, x2)
      const yTop = loop.band ? Math.max(bounds.top, yFor(loop.band.highMidi)) : bounds.top
      const yBot = loop.band ? Math.min(bounds.bottom, yFor(loop.band.lowMidi)) : bounds.bottom
      if (vis2 <= vis1 || yBot <= yTop || y < yTop - 8 || y > yBot + 8) continue
      const width = vis2 - vis1
      if (width >= 28 && Math.abs(x - x1) <= 8) return { kind: 'edge-start' as const, loop }
      if (width >= 28 && Math.abs(x - x2) <= 8) return { kind: 'edge-end' as const, loop }
      if (x >= vis1 - 8 && x <= vis2 + 8) return { kind: 'delete' as const, loop }
    }
    return undefined
  }

  async function loadSamplerFor(timeMs: number, epoch: number) {
    const sampler = await ensureSampler()
    if (!sampler || epoch !== gestureEpoch.current) return undefined
    const now = performance.now()
    const timeline = sampler.currentTimeline
    const start = timeline ? timeline.capturedAtMs - (timeline.samples.length / timeline.sampleRate) * 1000 : Infinity
    if (studio.mic === 'on' && (!timeline || timeMs < start + 250 || now - lastCaptureAt.current > 900)) {
      lastCaptureAt.current = now
      const backSec = Math.max(35, (now - timeMs) / 1000 + studio.timeSpanSec + 15)
      try {
        const snap = await studio.engine.snapshot(Math.min(maxHistorySec, Math.ceil(backSec)))
        if (epoch !== gestureEpoch.current) return undefined
        sampler.loadTimeline(snap.samples, snap.sampleRate, performance.now())
      } catch {
        // Keep the existing timeline if the microphone paused.
      }
    }
    return epoch === gestureEpoch.current && sampler.currentTimeline ? sampler : undefined
  }

  function armHold(sampler: LiveSampler, drag: DragState, delay: number) {
    if (drag.holdTimer !== undefined) window.clearTimeout(drag.holdTimer)
    drag.holdTimer = window.setTimeout(() => {
      drag.holdTimer = undefined
      if (dragRef.current !== drag) return
      const time = drag.moved ? drag.currentTimeMs : drag.downTimeMs
      const band = drag.tool === 'brush' ? brushBandFor(drag.currentMidi) : undefined
      if (!sampler.startHoldLoop(time - 150, time + 260, performance.now(), drag.voiceId, band)) return
      drag.holdLooping = true
      drag.scrubbing = false
      drag.soundingBand = band
      sampler.stopReplay(drag.voiceId)
    }, delay)
  }

  function scrub(sampler: LiveSampler, drag: DragState, now: number) {
    drag.auditionX = drag.lastX
    drag.auditionY = drag.currentY
    if (!drag.scrubbing) {
      drag.scrubbing = true
      drag.holdLooping = false
      sampler.stopReplay(drag.voiceId)
      sampler.stopHoldLoop(drag.voiceId)
    }
    const band = drag.tool === 'brush' ? brushBandFor(drag.currentMidi) : undefined
    // Moving left auditions earlier material without reversing the waveform.
    if (sampler.scrubAt(drag.currentTimeMs, 1, now, drag.voiceId, band)) drag.soundingBand = band
    armHold(sampler, drag, drag.tool === 'brush' ? brushHoldDelayMs : sliceHoldDelayMs)
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || dragRef.current) return false
    const bounds = plot.current
    if (!bounds) return false
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (x < bounds.left || x > bounds.tip || y < bounds.top || y > bounds.bottom) return false

    const nowMs = performance.now()
    const boxHit = hitTestLoop(x, y, bounds, nowMs)
    const dragTool = boxHit ? 'box' : tool
    if (!dragTool) return false
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)

    const downTimeMs = timeFromX(x, bounds, nowMs)
    const downMidi = midiFromY(x, y, bounds)
    const box = boxHit && {
      loopId: boxHit.loop.id,
      band: boxHit.loop.band,
      anchorMs: tool !== 'box' ? undefined : boxHit.kind === 'edge-start' ? boxHit.loop.endMs
        : boxHit.kind === 'edge-end' ? boxHit.loop.startMs : undefined,
    }

    const drag: DragState = {
      pointerId: event.pointerId,
      voiceId: nextVoiceId.current++,
      tool: dragTool,
      downAtMs: nowMs,
      downX: x,
      downY: y,
      lastX: x,
      auditionX: x,
      auditionY: y,
      downTimeMs,
      currentTimeMs: downTimeMs,
      downMidi,
      currentMidi: downMidi,
      currentY: y,
      moved: false,
      scrubbing: false,
      holdLooping: false,
      box,
    }
    dragRef.current = drag
    const epoch = ++gestureEpoch.current
    if (dragTool === 'box') return true
    void (async () => {
      const sampler = await loadSamplerFor(drag.downTimeMs, epoch)
      if (!sampler) return
      const stillDown = dragRef.current === drag
      const band = drag.tool === 'brush' ? brushBandFor(drag.downMidi) : undefined
      if (drag.moved) {
        if (stillDown && !drag.scrubbing) scrub(sampler, drag, performance.now())
        return
      }
      if (!stillDown && drag.tool === 'brush') return
      const now = performance.now()
      const delay = band ? brushHoldDelayMs : sliceHoldDelayMs
      const elapsed = now - drag.downAtMs
      if (stillDown && elapsed >= delay) {
        armHold(sampler, drag, 0)
      } else {
        sampler.playReplay(drag.downTimeMs - 150, now, drag.voiceId, 1.65, band)
        drag.soundingBand = band
        if (stillDown) armHold(sampler, drag, delay - elapsed)
      }
    })()
    return true
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = plot.current
    const drag = dragRef.current
    if (!bounds || !drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(bounds.left, Math.min(bounds.tip, event.clientX - rect.left))
    const y = Math.max(bounds.top, Math.min(bounds.bottom, event.clientY - rect.top))
    const displacement = Math.hypot(x - drag.auditionX, y - drag.auditionY)
    const slop = drag.holdLooping ? 16 : dragSlop
    if (!drag.moved && Math.hypot(x - drag.downX, y - drag.downY) >= slop) {
      drag.moved = true
    }
    const nowMs = performance.now()
    drag.currentTimeMs = timeFromX(x, bounds, nowMs)
    drag.currentMidi = midiFromY(x, y, bounds)
    drag.currentY = y
    drag.lastX = x

    if (drag.tool !== 'box' && drag.moved && displacement >= (drag.holdLooping ? 6 : 0.75)) {
      const sampler = samplerRef.current
      if (sampler?.currentTimeline) scrub(sampler, drag, nowMs)
    }
  }

  function up(event: PointerEvent<HTMLCanvasElement>, cancelled = false) {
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
    if (drag.tool === 'box') {
      const rect = event.currentTarget.getBoundingClientRect()
      const tapped = !drag.moved && Math.hypot(event.clientX - rect.left - drag.downX, event.clientY - rect.top - drag.downY) < dragSlop
      if (tapped && drag.box) sampler?.removeLoop(drag.box.loopId)
      else if (isBoxSelection(drag)) {
        const commit = (ready: LiveSampler) => {
          const now = performance.now()
          if (drag.box?.anchorMs !== undefined) {
            ready.updateLoop(drag.box.loopId, drag.box.anchorMs, drag.currentTimeMs, now)
          } else {
            ready.addLoop(drag.downTimeMs, drag.currentTimeMs, now, bandForDrag(drag))
          }
        }
        const start = Math.min(drag.downTimeMs, drag.currentTimeMs)
        const timeline = sampler?.currentTimeline
        const hasRange = timeline && start >= timeline.capturedAtMs - timeline.samples.length * 1000 / timeline.sampleRate
          && Math.max(drag.downTimeMs, drag.currentTimeMs) <= timeline.capturedAtMs
        if (sampler && hasRange) commit(sampler)
        else {
          const epoch = gestureEpoch.current
          void loadSamplerFor(start, epoch).then(ready => {
            if (ready && epoch === gestureEpoch.current) commit(ready)
          })
        }
      }
      return
    }

    if (drag.tool === 'slice' && !drag.moved && !drag.holdLooping) return
    cancelDragAudio(drag)
  }

  function isBoxSelection(drag: DragState) {
    return drag.tool === 'box' && Math.abs(drag.lastX - drag.downX) >= dragSlop
      && (!drag.box || drag.box.anchorMs !== undefined)
  }

  function drawState(nowMs: number): SamplerDrawState {
    const state = samplerRef.current?.activeState(nowMs) ?? { activeReplays: [], holdLoops: [], loops: [] }
    const drag = dragRef.current
    let brushSpot: SamplerDrawState['brushSpot']
    if (tool === 'brush' && drag?.tool === 'brush') {
      const band = drag.soundingBand ?? brushBandFor(drag.currentMidi)
      const rate = samplerRef.current?.currentTimeline?.sampleRate ?? 48000
      const { lowHz, highHz } = sampleBandCutoffs(band, rate)
      brushSpot = { timeMs: drag.moved ? drag.currentTimeMs : drag.downTimeMs,
        midi: (band.lowMidi + band.highMidi) / 2, band: { lowMidi: hzToMidi(lowHz), highMidi: hzToMidi(highHz) } }
    }
    return {
      replayTimesMs: tool !== 'slice' ? [] : [...state.activeReplays.filter(r => !r.band).map(r => r.timeMs),
        ...state.holdLoops.filter(l => !l.band).map(l => l.playheadMs)],
      scrubTimesMs: tool === 'slice' && drag?.tool === 'slice' && drag.scrubbing ? [drag.currentTimeMs] : [],
      brushSpot,
      selections: drag && isBoxSelection(drag)
        ? [{
          startMs: Math.min(drag.box?.anchorMs ?? drag.downTimeMs, drag.currentTimeMs),
          endMs: Math.max(drag.box?.anchorMs ?? drag.downTimeMs, drag.currentTimeMs),
          band: drag.box ? drag.box.band : bandForDrag(drag),
        }]
        : [],
      loops: state.loops,
    }
  }

  return {
    drawState,
    activeCount: counts.loops,
    cancelGesture,
    contains: (event: PointerEvent<HTMLCanvasElement>) => dragRef.current?.pointerId === event.pointerId,
    stopAll: () => {
      cancelGesture()
      samplerRef.current?.stopAll()
    },
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => up(e, false),
      onPointerCancel: (e: PointerEvent<HTMLCanvasElement>) => up(e, true),
    },
  }
}
