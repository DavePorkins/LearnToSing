import { monoPcm } from '../audio/clipPlayer'
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { LiveSampler, liveScrubPumpMs, liveScrubRadiusMs, maxPinnedLoopMs, sampleBandCutoffs } from '../audio/liveSampler'
import type { FrequencyBand } from '../audio/liveSampler'
import { hzToMidi } from '../audio/pitchMath'
import type { PitchView } from './pitchView'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'

export function loopChipPosition(left: number, top: number, index: number, zen: boolean) {
  return { x: left + (zen ? 14 : 8), y: top + (zen ? 64 : 8) + index * 28 }
}

export interface LiveSamplePlot extends LivePlot {
  viewEndMs: number
  durationMs: number
  live: boolean
}

export function sampleTimeAtX(x: number, bounds: LiveSamplePlot) {
  const ratio = Math.max(0, Math.min(1, (bounds.tip - x) / Math.max(1, bounds.tip - bounds.left)))
  return bounds.viewEndMs - ratio * bounds.durationMs
}

export function heldSliceTime(x: number, previous: number, bounds: LiveSamplePlot | undefined) {
  if (!bounds?.live) return previous
  // Leave enough headroom to read a complete grain from the worklet at the live edge.
  return Math.min(sampleTimeAtX(x, bounds), bounds.viewEndMs - 2 * liveScrubRadiusMs)
}

export function sampleWindow(a: number, b: number) {
  const startMs = Math.min(a, b)
  return { startMs, endMs: Math.min(startMs + maxPinnedLoopMs, Math.max(a, b)) }
}

export function clipCursor(start: number, elapsed: number, durationMs: number) {
  return Math.min(durationMs, Math.max(0, start + Math.max(0, elapsed)))
}

export type SampleTool = 'slice' | 'brush' | 'box'

interface DragState {
  pointerId: number
  voiceId: number
  tool: SampleTool
  boxViewEnd?: number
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
  holdPending?: boolean
  scrubTimer?: number
  soundingBand?: FrequencyBand
  capturePending?: boolean
  nextCaptureAt?: number
  motionRevision: number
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
const boxFallback = (midi: number): FrequencyBand => ({ lowMidi: midi - brushRadiusSemitones, highMidi: midi + brushRadiusSemitones })
const sliceHoldDelayMs = 100
const brushHold = { delayMs: 185, tailMs: 160 }
const dragSlop = 12
const previewLeadMs = 55
const previewDurationSec = 1.65
const snapshotMarginMs = 600

export function brushBand(midi: number, width: number, view: PitchView): FrequencyBand {
  const span = Math.min(width, view.max - view.min)
  const lowMidi = Math.max(view.min, Math.min(view.max - span, midi - span / 2))
  return { lowMidi, highMidi: lowMidi + span }
}

export function useLiveSampler(
  tool: SampleTool | undefined,
  plot: RefObject<LiveSamplePlot | undefined>,
  pitchRange: RefObject<PitchView>,
  studio: Studio,
  zenMode: boolean,
  snapMidi?: (x: number, rawMidi: number) => number,
  clip?: AudioBuffer,
) {
  const samplerRef = useRef<LiveSampler | undefined>(undefined)
  const [counts, setCounts] = useState({ replays: 0, loops: 0 })
  const dragRef = useRef<DragState | undefined>(undefined)
  const [width, setWidth] = useState(4)
  // Timers and pending captures must see changes from a second finger.
  const widthRef = useRef(width)
  const brushBandFor = (midi: number) => brushBand(midi, widthRef.current, pitchRange.current)
  const nextVoiceId = useRef(1)
  const captureRequest = useRef(0)
  const gestureEpoch = useRef(0)

  function cancelDragAudio(drag: DragState | undefined) {
    if (!drag) return
    if (drag.holdTimer !== undefined) {
      window.clearTimeout(drag.holdTimer)
      drag.holdTimer = undefined
    }
    window.clearInterval(drag.scrubTimer)
    drag.scrubTimer = undefined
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
      if (clip) sampler.loadTimeline(monoPcm(clip), clip.sampleRate, clip.duration * 1000)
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
    window.addEventListener('blur', stop)
    document.addEventListener('visibilitychange', stopOnHide)
    return () => {
      window.removeEventListener('blur', stop)
      document.removeEventListener('visibilitychange', stopOnHide)
      stop()
    }
  }, [])

  function midiFromY(x: number, y: number, bounds: LivePlot) {
    const range = pitchRange.current
    const frac = Math.max(0, Math.min(1, (bounds.bottom - y) / Math.max(1, bounds.bottom - bounds.top)))
    const raw = range.min + frac * (range.max - range.min)
    return tool !== 'brush' && snapMidi ? snapMidi(x, raw) : raw
  }

  function bandForDrag(drag: DragState): FrequencyBand {
    if (Math.abs(drag.currentY - drag.downY) < 16) {
      return boxFallback((drag.downMidi + drag.currentMidi) / 2)
    }
    const lo = Math.min(drag.downMidi, drag.currentMidi)
    const hi = Math.max(drag.downMidi, drag.currentMidi)
    if (hi - lo < 1.5) return boxFallback((lo + hi) / 2)
    return { lowMidi: lo, highMidi: hi }
  }

  function hitTestLoop(x: number, y: number, bounds: LiveSamplePlot, nowMs: number) {
    const sampler = samplerRef.current
    if (!sampler) return undefined
    const { durationMs, viewEndMs } = bounds
    const range = pitchRange.current
    const xFor = (time: number) => bounds.tip + ((time - viewEndMs) * (bounds.tip - bounds.left)) / durationMs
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

  function containsAudio(sampler: LiveSampler, startMs: number, endMs: number) {
    const timeline = sampler.currentTimeline
    if (!timeline) return false
    const start = timeline.capturedAtMs - timeline.samples.length * 1000 / timeline.sampleRate
    return startMs >= start && endMs <= timeline.capturedAtMs
  }

  async function loadSamplerFor(startMs: number, endMs: number, epoch: number) {
    const sampler = await ensureSampler()
    if (!sampler || epoch !== gestureEpoch.current) return undefined
    if (!clip && studio.mic === 'on' && !containsAudio(sampler, startMs, endMs)) {
      const request = ++captureRequest.current
      try {
        const snap = await studio.engine.snapshot(startMs - snapshotMarginMs, endMs + snapshotMarginMs)
        if (epoch !== gestureEpoch.current || request !== captureRequest.current) return undefined
        sampler.loadTimeline(snap.samples, snap.sampleRate, snap.capturedAtMs)
      } catch {
        // A paused or interrupted microphone can still replay a cached, overlapping interval.
      }
    }
    return epoch === gestureEpoch.current && sampler.currentTimeline ? sampler : undefined
  }

  function armHold(drag: DragState, delay: number) {
    if (drag.holdTimer !== undefined) window.clearTimeout(drag.holdTimer)
    drag.holdTimer = window.setTimeout(async () => {
      drag.holdTimer = undefined
      if (dragRef.current !== drag) return
      if (drag.tool === 'slice' || plot.current?.live || clip) {
        scrub(drag)
        return
      }
      const time = drag.currentTimeMs
      const revision = drag.motionRevision
      const start = time - previewLeadMs
      const end = time + brushHold.tailMs
      drag.holdPending = true
      const sampler = await loadSamplerFor(start, end, gestureEpoch.current)
      drag.holdPending = false
      if (!sampler || dragRef.current !== drag || revision !== drag.motionRevision) return
      const band = brushBandFor(drag.currentMidi)
      if (!sampler.startHoldLoop(start, end, performance.now(), drag.voiceId, band, time)) return
      window.clearInterval(drag.scrubTimer)
      drag.scrubTimer = undefined
      drag.holdLooping = true
      drag.scrubbing = false
      drag.soundingBand = band
      sampler.stopReplay(drag.voiceId)
    }, delay)
  }

  function pumpScrub(drag: DragState) {
    if (dragRef.current !== drag || !drag.scrubbing) return
    const timeForGrain = () => {
      if (clip && drag.tool === 'brush' && drag.moved) return drag.downTimeMs
      if (clip) return clipCursor(drag.downTimeMs, performance.now() - drag.downAtMs, clip.duration * 1000)
      return heldSliceTime(drag.auditionX, drag.currentTimeMs, plot.current)
    }
    const play = (sampler: LiveSampler) => {
      if (dragRef.current !== drag || !drag.scrubbing) return
      if (drag.tool === 'brush' && plot.current)
        drag.currentMidi = midiFromY(drag.auditionX, drag.auditionY, plot.current)
      const band = drag.tool === 'brush' ? brushBandFor(drag.currentMidi) : undefined
      const time = timeForGrain()
      if (sampler.scrubAt(time, 1, drag.voiceId, band)) {
        drag.soundingBand = band
        drag.currentTimeMs = time
      }
    }
    const time = timeForGrain()
    const start = time - liveScrubRadiusMs
    const end = time + liveScrubRadiusMs
    const sampler = samplerRef.current
    const now = performance.now()
    if (clip && time >= clip.duration * 1000) {
      window.clearInterval(drag.scrubTimer)
      drag.scrubbing = false
      sampler?.stopScrub(drag.voiceId)
      return
    }
    const covered = sampler && containsAudio(sampler, start, end)
    if (sampler && (covered || clip || !plot.current?.live)) play(sampler)
    // Fetch before the current window runs out, without replaying its clipped tail.
    const ahead = plot.current?.live ? liveScrubRadiusMs : 0
    if (!clip && studio.mic === 'on' && !drag.capturePending && !drag.holdPending && now >= (drag.nextCaptureAt ?? 0)
      && (!sampler || !containsAudio(sampler, start, end + ahead))) {
      drag.nextCaptureAt = now + 36
      drag.capturePending = true
      void loadSamplerFor(start, end + ahead, gestureEpoch.current).then(ready => {
        drag.capturePending = false
        if (ready) play(ready)
      })
    }
  }

  function scrub(drag: DragState) {
    if (!drag.scrubbing) {
      drag.scrubbing = true
      drag.holdLooping = false
      samplerRef.current?.stopReplay(drag.voiceId)
      samplerRef.current?.stopHoldLoop(drag.voiceId)
      drag.scrubTimer = window.setInterval(() => pumpScrub(drag), liveScrubPumpMs)
    }
    pumpScrub(drag)
    if (drag.tool === 'brush' && !plot.current?.live && !clip) armHold(drag, brushHold.delayMs)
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

    const downTimeMs = sampleTimeAtX(x, bounds)
    if (clip && (downTimeMs < 0 || downTimeMs > clip.duration * 1000)) return true
    samplerRef.current?.stopReplay()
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
      boxViewEnd: dragTool === 'box' ? bounds.viewEndMs : undefined,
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
      motionRevision: 0,
      box,
    }
    dragRef.current = drag
    const epoch = ++gestureEpoch.current
    if (dragTool === 'box') {
      void ensureSampler()
      return true
    }
    // Start following the moving window even if the first snapshot is empty.
    if (bounds.live && !clip) armHold(drag, dragTool === 'brush' ? brushHold.delayMs : sliceHoldDelayMs)
    void (async () => {
      const start = downTimeMs - previewLeadMs
      const sampler = await loadSamplerFor(start, start + previewDurationSec * 1000, epoch)
      if (!sampler) return
      const stillDown = dragRef.current === drag
      const band = drag.tool === 'brush' ? brushBandFor(drag.downMidi) : undefined
      if (drag.moved) {
        if (stillDown && !drag.scrubbing) scrub(drag)
        return
      }
      if (drag.scrubbing) return
      const now = performance.now()
      const delay = band ? brushHold.delayMs : sliceHoldDelayMs
      const elapsed = now - drag.downAtMs
      if (stillDown && elapsed >= delay) {
        armHold(drag, 0)
      } else {
        sampler.playReplay(start, now, drag.voiceId, previewDurationSec, band)
        drag.soundingBand = band
        if (stillDown) armHold(drag, delay - elapsed)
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
    const dx = x - drag.auditionX
    const dy = y - drag.auditionY
    const distance = drag.tool === 'slice' ? Math.abs(x - drag.downX) : Math.hypot(x - drag.downX, y - drag.downY)
    drag.moved ||= distance >= (drag.tool === 'brush' ? 0.25 : dragSlop)
    if (drag.tool !== 'box') {
      const displacement = drag.tool === 'slice' ? Math.abs(dx) : Math.hypot(dx, dy)
      if (!drag.moved || displacement < (drag.tool === 'brush' ? 0.25 : drag.holdLooping ? 6 : 0.75)) return
    }
    if (drag.moved && drag.tool === 'box' && drag.box?.anchorMs === undefined) drag.box = undefined
    const nextTime = sampleTimeAtX(x, drag.boxViewEnd === undefined ? bounds : { ...bounds, viewEndMs: drag.boxViewEnd })
    drag.currentTimeMs = clip ? Math.max(0, Math.min(clip.duration * 1000, nextTime)) : nextTime
    if (clip) {
      drag.downTimeMs = drag.tool === 'box' ? drag.downTimeMs : drag.currentTimeMs
      drag.downAtMs = performance.now()
    }
    drag.currentMidi = midiFromY(x, y, bounds)
    drag.currentY = y
    drag.lastX = x
    drag.auditionX = x
    drag.auditionY = y
    drag.motionRevision++

    if (drag.tool !== 'box') scrub(drag)
  }

  function up(event: PointerEvent<HTMLCanvasElement>, cancelled = false) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!cancelled && drag.tool === 'box') move(event)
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
        const from = drag.box?.anchorMs ?? drag.downTimeMs
        const { startMs: start, endMs: end } = sampleWindow(from, drag.currentTimeMs)
        if (sampler && containsAudio(sampler, start, end)) commit(sampler)
        else {
          const epoch = gestureEpoch.current
          void loadSamplerFor(start, end, epoch).then(ready => {
            if (ready && epoch === gestureEpoch.current) commit(ready)
          })
        }
      }
      return
    }

    if (!drag.moved && !drag.scrubbing && !drag.holdLooping && !drag.holdPending) return
    gestureEpoch.current++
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
      const rate = samplerRef.current?.outputRate ?? 48000
      const { lowHz, highHz } = sampleBandCutoffs(band, rate)
      brushSpot = { timeMs: drag.currentTimeMs,
        midi: (band.lowMidi + band.highMidi) / 2, band: { lowMidi: hzToMidi(lowHz), highMidi: hzToMidi(highHz) } }
    }
    return {
      replayTimesMs: tool !== 'slice' ? [] : [...state.activeReplays.filter(r => !r.band).map(r => r.timeMs),
        ...state.holdLoops.filter(l => !l.band).map(l => l.playheadMs)],
      scrubTimesMs: tool === 'slice' && drag?.tool === 'slice' && drag.scrubbing ? [drag.currentTimeMs] : [],
      brushSpot,
      selections: drag && isBoxSelection(drag)
        ? [{
          ...sampleWindow(drag.box?.anchorMs ?? drag.downTimeMs, drag.currentTimeMs),
          band: drag.box ? drag.box.band : bandForDrag(drag),
        }]
        : [],
      loops: state.loops,
    }
  }

  return {
    brush: {
      width,
      change(value: number) {
        widthRef.current = value
        setWidth(value)
        const drag = dragRef.current
        if (drag?.tool !== 'brush') return
        drag.motionRevision++
        scrub(drag)
      },
    },
    drawState,
    boxEnd: () => dragRef.current?.boxViewEnd,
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
