import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { micFftSize } from '../audio/audioEngine'
import { LiveBpmDetector } from '../audio/bpmDetector'
import type { DiatonicChord } from '../audio/chords'
import { maxObservedGapMs } from '../audio/fundamentalTracks'
import { formatMicrotonalNote, tuningStepsInRange } from '../audio/microtonal'
import { vocalFryThreshold } from '../audio/mpm'
import { musicHoldMs as musicBridgeMs, MusicMelodyTracker } from '../audio/musicMelody'
import type { MusicMelodyFrame } from '../audio/musicMelody'
import { centsBetween, isNoteInScale, midiToHz, octaveEquivalentCents, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import { laserColors, themes } from './themes'
import { timbres } from '../audio/synth'
import { CanvasControls } from './CanvasControls'
import { BoxToolIcon, BrushToolIcon, MagnetIcon, SliceToolIcon, TimbreIcon } from './TimbreIcon'
import { VoiceAnalysisOverlay } from './VoiceAnalysisOverlay'
import { useTimeRail } from './useTimeRail'
import {
  axisLabels, clampPitchView, followPitch, fullPitchView, guideHeight,
  pitchRange, targetHeight, zoomPitchView,
} from './pitchView'
import type { PitchView, ZoomMode } from './pitchView'
import { LiveSpectrogram, maxHistorySec } from './spectrogram'
import { usePitchRail } from './usePitchRail'
import { SynthTrace } from './synthTrace'
import { useLiveSampler } from './useLiveSampler'
import type { SampleTool } from './useLiveSampler'
import { useSynthPad } from './useSynthPad'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'
import { voiceBridgeMs as bridgeMs } from './useStudio'

const completionMs = 520
const chordSlotColors = ['#e04f7a', '#2f95d6', '#e69524', '#7b5cd6'] as const
const badgeHoldMs = 110

class MusicHistory {
  // Full 75 s polyphonic trace history (3760 * 20 ms) so colored lines stay intact when scrolling back!
  private readonly frames = new Array<MusicMelodyFrame | undefined>(maxHistorySec * 50 + 10)
  private cursor = 0
  latest?: MusicMelodyFrame

  get length() { return this.frames.length }

  push(frame: MusicMelodyFrame) {
    this.latest = frame
    this.frames[this.cursor] = frame
    this.cursor = (this.cursor + 1) % this.length
  }

  at(index: number) {
    return this.frames[(this.cursor + index) % this.length]
  }

  clear() {
    this.frames.fill(undefined)
    this.latest = undefined
    this.cursor = 0
  }
}

export function PitchCanvas({
  onOctave, studio, reference, scale, octaveAware, visible, trainer, trainerStatus, onDetectedMidis, importStatus, onImport, pianoOpen, onTogglePiano, padBlocked, sampleTool, onSampleToolChange, padPin = false, onTogglePadPin, chordHighlights, pianoRange, zenMode = false, onExitZen,
}: {
  studio: Studio
  pianoOpen: boolean
  onTogglePiano: () => void
  padBlocked?: boolean
  sampleTool?: SampleTool
  onSampleToolChange?: (tool: SampleTool | undefined) => void
  padPin?: boolean
  onTogglePadPin?: () => void
  chordHighlights?: readonly DiatonicChord[]
  pianoRange?: { minMidi: number; maxMidi: number }
  zenMode?: boolean
  onExitZen?: () => void
  reference?: number
  scale: { rootMidi: number; kind: ScaleKind }
  octaveAware: boolean
  visible: boolean
  trainer?: { target?: number; progress: number; completion?: { midi: number; time: number }; listening: boolean }
  trainerStatus?: string
  onOctave: (octave: number) => void
  onDetectedMidis: (midis: readonly number[]) => void
  importStatus?: 'loading' | 'failed'
  onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const status = zenMode ? undefined : importStatus === 'loading' ? t.clipLoading : importStatus === 'failed' ? t.clipFailed : trainerStatus
  const { zoom } = studio
  const { layers } = studio
  const canvas = useRef<HTMLCanvasElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const plot = useRef<LivePlot | undefined>(undefined)
  const plotTop = useRef(50)
  const spectrogram = useRef<LiveSpectrogram>(null)
  const [bpmDetector] = useState(() => new LiveBpmDetector())
  const { setDetectedBpm } = studio
  const lastDetected = useRef<{ time: number; midis: readonly number[] }>({ time: -Infinity, midis: [] })
  const musicTracker = useRef<MusicMelodyTracker>(null)
  const musicHistory = useRef<MusicHistory>(null)
  const { engine, musicMode } = studio
  const polyphonic = (musicMode || studio.settings.analysisMode === 'polyphonic') && !trainer
  const showSpectrogram = zenMode || layers.spectrogram
  const showPitchTrace = !zenMode && (layers.pitchTrace || Boolean(trainer))
  useEffect(() => {
    if (!visible) return
    spectrogram.current = new LiveSpectrogram(engine)
    return () => { spectrogram.current = null }
  }, [engine, visible, musicMode])

  useEffect(() => {
    bpmDetector.reset()
    setDetectedBpm(undefined)
  }, [bpmDetector, studio.mic, visible])

  useEffect(() => {
    lastDetected.current = { time: -Infinity, midis: [] }
    onDetectedMidis([])
  }, [onDetectedMidis, studio.mic, visible, polyphonic])

  useEffect(() => {
    if (!polyphonic) {
      musicTracker.current?.reset()
      musicHistory.current?.clear()
      return
    }
    musicTracker.current ??= new MusicMelodyTracker()
    musicHistory.current ??= new MusicHistory()
    musicTracker.current.reset()
    musicHistory.current.clear()
  }, [polyphonic])

  useEffect(() => {
    if (studio.mic !== 'on') {
      musicTracker.current?.reset()
      musicHistory.current?.clear()
    }
  }, [studio.mic])

  const view = useRef({ center: 52, last: 0, progress: 0, target: reference, mode: zoom })
  const pitchView = useRef(zoom === 'manual' ? studio.manualPitchView : fullPitchView)
  const trace = useRef(new SynthTrace())
  const stableBadge = useRef<{ text: string; until: number }>({ text: '', until: 0 })
  const smoothBrightness = useRef(0.5)
  const smoothPianoRange = useRef<{ minMidi: number; maxMidi: number } | undefined>(undefined)
  const padLabelY = useRef(new Map<number, number>())
  const padTuneGlow = useRef(new Map<number, number>())

  function adjustPitch(range: PitchView) {
    pitchView.current = range
    studio.setManualPitchView(range)
    // An intentional rail gesture must not be undone by automatic tracking.
    if (zoom !== 'manual') studio.setZoom('manual')
  }

  const [pianoSnap, setPianoSnap] = useState(false)
  const [oudGuides, setOudGuides] = useState(false)
  const [zenBrushMenu, setZenBrushMenu] = useState(false)
  const [frozenEndMs, setFrozenEndMs] = useState<number | undefined>(undefined)
  const frozenEndRef = useRef<number | undefined>(undefined)
  const earliestMsRef = useRef<number | undefined>(undefined)
  frozenEndRef.current = frozenEndMs
  const enabled = visible && !padBlocked
  const sampleMode = sampleTool !== undefined
  const showOudGuides = !sampleMode && studio.settings.timbre === 'oud'
  const setSampleTool = (tool: SampleTool | undefined) => onSampleToolChange?.(tool)
  const snapToTrace = (x: number, rawMidi: number) => {
    const bounds = plot.current
    if (!bounds) return Math.round(rawMidi)
    const range = pitchView.current
    const nowMs = performance.now()
    const durationMs = studio.timeSpanSec * 1000
    const viewEnd = frozenEndRef.current ?? nowMs
    const plotW = Math.max(1, bounds.tip - bounds.left)
    const plotH = Math.max(1, bounds.bottom - bounds.top)
    const pxPerSemitone = plotH / Math.max(0.5, range.max - range.min)
    const pxPerMs = plotW / Math.max(100, durationMs)
    // Scale snap capture strictly to ~30 CSS px around the fingertip (never jumps across screen when zoomed in!).
    const maxSemiDist = Math.min(2.2, Math.max(0.35, 30 / pxPerSemitone))
    const maxTimeMs = Math.min(180, Math.max(45, 34 / pxPerMs))
    const ratio = Math.max(0, Math.min(1, (bounds.tip - x) / plotW))
    const touchTimeMs = viewEnd - ratio * durationMs
    let bestMidi: number | undefined
    let bestDist = maxSemiDist
    if (polyphonic && musicHistory.current) {
      const mHist = musicHistory.current
      for (let i = mHist.length - 1; i >= 0; i--) {
        const frame = mHist.at(i)
        if (!frame) continue
        if (frame.time < touchTimeMs - maxTimeMs) break
        if (Math.abs(frame.time - touchTimeMs) > maxTimeMs) continue
        for (const tone of frame.tracks) {
          const dist = Math.abs(tone.midi - rawMidi)
          if (dist < bestDist) {
            bestDist = dist
            bestMidi = Math.round(tone.midi)
          }
        }
      }
    } else {
      const h = studio.history
      for (let i = h.length - 1; i >= 0; i--) {
        const frame = h.at(i)
        if (!frame) continue
        if (frame.time < touchTimeMs - maxTimeMs) break
        if (Math.abs(frame.time - touchTimeMs) > maxTimeMs || frame.breakTrace || frame.frequency <= 0) continue
        const dist = Math.abs(frame.midi - rawMidi)
        if (dist < bestDist) {
          bestDist = dist
          bestMidi = Math.round(frame.midi)
        }
      }
    }
    return bestMidi ?? rawMidi
  }
  const activeSnap = pianoSnap ? snapToTrace : undefined
  const pad = useSynthPad(enabled && !sampleMode, plot, pitchView, studio.getSynth, padPin, activeSnap, studio.settings.timbre)
  const sampler = useLiveSampler(enabled ? sampleTool : undefined, plot, pitchView, adjustPitch, studio.setTimeSpanSec,
    studio, padPin, frozenEndRef, setFrozenEndMs, earliestMsRef, activeSnap)
  const totalClearCount = sampler.activeCount + pad.pinnedCount
  const clearAllActive = () => {
    sampler.stopAll()
    pad.clearPinned()
  }
  useEffect(() => {
    if (!zenMode) {
      setZenBrushMenu(false)
      return
    }
    setPianoSnap(false)
    setZenBrushMenu(false)
    pad.clearPinned()
    sampler.stopAll()
  }, [zenMode])
  const rail = usePitchRail(canvas, plot, pitchView, adjustPitch, studio.setTimeSpanSec, enabled, onOctave,
    zenMode ? 64 : 44, pianoOpen)
  // Bottom timeline bar is ALWAYS scrollable through actual recorded history (never into empty void!).
  const timeRail = useTimeRail(plot, studio.timeSpanSec, studio.setTimeSpanSec, enabled,
    true, frozenEndMs, setFrozenEndMs, earliestMsRef, zenMode ? 64 : 42)

  const drawFrame = useEffectEvent((context: CanvasRenderingContext2D, width: number, height: number, now: number) => {
    const { copy, history, settings, resolvedMode } = studio
    const isMusic = polyphonic
    const theme = themes[settings.palette][resolvedMode]
    const colors = laserColors[settings.palette][resolvedMode]
    context.clearRect(0, 0, width, height)
    plot.current = undefined
    if (width < 64 || height < 80) return

    const spec = spectrogram.current?.update(now, resolvedMode, musicMode, showSpectrogram, settings.palette)
    earliestMsRef.current = spectrogram.current?.earliestMs
    if (spec && studio.mic === 'on') {
      const estimate = bpmDetector.pushSpectrum(spec.binsDb, spec.time, spec.sampleRate)
      if (estimate) {
        setDetectedBpm(estimate.locked ? Math.round(estimate.bpm) : undefined)
        if (estimate.locked) studio.followBpm(estimate.bpm)
      }
    }
    if (spec && isMusic && musicTracker.current && musicHistory.current) {
      musicHistory.current.push(musicTracker.current.analyze(spec.binsDb, spec.sampleRate, micFftSize, spec.time))
    }

    const left = zenMode ? 0 : 6
    const tip = zenMode ? width : width - 38
    const top = zenMode ? 0 : plotTop.current
    const bottom = zenMode ? height : height - (status ? 40 : 28)
    if (tip <= left || bottom <= top) return
    // In Zen Mode, map touch pitch 1:1 to the full edge-to-edge canvas (zero vertical offset!);
    // right/bottom edge zoom rails use generous 64 px edge thresholds directly against canvas size.
    plot.current = { left, tip, top, bottom }
    const duration = studio.timeSpanSec * 1000
    const frozen = frozenEndRef.current
    const earliest = earliestMsRef.current
    const oldestMs = earliest !== undefined ? Math.max(earliest, now - maxHistorySec * 1000) : now
    const minEnd = Math.min(now, oldestMs + duration)
    const viewEnd = frozen !== undefined ? Math.max(minEnd, Math.min(now, frozen)) : now
    const xFor = (time: number) => tip + (time - viewEnd) * (tip - left) / duration
    let first = history.length
    let firstMusic = musicHistory.current?.length ?? 0
    let lastVoice: { time: number; frequency: number; midi: number; visualMidi: number; brightness: number; stability: number; rms: number } | undefined
    let traceBreak = false
    let low = Infinity
    let high = -Infinity
    let liveFry = false
    let verifying = false

    if (isMusic && musicHistory.current) {
      const mHist = musicHistory.current
      // The tracker already handles missing observations. Never bridge its expiry twice.
      if (mHist.latest && mHist.latest.frequency > 0 && mHist.latest.time === mHist.latest.lastObservedMs && now - mHist.latest.lastObservedMs < maxObservedGapMs) {
        lastVoice = mHist.latest
      }
      for (let i = mHist.length - 1; i >= 0; i--) {
        const frame = mHist.at(i)
        if (!frame || frame.time < viewEnd - duration - musicBridgeMs) break
        firstMusic = i
        if (now - frame.time < 700) {
          for (const tone of frame.tracks) {
            low = Math.min(low, tone.visualMidi)
            high = Math.max(high, tone.visualMidi)
          }
        }
      }
    } else {
      for (let i = history.length - 1; i >= 0; i--) {
        const frame = history.at(i)
        if (!frame || frame.time < viewEnd - duration - bridgeMs) break
        first = i
        if (frame.breakTrace) traceBreak = true
        if (!traceBreak && !lastVoice && frame.voiceEvidence === 'verifying') verifying = true
        if (!frame.breakTrace && frame.frequency > 0) {
          if (!traceBreak) lastVoice ??= frame
          if (now - frame.time < 700) {
            low = Math.min(low, frame.visualMidi)
            high = Math.max(high, frame.visualMidi)
          }
        }
      }
      const latest = history.latest
      liveFry = Boolean(latest && !latest.isLikelyReference && latest.vocalFry >= vocalFryThreshold && now - latest.time < bridgeMs)
    }

    // A scheduled acoustic check spans the ramp, room decay and pitch window.
    const probeBridgeMs = 450
    const activeBridgeMs = isMusic ? maxObservedGapMs : verifying ? probeBridgeMs : bridgeMs
    const live = !liveFry && lastVoice && now - lastVoice.time < activeBridgeMs ? lastVoice : undefined
    if (now - lastDetected.current.time >= 85) {
      const micro = settings.tuning !== '12-edo'
      const snap = (midi: number) => micro
        ? Math.round(midi * 20) / 20
        : Math.round(midi)
      const midis: number[] = showPitchTrace && studio.mic === 'on' && live ? [snap(live.midi)] : []
      for (const voice of pad.voices.current.values()) {
        const midi = snap(voice.midi)
        if (voice.synth && !midis.includes(midi)) midis.push(midi)
      }
      const music = showPitchTrace && isMusic ? musicHistory.current?.latest : undefined
      if (studio.mic === 'on' && music && now - music.time < musicBridgeMs) {
        for (const track of music.tracks) {
          const midi = snap(track.midi)
          if (!midis.includes(midi)) midis.push(midi)
        }
      }
      midis.sort((a, b) => a - b)
      const previous = lastDetected.current
      previous.time = now
      if (midis.length !== previous.midis.length || midis.some((midi, i) => midi !== previous.midis[i])) {
        previous.midis = midis
        onDetectedMidis(midis)
      }
    }
    const recentPitch = now - (lastVoice?.time ?? -Infinity) < 700 ? lastVoice?.visualMidi : undefined
    const motion = view.current
    const elapsed = motion.last ? Math.min(120, now - motion.last) : 16
    if (motion.target !== reference) {
      motion.target = reference
      motion.progress = 0
    }
    const guide = reference !== undefined && recentPitch !== undefined && octaveAware
      ? reference + 12 * Math.round((recentPitch - reference) / 12) : reference
    const steady = live !== undefined && guide !== undefined && Math.abs(live.visualMidi - guide) < 0.55
      && high - low < 1.5 && live.stability > 0.65
    const desiredCenter = steady ? guide : recentPitch ?? guide ?? motion.center
    motion.center = followPitch(motion.center, desiredCenter, elapsed, recentPitch !== undefined && !steady ? 2.5 : 0,
      steady ? 480 : 650)
    motion.mode = zoom
    if (zoom === 'manual') pitchView.current = studio.manualPitchView
    else if (!pad.voices.current.size && !rail.isInteracting()) {
      const auto = pitchRange(motion.center, guide ?? motion.center, low, high, steady)
      const { min, max } = zoom === 'full' ? fullPitchView : clampPitchView(auto.min, auto.max - auto.min)
      const current = pitchView.current
      const ease = 1 - Math.exp(-elapsed / (min < current.min || max > current.max ? 290 : 580))
      pitchView.current = { min: current.min + (min - current.min) * ease, max: current.max + (max - current.max) * ease }
    }
    const range = pitchView.current
    motion.last = now
    // Ultra-delicate, pale Piano-Range bracket strictly on the outermost RIGHT edge (ZERO button/label overlap!).
    const drawPianoRailRange = (_railX: number, _railW: number, bTop: number, bBottom: number, yFn: (midi: number) => number, slimOnly = false) => {
      if (!pianoRange) {
        smoothPianoRange.current = undefined
        return
      }
      const prev = smoothPianoRange.current
      const ease = 1 - Math.exp(-elapsed / 105)
      const cur = prev
        ? {
          minMidi: prev.minMidi + (pianoRange.minMidi - prev.minMidi) * ease,
          maxMidi: prev.maxMidi + (pianoRange.maxMidi - prev.maxMidi) * ease,
        }
        : { ...pianoRange }
      smoothPianoRange.current = cur
      const y1 = Math.max(bTop + 3, yFn(cur.maxMidi + 0.5))
      const y2 = Math.min(bBottom - 3, yFn(cur.minMidi - 0.5))
      if (y2 - y1 < 8) return
      context.save()
      const edgeX = width - 2.5
      if (!slimOnly) {
        // Barely-there translucent tint strictly along the right rail edge.
        context.fillStyle = theme.accent
        context.globalAlpha = resolvedMode === 'light' ? 0.04 : 0.06
        context.beginPath()
        context.roundRect(width - 34, y1, 32, y2 - y1, 5)
        context.fill()
      }
      // Fine, pale outer bracket right along the edge (vertical hairline + tiny 4 px end-ticks).
      context.strokeStyle = theme.accent
      context.globalAlpha = slimOnly ? 0.42 : (resolvedMode === 'light' ? 0.34 : 0.40)
      context.lineWidth = 1.6
      context.lineCap = 'round'
      context.beginPath()
      context.moveTo(edgeX - 4, y1)
      context.lineTo(edgeX, y1)
      context.lineTo(edgeX, y2)
      context.lineTo(edgeX - 4, y2)
      context.stroke()
      context.restore()
    }
    if (zenMode) {
      // Pure Spectrum Zen / Kids Mode: 100% edge-to-edge HD live spectrogram with ZERO grid lines,
      // ZERO tracking clutter — while generous 64 px edge-zoom rails, free touch play, AND live Brush remixing stay alive!
      spectrogram.current?.draw(context, { left: 0, tip: width, top: 0, bottom: height }, range, viewEnd, duration)
      const zenStep = height / Math.max(1, range.max - range.min)
      const zenYFor = (midi: number) => height - (midi - range.min) * zenStep
      if (showOudGuides && oudGuides) drawQuarterToneGuides(context, 0, width, range, zenYFor, zenStep, theme.text)
      drawPianoRailRange(width - 36, 36, 0, height, zenYFor, true)
      for (const held of pad.voices.current.values()) {
        const hy = Math.max(0, Math.min(height, held.y))
        const hx = Math.max(0, Math.min(width, held.x))
        context.save()
        const padColor = colors[Math.round(Math.max(0, Math.min(1, held.morph)) * (colors.length - 1))]
        drawHead(context, hx, hy, 6.5 + held.motion * 4, Math.min(1, 0.78 + held.motion * 0.35), padColor)
        if (held.pinned) {
          context.strokeStyle = theme.text
          context.globalAlpha = 0.55
          context.lineWidth = 1.5
          context.beginPath()
          context.arc(hx, hy, 10, 0, Math.PI * 2)
          context.stroke()
        }
        context.restore()
      }
      // Show active Slice/Brush spotlight & Box loops cleanly in Zen Mode too when live-remixing!
      const zenSample = sampler.drawState(now)
      if (sampleMode || zenSample.loops.length > 0 || zenSample.holdLoops.length > 0 || zenSample.replayTimesMs.length > 0) {
        const rawXFor = (time: number) => width + ((time - viewEnd) * width) / duration
        context.save()
        for (const loop of [...zenSample.loops, ...zenSample.holdLoops]) {
          const x1 = Math.max(0, rawXFor(loop.startMs))
          const x2 = Math.min(width, rawXFor(loop.endMs))
          if (x2 <= x1) continue
          const yTop = loop.band ? Math.max(0, zenYFor(loop.band.highMidi)) : 0
          const yBot = loop.band ? Math.min(height, zenYFor(loop.band.lowMidi)) : height
          if (yBot <= yTop) continue
          context.fillStyle = theme.accent
          context.globalAlpha = 0.16
          context.fillRect(x1, yTop, x2 - x1, yBot - yTop)
          context.strokeStyle = theme.accent
          context.globalAlpha = 0.65
          context.lineWidth = 1.4
          context.strokeRect(x1 + 0.5, yTop + 0.5, Math.max(1, x2 - x1 - 1), Math.max(1, yBot - yTop - 1))
          const px = rawXFor(loop.playheadMs)
          if (px >= 0 && px <= width) {
            context.beginPath(); context.moveTo(px, yTop); context.lineTo(px, yBot); context.stroke()
          }
        }
        for (const time of [...zenSample.replayTimesMs, ...zenSample.scrubTimesMs]) {
          const x = rawXFor(time)
          if (x < 0 || x > width) continue
          context.globalAlpha = 0.9
          context.fillStyle = theme.canvas
          context.fillRect(x - 2, 0, 4, height)
          context.fillStyle = theme.highlight
          context.fillRect(x - 0.8, 0, 1.6, height)
        }
        if (zenSample.brushSpot) {
          const bx = rawXFor(zenSample.brushSpot.timeMs)
          const by = zenYFor(zenSample.brushSpot.midi)
          const ry = Math.max(12, zenSample.brushSpot.radiusSemitones * zenStep)
          const halo = context.createRadialGradient(bx, by, 2, bx, by, ry)
          halo.addColorStop(0, theme.highlight + '66')
          halo.addColorStop(1, theme.accent + '00')
          context.fillStyle = halo
          context.beginPath(); context.arc(bx, by, ry, 0, Math.PI * 2); context.fill()
          context.strokeStyle = theme.accent
          context.globalAlpha = 0.72
          context.lineWidth = 1.4
          context.beginPath(); context.arc(bx, by, ry, 0, Math.PI * 2); context.stroke()
        }
        context.restore()
      }
      // Temporary translucent edge-zoom overlays appear smoothly while dragging/zooming right or bottom edge!
      const railAge = now - rail.lastActiveMs.current
      const railAlpha = rail.isInteracting() ? 1 : Math.max(0, 1 - railAge / 950)
      if (railAlpha > 0.02) {
        context.save()
        context.globalAlpha = railAlpha * 0.72
        context.fillStyle = theme.surface
        context.beginPath()
        context.roundRect(width - 42, 12, 36, Math.max(40, height - 24), 12)
        context.fill()
        context.strokeStyle = theme.border
        context.lineWidth = 1
        context.stroke()
        context.globalAlpha = railAlpha * 0.9
        context.font = '700 10px system-ui, sans-serif'
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.fillStyle = theme.text
        const cFirst = Math.ceil(range.min / 12) * 12
        const cLast = Math.floor(range.max / 12) * 12
        for (let m = cFirst; m <= cLast; m += 12) {
          const y = zenYFor(m)
          if (y >= 24 && y <= height - 24) context.fillText(copy.note(m), width - 24, y)
        }
        context.restore()
      }
      const timeAge = now - timeRail.lastActiveMs.current
      const timeAlpha = timeRail.isInteracting() ? 1 : Math.max(0, 1 - timeAge / 950)
      if (timeAlpha > 0.02) {
        const offsetSec = Math.max(0, (now - viewEnd) / 1000)
        const leftSec = studio.timeSpanSec + offsetSec
        const capturedSec = earliest !== undefined ? Math.min(maxHistorySec, Math.max(studio.timeSpanSec, (now - earliest) / 1000)) : studio.timeSpanSec
        const barW = Math.min(width - 36, 360)
        const barX = (width - barW) / 2
        const barY = height - 34
        context.save()
        context.globalAlpha = timeAlpha * 0.74
        context.fillStyle = theme.surface
        context.beginPath()
        context.roundRect(barX, barY, barW, 22, 11)
        context.fill()
        context.strokeStyle = theme.border
        context.lineWidth = 1
        context.stroke()
        const trackX = barX + 46
        const trackW = Math.max(30, barW - 92)
        context.fillStyle = theme.grid
        context.globalAlpha = timeAlpha * 0.75
        context.beginPath()
        context.roundRect(trackX, barY + 9, trackW, 4, 2)
        context.fill()
        const winStartFrac = Math.max(0, 1 - leftSec / capturedSec)
        const winEndFrac = Math.max(winStartFrac, 1 - offsetSec / capturedSec)
        context.fillStyle = theme.accent
        context.globalAlpha = timeAlpha * 0.92
        context.beginPath()
        context.roundRect(trackX + winStartFrac * trackW, barY + 9, Math.max(10, (winEndFrac - winStartFrac) * trackW), 4, 2)
        context.fill()
        context.font = '600 9.5px system-ui, sans-serif'
        context.fillStyle = theme.muted
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.fillText('−' + leftSec.toFixed(1) + 's', barX + 24, barY + 11)
        context.fillText(offsetSec <= 0.15 ? '0s' : '−' + offsetSec.toFixed(1) + 's', barX + barW - 24, barY + 11)
        context.restore()
      }
      // Whisper-subtle edge-zoom grip marks when idle.
      if (railAlpha < 0.25 || timeAlpha < 0.25) {
        context.save()
        context.fillStyle = theme.muted
        context.globalAlpha = 0.20
        context.beginPath()
        if (railAlpha < 0.25) context.roundRect(width - 6, height / 2 - 22, 3, 44, 1.5)
        if (timeAlpha < 0.25) context.roundRect(width / 2 - 24, height - 6, 48, 3, 1.5)
        context.fill()
        context.restore()
      }
      return
    }
    const step = (bottom - top) / (range.max - range.min)
    const yFor = (midi: number) => bottom - (midi - range.min) * step

    const firstNote = Math.ceil(range.min)
    const lastNote = Math.floor(range.max)
    const showNoteGrid = layers.noteGrid
    if (showNoteGrid) {
      // Whisper-subtle neutral alternating octave bands keep the canvas cohesive with every theme.
      context.save()
      const firstOctave = Math.floor(range.min / 12)
      const lastOctave = Math.floor(range.max / 12)
      context.fillStyle = theme.lilac
      context.globalAlpha = resolvedMode === 'light' ? 0.12 : 0.06
      for (let oct = firstOctave; oct <= lastOctave; oct++) {
        if (oct % 2 !== 0) continue
        const yTop = Math.max(top, yFor((oct + 1) * 12))
        const yBot = Math.min(bottom, yFor(oct * 12))
        if (yBot > yTop) context.fillRect(left, yTop, width - left - 2, yBot - yTop)
      }
      context.restore()
    }

    const isGuide = (midi: number) => reference !== undefined &&
      (midi === reference || (octaveAware && (midi - reference) % 12 === 0))
    const chordMarkers: Array<{ y: number; notePc: number; chords: readonly DiatonicChord[] }> = []
    for (let midi = lastNote; midi >= firstNote; midi--) {
      const y = yFor(midi)
      const primary = midi === reference
      const guided = isGuide(midi)
      const isC = midi % 12 === 0
      const notePc = ((midi % 12) + 12) % 12
      const inScale = scale.kind !== 'off' && isNoteInScale(midi, scale.rootMidi, scale.kind)
      const matchingChords = chordHighlights?.length
        ? chordHighlights.filter(chord => chord.pitchClasses.includes(notePc)) : undefined
      if (inScale) {
        const tonic = (midi - scale.rootMidi) % 12 === 0
        context.globalAlpha = tonic ? 0.42 : 0.20
        context.fillStyle = tonic ? theme.highlight : theme.lilac
        context.fillRect(left, y - 2, tip - left, 4)
      }
      if (matchingChords && matchingChords.length) {
        const primaryChord = matchingChords[0]
        const isRoot = matchingChords.some(c => c.rootPc === notePc)
        context.fillStyle = chordSlotColors[primaryChord.colorSlot]
        context.globalAlpha = isRoot ? 0.20 : 0.11
        context.fillRect(left, y - (isRoot ? 2.2 : 1.3), tip - left, isRoot ? 4.4 : 2.6)
        chordMarkers.push({ y, notePc, chords: matchingChords })
      }
      if (showNoteGrid) {
        context.beginPath()
        context.moveTo(left, y)
        context.lineTo(tip, y)
        context.lineWidth = isC && !guided ? 1.35 : 0.9
        context.strokeStyle = guided && !primary ? theme.accent : guided || inScale ? theme.reference : isC ? theme.accent : theme.grid
        context.globalAlpha = guided && !primary ? 0.34
          : !guided && inScale ? 0.30
          : isC ? (resolvedMode === 'light' ? 0.32 : 0.40)
          : (resolvedMode === 'light' ? 0.24 : 0.38)
        context.stroke()
        context.lineWidth = 1
        context.globalAlpha = 1
      }
    }

    if (showNoteGrid && settings.tuning !== '12-edo' && settings.tuning !== 'ribbon') {
      const microSteps = tuningStepsInRange(settings.tuning, range.min, range.max, settings.tuningRootMidi)
      context.save()
      context.lineWidth = 0.85
      for (const microStep of microSteps) {
        const y = yFor(microStep.midi)
        if (y < top || y > bottom) continue
        const nearSemitone = Math.abs(microStep.midi - Math.round(microStep.midi)) < 0.015
        if (nearSemitone && !microStep.isRoot) continue
        context.beginPath()
        context.moveTo(left, y)
        context.lineTo(tip, y)
        context.strokeStyle = microStep.isRoot ? theme.reference : theme.accent
        context.globalAlpha = microStep.isRoot ? 0.48 : 0.22
        context.stroke()
      }
      context.restore()
    }

    if (showSpectrogram) {
      spectrogram.current?.draw(context, { left, tip, top, bottom }, range, viewEnd, duration)
    }
    drawPianoRailRange(tip + 1, width - tip - 2, top, bottom, yFor, false)
    if (liveFry) {
      const bandTop = Math.max(top, bottom - 28)
      const glow = context.createLinearGradient(0, bandTop, 0, bottom)
      glow.addColorStop(0, theme.trace + '00')
      glow.addColorStop(1, theme.trace + '66')
      context.fillStyle = glow
      context.fillRect(left, bandTop, tip - left, bottom - bandTop)
    }

    context.lineWidth = 1
    context.font = '600 11px system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.textAlign = 'center'
    context.strokeStyle = theme.grid
    context.globalAlpha = 0.75
    context.beginPath()
    context.moveTo(tip + 0.5, top - 4)
    context.lineTo(tip + 0.5, bottom + 5)
    context.stroke()
    context.globalAlpha = 1

    // Draw chord dots cleanly ON TOP of the spectrogram and right-rail edge.
    for (const marker of chordMarkers) {
      marker.chords.forEach((chord, idx) => {
        const isRoot = chord.rootPc === marker.notePc
        const cx = tip - 5 - idx * 7
        const r = isRoot ? 3.5 : 2.5
        if (isRoot) {
          context.beginPath()
          context.arc(cx, marker.y, r + 1.3, 0, Math.PI * 2)
          context.fillStyle = theme.canvas
          context.fill()
        }
        context.beginPath()
        context.arc(cx, marker.y, r, 0, Math.PI * 2)
        context.fillStyle = chordSlotColors[chord.colorSlot]
        context.fill()
      })
    }

    const railCenter = width - 19
    const compactLabels = step < 12
    const guidePillH = guideHeight(step)
    const labelFont = step < 9.5 ? '600 9px system-ui, sans-serif'
      : compactLabels ? '600 10px system-ui, sans-serif' : '600 11px system-ui, sans-serif'
    const octaveFont = step < 9.5 ? '700 9.5px system-ui, sans-serif'
      : compactLabels ? '700 10.5px system-ui, sans-serif' : '700 11px system-ui, sans-serif'
    for (const label of axisLabels(firstNote, lastNote, step, scale, reference, octaveAware)) {
      const y = yFor(label.midi) + label.offsetY
      const text = label.guided || label.isC ? copy.note(label.midi) : copy.pitchClass(label.midi)
      context.font = label.isC ? octaveFont : labelFont
      if (label.guided) {
        const w = Math.min(34, compactLabels ? context.measureText(text).width + 8 : 32)
        pill(context, railCenter - w / 2, y - guidePillH / 2, w, guidePillH,
          compactLabels ? theme.lilac + '88' : theme.lilac)
        if (compactLabels || label.isC) {
          context.strokeStyle = label.isC ? theme.accent : theme.reference + '55'
          context.lineWidth = label.isC ? 1.15 : 0.7
          context.stroke()
          context.lineWidth = 1
        }
      } else if (label.isC) {
        const h = Math.max(13, Math.min(17, guidePillH))
        const w = Math.min(32, Math.max(24, context.measureText(text).width + 8))
        pill(context, railCenter - w / 2, y - h / 2, w, h, theme.surface)
        context.strokeStyle = theme.accent + '88'
        context.lineWidth = 1.1
        context.stroke()
        context.lineWidth = 1
      } else if (label.inScale && !compactLabels) {
        pill(context, railCenter - 15, y - 7, 30, 14, theme.lilac)
      }
      context.fillStyle = label.isC && !label.guided ? theme.accent
        : label.guided || label.inScale ? theme.text : theme.muted
      // Scale optical baseline offset with font size so small C4 pills stay centered too.
      context.fillText(text, railCenter, y + (step < 10 ? 0.2 : 0.55))
    }
    context.font = '600 11px system-ui, sans-serif'

    const pitch = live?.visualMidi
    const acceptedPitch = live !== undefined && Math.abs(live.midi - live.visualMidi) < 1
    const targetHz = reference === undefined ? undefined : midiToHz(reference)
    const scoring = !trainer?.listening
    const match = scoring && live && acceptedPitch && targetHz !== undefined && octaveAware
      ? octaveEquivalentCents(live.frequency, targetHz) : undefined
    const locked = Boolean(match?.isOctaveMatch || (scoring && !octaveAware && live && acceptedPitch && targetHz !== undefined
      && Math.abs(centsBetween(live.frequency, targetHz)) <= PITCH_TOLERANCE_CENTS))
    const colorFor = (brightness: number) => colors[Math.round(Math.max(0, Math.min(1, brightness)) * (colors.length - 1))]
    if (showPitchTrace) {
    context.save()
    context.beginPath()
    // Clip strictly at `left` so colored pitch traces never bleed past the spectrogram edge!
    context.rect(left, top, tip - left + 3, bottom - top)
    context.clip()
    context.lineWidth = 2.8
    context.lineCap = 'round'
    context.lineJoin = 'round'
    if (isMusic && musicHistory.current) {
      const mHist = musicHistory.current
      // Calm, clear visual hierarchy: lead melody sits crisply in `theme.trace`,
      // while harmony/accompaniment tracks stay serene in `theme.reference` — zero
      // random pink ↔ dark-blue color roulette when track IDs recycle!
      const previousTones = new Map<number, { time: number; midi: number }>()
      for (let i = firstMusic; i < mHist.length; i++) {
        const frame = mHist.at(i)
        if (!frame) continue
        // Pick the single dominant lead track per frame (closest to tracked lead melody, else highest confidence).
        let leadId = -1
        let bestDist = Infinity
        for (const tone of frame.tracks) {
          const dist = frame.frequency > 0 ? Math.abs(tone.midi - frame.midi) : 1 - tone.confidence
          if (dist < bestDist) {
            bestDist = dist
            leadId = tone.id
          }
        }
        for (const tone of frame.tracks) {
          const prev = previousTones.get(tone.id)
          const x = xFor(tone.time), y = yFor(tone.visualMidi)
          const isLead = tone.id === leadId
          context.strokeStyle = context.fillStyle = isLead ? theme.trace : theme.reference
          context.globalAlpha = isLead ? (0.58 + tone.confidence * 0.38) : (0.34 + tone.confidence * 0.32)
          context.lineWidth = isLead ? 2.5 : 1.65
          if (prev && tone.time - prev.time <= maxObservedGapMs) {
            context.beginPath()
            context.moveTo(xFor(prev.time), yFor(prev.midi))
            context.lineTo(x, y)
            context.stroke()
          } else {
            context.beginPath()
            context.arc(x, y, isLead ? 1.5 : 1.15, 0, Math.PI * 2)
            context.fill()
          }
          previousTones.set(tone.id, { time: tone.time, midi: tone.visualMidi })
        }
      }
      context.globalAlpha = 1
      const current = mHist.latest
      if (current && now - current.time < maxObservedGapMs) {
        let leadId = -1
        let bestDist = Infinity
        for (const tone of current.tracks) {
          const dist = current.frequency > 0 ? Math.abs(tone.midi - current.midi) : 1 - tone.confidence
          if (dist < bestDist) {
            bestDist = dist
            leadId = tone.id
          }
        }
        for (const tone of current.tracks) {
          const y = yFor(tone.visualMidi)
          if (y < top || y > bottom) continue
          const isLead = tone.id === leadId
          const color = isLead ? theme.trace : theme.reference
          context.globalAlpha = isLead ? (0.72 + tone.confidence * 0.25) : (0.45 + tone.confidence * 0.32)
          drawHead(context, xFor(tone.time), y, isLead ? 3.2 : 2.4, tone.confidence, color)
          if (!isLead && tone.confidence >= 0.45 && (pitch === undefined || Math.abs(y - yFor(pitch)) >= 26)) {
            const label = copy.note(Math.round(tone.midi))
            const badgeW = context.measureText(label).width + 12
            const x = Math.max(left, xFor(tone.time) - badgeW - 8)
            pill(context, x, Math.max(top, Math.min(bottom - 16, y - 8)), badgeW, 16, theme.lilac)
            context.fillStyle = theme.text
            context.fillText(label, x + badgeW / 2, Math.max(top + 8, Math.min(bottom - 8, y)))
          }
        }
      }
      context.globalAlpha = 1
    } else {
      let previous: ReturnType<typeof history.at>
      let previousFry: ReturnType<typeof history.at>
      let fryPath: Path2D | undefined
      let stroke = ''
      // Smooth timbre brightness along the single-voice trace so color never strobes pink ↔ dark-blue!
      let smoothedTraceBrightness: number | undefined
      for (let i = first; i < history.length; i++) {
        const frame = history.at(i)
        if (!frame) continue
        const fry = !frame.isLikelyReference && frame.vocalFry >= vocalFryThreshold
        if (fry) {
          fryPath ??= new Path2D()
          const x = xFor(frame.time)
          const y = Math.max(top + 2, bottom - 4 - 8 * frame.vocalFry)
          if (previousFry && frame.time - previousFry.time < bridgeMs) fryPath.lineTo(x, y)
          else {
            fryPath.moveTo(x - 2, y)
            fryPath.lineTo(x, y)
          }
        }
        previousFry = fry ? frame : undefined
        if (frame.breakTrace || frame.frequency <= 0 || frame.voiceEvidence === 'uncertain' || frame.voiceEvidence === 'verifying') {
          if (stroke) context.stroke()
          stroke = ''
          previous = undefined
          continue
        }
        smoothedTraceBrightness = smoothedTraceBrightness === undefined
          ? frame.brightness
          : smoothedTraceBrightness + (frame.brightness - smoothedTraceBrightness) * 0.08
        const color = colorFor(smoothedTraceBrightness)
        if (previous && frame.time - previous.time <= maxObservedGapMs && Math.abs(frame.visualMidi - previous.visualMidi) < 2.5) {
          if (stroke !== color) {
            if (stroke) context.stroke()
            context.beginPath()
            context.strokeStyle = stroke = color
            context.moveTo(xFor(previous.time), yFor(previous.visualMidi))
          }
          context.lineTo(xFor(frame.time), yFor(frame.visualMidi))
        } else if (stroke) {
          context.stroke()
          stroke = ''
        }
        previous = frame
      }
      if (stroke) context.stroke()
      if (fryPath) {
        context.save()
        context.strokeStyle = theme.trace
        context.globalAlpha = 0.65
        context.lineWidth = 2
        context.stroke(fryPath)
        context.restore()
      }
    }

    context.restore()
    }

    const completion = trainer?.completion
    const pulse = completion ? Math.max(0, 1 - (now - completion.time) / completionMs) : 0
    const targetProgress = trainer?.target === reference ? trainer?.progress ?? 0 : 0
    motion.progress += (targetProgress - motion.progress) * (1 - Math.exp(-elapsed / 75))
    const targetOnAxis = (midi: number) => scale.kind === 'off' || isNoteInScale(midi, scale.rootMidi, scale.kind)
    if (completion && pulse > 0 && completion.midi !== reference) {
      drawTarget(context, left, tip, width, top, bottom, step, yFor(completion.midi),
        copy.note(completion.midi), theme, targetOnAxis(completion.midi), 1, pulse, pulse)
    }
    if (reference !== undefined) {
      drawTarget(context, left, tip, width, top, bottom, step, yFor(reference), copy.note(reference),
        theme, targetOnAxis(reference), motion.progress, completion?.midi === reference ? pulse : 0)
    }
    if (showPitchTrace && liveFry) {
      const badgeWidth = context.measureText(t.vocalFry).width + 16
      const badgeY = Math.max(top, bottom - 33)
      pill(context, tip - badgeWidth - 8, badgeY, badgeWidth, 18, theme.lilac)
      context.fillStyle = theme.text
      context.fillText(t.vocalFry, tip - badgeWidth / 2 - 8, badgeY + 9)
    }

    if (showPitchTrace && live && pitch !== undefined) {
      const y = yFor(pitch)
      smoothBrightness.current += (live.brightness - smoothBrightness.current) * (1 - Math.exp(-elapsed / 260))
      if (isMusic && musicHistory.current?.latest) {
        const latest = musicHistory.current.latest
        if (latest.time > latest.lastObservedMs) {
          context.globalAlpha = Math.max(0, 1 - (now - latest.lastObservedMs) / musicBridgeMs)
        }
      }
      if (y >= top - 3 && y <= bottom + 3) {
        const energy = Math.min(1, Math.sqrt(live.rms * 11))
        const intensity = Math.max(locked ? 1 : 0, live.stability)
        drawHead(context, tip, y, 2.8 + 1.4 * energy, intensity, locked ? theme.glow : colorFor(smoothBrightness.current))
      }
      const arrow = y < top - 3 ? '▲ ' : y > bottom + 3 ? '▼ ' : ''
      const noteText = settings.tuning !== '12-edo'
        ? formatMicrotonalNote(live.midi, settings.tuning, settings.notation, settings.tuningRootMidi)
        : copy.note(Math.round(live.midi))
      const label = arrow + noteText
      const octave = trainer?.target !== undefined && match?.isOctaveMatch ? match.octaveOffset : 0
      const rawMessage = octave ? `${label} (${octave > 0 ? '+' : '−'}${Math.abs(octave)})` : label
      // Gentle label hysteresis stops the floating note badge from flickering unreadably.
      if (rawMessage !== stableBadge.current.text) {
        if (now >= stableBadge.current.until || !stableBadge.current.text) {
          stableBadge.current = { text: rawMessage, until: now + badgeHoldMs }
        }
      } else {
        stableBadge.current.until = now + badgeHoldMs
      }
      const message = stableBadge.current.text || rawMessage
      const textWidth = context.measureText(message).width + 16
      const x = Math.max(left, tip - textWidth - 10)
      const badgeAnchor = Math.max(top, Math.min(bottom, y))
      const badgeY = badgeAnchor - top < 18 ? badgeAnchor + 8 : badgeAnchor - 26
      pill(context, x, badgeY, textWidth, 20, locked ? theme.highlight : theme.accent)
      context.fillStyle = locked ? theme.text : theme.accentText
      context.fillText(message, x + textWidth / 2, badgeY + 10)
      context.globalAlpha = 1
    }
    // Programmatic synth input is known exactly, even with headphones or mic off.
    // Keep it visually distinct from estimated acoustic traces.
    trace.current.sample(now, pad.voices.current)
    if (layers.synthTrace) {
    context.save()
    context.beginPath()
    context.rect(left, top, tip - left, bottom - top)
    context.clip()
    context.strokeStyle = theme.accent
    context.lineWidth = 2.4
    context.lineCap = 'round'
    const previousSynth = new Map<number, { time: number; midi: number }>()
    for (const point of trace.current.since(now - duration - 40)) {
      const previous = previousSynth.get(point.id)
      if (previous && point.time - previous.time <= 65) {
        context.globalAlpha = 0.55 + point.level * 0.35
        context.beginPath()
        context.moveTo(xFor(previous.time), yFor(previous.midi))
        context.lineTo(xFor(point.time), yFor(point.midi))
        context.stroke()
      }
      previousSynth.set(point.id, point)
    }
    context.restore()
    }
    const heldVoices = Array.from(pad.voices.current.values())
    const activeTraceIds = new Set(heldVoices.map(v => v.traceId))
    for (const id of padLabelY.current.keys()) if (!activeTraceIds.has(id)) padLabelY.current.delete(id)
    for (const id of padTuneGlow.current.keys()) if (!activeTraceIds.has(id)) padTuneGlow.current.delete(id)
    const placedPills: Array<{ x: number; y: number; w: number; h: number }> = []
    const labelEase = 1 - Math.exp(-elapsed / 85)
    const glowEase = 1 - Math.exp(-elapsed / 120)
    // Pass 1: draw solid subtle guide lines and smooth-gliding stacked Note·Hz / ±ct·±Hz badges.
    for (const held of heldVoices) {
      const hy = Math.max(top, Math.min(bottom, yFor(held.midi)))
      const hx = Math.max(left, Math.min(tip, held.x))
      context.save()
      if (layers.synthTrace) {
        context.strokeStyle = theme.accent
        context.globalAlpha = 0.24
        context.lineWidth = 1.1
        context.beginPath()
        context.moveTo(left, hy)
        context.lineTo(tip, hy)
        context.stroke()
      }
      const exactHz = midiToHz(held.midi)
      let line1: string
      let line2: string
      let inTune = false
      if (settings.tuning === '12-edo' || settings.tuning === 'ribbon') {
        const nearest = Math.round(held.midi)
        const nearestHz = midiToHz(nearest)
        const cents = Math.round((held.midi - nearest) * 100)
        const diffHz = exactHz - nearestHz
        inTune = Math.abs(cents) <= 3
        const signCt = cents > 0 ? '+' : cents < 0 ? '−' : '±'
        const signHz = diffHz > 0.05 ? '+' : diffHz < -0.05 ? '−' : '±'
        line1 = `${copy.note(nearest)} · ${exactHz.toFixed(1)} Hz`
        line2 = `${signCt}${Math.abs(cents)} ct · ${signHz}${Math.abs(diffHz).toFixed(1)} Hz`
      } else {
        const formatted = formatMicrotonalNote(held.midi, settings.tuning, settings.notation, settings.tuningRootMidi)
        inTune = !/[+−-]\d+\s*ct$/.test(formatted)
        line1 = formatted
        line2 = `${exactHz.toFixed(1)} Hz`
      }
      const pillH = 30
      context.font = '700 10.5px system-ui, sans-serif'
      const w1 = context.measureText(line1).width
      context.font = '600 9.5px system-ui, sans-serif'
      const w2 = context.measureText(line2).width
      const pillW = Math.max(w1, w2) + 14
      const pillX = Math.max(left, Math.min(tip - pillW, hx - pillW / 2))
      const settledPin = Boolean(held.pinned && !held.dragging)
      const preferBelow = settledPin ? hy - top < 44 : hy - top < 104
      let targetY = settledPin
        ? (preferBelow ? Math.min(bottom - pillH - 2, hy + 15) : Math.max(top + 2, hy - 43))
        : (preferBelow ? Math.min(bottom - pillH - 2, hy + 44) : Math.max(top + 2, hy - 84))
      const stepY = preferBelow ? pillH + 3 : -(pillH + 3)
      for (let tries = 0; tries < 6; tries++) {
        const overlaps = placedPills.some(p =>
          pillX < p.x + p.w + 4 && pillX + pillW + 4 > p.x && targetY < p.y + p.h + 2 && targetY + pillH + 2 > p.y)
        if (!overlaps) break
        const nextY = targetY + stepY
        if (nextY >= top + 2 && nextY + pillH <= bottom - 2) targetY = nextY
        else break
      }
      const prevY = padLabelY.current.get(held.traceId)
      const pillY = prevY === undefined ? targetY : prevY + (targetY - prevY) * labelEase
      padLabelY.current.set(held.traceId, pillY)
      const prevGlow = padTuneGlow.current.get(held.traceId) ?? (inTune ? 1 : 0)
      const tuneGlow = prevGlow + ((inTune ? 1 : 0) - prevGlow) * glowEase
      padTuneGlow.current.set(held.traceId, tuneGlow)
      placedPills.push({ x: pillX, y: pillY, w: pillW, h: pillH })
      // Keep the pill's cohesive base color steady while gliding; indicate exact semitone lock with a gentle breathing rim.
      context.globalAlpha = 0.88
      pill(context, pillX, pillY, pillW, pillH, theme.accent)
      if (tuneGlow > 0.02) {
        context.globalAlpha = 0.14 * tuneGlow
        pill(context, pillX, pillY, pillW, pillH, theme.highlight)
        context.globalAlpha = 0.78 * tuneGlow
        context.strokeStyle = theme.highlight
        context.lineWidth = 1.5
        context.beginPath()
        context.roundRect(pillX + 0.75, pillY + 0.75, pillW - 1.5, pillH - 1.5, Math.min(pillH / 2, pillW / 2))
        context.stroke()
      }
      context.globalAlpha = 1
      context.fillStyle = theme.accentText
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.font = '700 10.5px system-ui, sans-serif'
      context.fillText(line1, pillX + pillW / 2, pillY + 9.5)
      context.globalAlpha = 0.86
      context.font = '600 9.5px system-ui, sans-serif'
      context.fillText(line2, pillX + pillW / 2, pillY + 21)
      context.restore()
    }
    // Pass 2: ALWAYS draw active and pinned Synth Pad dots strictly in the foreground.
    for (const held of heldVoices) {
      const hy = Math.max(top, Math.min(bottom, yFor(held.midi)))
      const hx = Math.max(left, Math.min(tip, held.x))
      const tuneGlow = padTuneGlow.current.get(held.traceId) ?? 0
      context.save()
      const padColor = colorFor(held.morph)
      drawHead(context, hx, hy, 5.5 + held.motion * 3.5, Math.min(1, 0.72 + held.morph * 0.2 + held.motion * 0.35), padColor)
      if (tuneGlow > 0.04 && !held.pinned) {
        context.strokeStyle = theme.highlight
        context.globalAlpha = 0.58 * tuneGlow
        context.lineWidth = 1.4
        context.beginPath()
        context.arc(hx, hy, 8.6, 0, Math.PI * 2)
        context.stroke()
      }
      if (held.pinned) {
        context.strokeStyle = theme.canvas
        context.lineWidth = 3.2
        context.beginPath()
        context.arc(hx, hy, 9.5, 0, Math.PI * 2)
        context.stroke()
        context.strokeStyle = theme.text
        context.lineWidth = 1.6
        context.beginPath()
        context.arc(hx, hy, 9.5, 0, Math.PI * 2)
        context.stroke()
      }
      context.restore()
    }
    // Live Retro-Sampler overlay: always render active loops even while jamming in Synth mode!
    if (showOudGuides && oudGuides) drawQuarterToneGuides(context, left, tip, range, yFor, step, theme.text)

    const sampleState = sampler.drawState(now)
    if (sampleMode || sampleState.loops.length > 0 || sampleState.holdLoops.length > 0 || sampleState.replayTimesMs.length > 0) {
      const rawXFor = (time: number) => tip + ((time - viewEnd) * (tip - left)) / duration
      context.save()
      for (const holdLoop of sampleState.holdLoops) {
        const x1 = Math.max(left, rawXFor(holdLoop.startMs))
        const x2 = Math.min(tip, rawXFor(holdLoop.endMs))
        if (x2 <= x1) continue
        const yTop = holdLoop.band ? Math.max(top, yFor(holdLoop.band.highMidi)) : top
        const yBot = holdLoop.band ? Math.min(bottom, yFor(holdLoop.band.lowMidi)) : bottom
        if (yBot <= yTop) continue
        context.fillStyle = theme.highlight
        context.globalAlpha = 0.22
        context.fillRect(x1, yTop, x2 - x1, yBot - yTop)
        context.strokeStyle = theme.accent
        context.globalAlpha = 0.9
        context.lineWidth = 1.6
        context.strokeRect(x1 + 0.5, yTop + 0.5, Math.max(1, x2 - x1 - 1), Math.max(1, yBot - yTop - 1))
        const px = rawXFor(holdLoop.playheadMs)
        if (px >= left && px <= tip) {
          context.lineWidth = 2.2
          context.beginPath(); context.moveTo(px, yTop); context.lineTo(px, yBot); context.stroke()
        }
      }
      let offscreenIdx = 0
      for (const [idx, loop] of sampleState.loops.entries()) {
        const raw1 = rawXFor(loop.startMs)
        const raw2 = rawXFor(loop.endMs)
        if (raw2 < left + 8) {
          const chipX = left + 8
          const chipY = top + 8 + offscreenIdx * 28
          pill(context, chipX, chipY, 56, 22, theme.accent)
          context.fillStyle = theme.accentText
          context.font = '700 11px system-ui, sans-serif'
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText(`↺ #${idx + 1}`, chipX + 28, chipY + 11)
          offscreenIdx++
          continue
        }
        const x1 = Math.max(left, raw1)
        const x2 = Math.min(tip, raw2)
        if (x2 > x1) {
          const yTop = loop.band ? Math.max(top, yFor(loop.band.highMidi)) : top
          const yBot = loop.band ? Math.min(bottom, yFor(loop.band.lowMidi)) : bottom
          if (yBot > yTop) {
            context.fillStyle = theme.accent
            context.globalAlpha = loop.band ? 0.20 : 0.14
            context.fillRect(x1, yTop, x2 - x1, yBot - yTop)
            context.globalAlpha = 0.85
            context.strokeStyle = theme.accent
            context.lineWidth = loop.band ? 1.8 : 1.5
            context.strokeRect(x1 + 0.5, yTop + 0.5, Math.max(1, x2 - x1 - 1), Math.max(1, yBot - yTop - 1))
            const px = rawXFor(loop.playheadMs)
            if (px >= left && px <= tip) {
              context.globalAlpha = 0.95
              context.lineWidth = 2
              context.beginPath()
              context.moveTo(px, yTop)
              context.lineTo(px, yBot)
              context.stroke()
            }
          }
        }
      }
      for (const sel of sampleState.selections) {
        const x1 = Math.max(left, rawXFor(sel.startMs))
        const x2 = Math.min(tip, rawXFor(sel.endMs))
        if (x2 > x1) {
          const yTop = sel.band ? Math.max(top, yFor(sel.band.highMidi)) : top
          const yBot = sel.band ? Math.min(bottom, yFor(sel.band.lowMidi)) : bottom
          if (yBot > yTop) {
            context.fillStyle = theme.highlight
            context.globalAlpha = 0.26
            context.fillRect(x1, yTop, x2 - x1, yBot - yTop)
            context.globalAlpha = 0.9
            context.strokeStyle = theme.accent
            context.lineWidth = 1.6
            context.strokeRect(x1 + 0.5, yTop + 0.5, x2 - x1 - 1, Math.max(1, yBot - yTop - 1))
          }
        }
      }
      const heads = [...sampleState.replayTimesMs, ...sampleState.scrubTimesMs]
      for (const headTime of heads) {
        const px = rawXFor(headTime)
        if (px < left || px > tip) continue
        context.globalAlpha = 0.92
        context.strokeStyle = theme.accent
        context.lineWidth = 2.2
        context.beginPath()
        context.moveTo(px, top)
        context.lineTo(px, bottom)
        context.stroke()
      }
      if (sampleState.brushSpot) {
        const bx = rawXFor(sampleState.brushSpot.timeMs)
        const by = yFor(sampleState.brushSpot.midi)
        const ry = Math.max(12, sampleState.brushSpot.radiusSemitones * step)
        if (bx >= left && bx <= tip && by >= top && by <= bottom) {
          const halo = context.createRadialGradient(bx, by, 2, bx, by, ry)
          halo.addColorStop(0, theme.highlight + '66')
          halo.addColorStop(0.65, theme.accent + '28')
          halo.addColorStop(1, theme.accent + '00')
          context.globalAlpha = 1
          context.fillStyle = halo
          context.beginPath()
          context.arc(bx, by, ry, 0, Math.PI * 2)
          context.fill()
          context.strokeStyle = theme.accent
          context.globalAlpha = 0.85
          context.lineWidth = 1.6
          context.beginPath()
          context.arc(bx, by, ry, 0, Math.PI * 2)
          context.stroke()
          const noteLabel = copy.note(Math.round(sampleState.brushSpot.midi))
          const lw = context.measureText(noteLabel).width + 14
          const lx = Math.max(left + 2, Math.min(tip - lw - 2, bx - lw / 2))
          const ly = by - top > ry + 26 ? by - ry - 24 : Math.min(bottom - 22, by + ry + 6)
          pill(context, lx, ly, lw, 19, theme.accent)
          context.fillStyle = theme.accentText
          context.font = '700 10.5px system-ui, sans-serif'
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText(noteLabel, lx + lw / 2, ly + 9.5)
        }
      }
      context.restore()
    }
    context.save()
    context.font = '600 11px system-ui, sans-serif'
    context.textAlign = 'center'
    context.fillStyle = theme.muted
    context.strokeStyle = theme.border
    context.beginPath()
    context.moveTo(left, bottom + 1)
    context.lineTo(tip, bottom + 1)
    context.stroke()
    const offsetSec = Math.max(0, (now - viewEnd) / 1000)
    const leftSec = studio.timeSpanSec + offsetSec
    const capturedSec = earliest !== undefined ? Math.min(maxHistorySec, Math.max(studio.timeSpanSec, (now - earliest) / 1000)) : studio.timeSpanSec
    // Timeline overview bar scales strictly to ACTUAL captured history (zero empty void!).
    const trackY = bottom + 4
    const trackH = 4
    const trackW = Math.max(20, tip - left)
    context.fillStyle = theme.grid
    context.globalAlpha = 0.6
    context.beginPath()
    context.roundRect(left, trackY, trackW, trackH, 2)
    context.fill()
    const winStartFrac = Math.max(0, 1 - leftSec / capturedSec)
    const winEndFrac = Math.max(winStartFrac, 1 - offsetSec / capturedSec)
    context.fillStyle = theme.accent
    context.globalAlpha = 0.85
    context.beginPath()
    context.roundRect(left + winStartFrac * trackW, trackY, Math.max(10, (winEndFrac - winStartFrac) * trackW), trackH, 2)
    context.fill()
    context.globalAlpha = 1
    context.fillStyle = theme.muted
    context.font = '600 10px system-ui, sans-serif'
    context.fillText('−' + leftSec.toFixed(1) + ' s', left + 24, bottom + 18)
    if (offsetSec <= 0.15) context.fillText('0 s', tip - 10, bottom + 18)
    else context.fillText('−' + offsetSec.toFixed(1) + ' s', tip - 22, bottom + 18)
    context.restore()
  })

  useEffect(() => {
    if (!visible) return
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    let width = element.clientWidth
    let height = element.clientHeight
    const observer = new ResizeObserver(() => {
      width = element.clientWidth
      height = element.clientHeight
      plotTop.current = Math.max(50, (toolbar.current?.offsetHeight ?? 0) + 6)
    })
    observer.observe(element)
    if (toolbar.current) observer.observe(toolbar.current)
    let id = 0
    const draw = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const pixelsWide = Math.round(width * dpr)
      const pixelsHigh = Math.round(height * dpr)
      if (element.width !== pixelsWide || element.height !== pixelsHigh) {
        element.width = pixelsWide
        element.height = pixelsHigh
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawFrame(context, width, height, now)
      id = requestAnimationFrame(draw)
    }
    id = requestAnimationFrame(draw)
    return () => { observer.disconnect(); cancelAnimationFrame(id); plot.current = undefined }
  }, [visible])

  return <section className="pitch-canvas live-pitch-canvas" aria-label={t.pitchTrace}>
    <canvas ref={canvas} aria-hidden="true"
      onPointerDown={e => { if (!timeRail.down(e) && !rail.down(e)) (sampleMode ? sampler.handlers : pad.handlers).onPointerDown(e) }}
      onPointerMove={e => { if (timeRail.contains(e)) timeRail.move(e); else if (rail.contains(e)) rail.move(e); else (sampleMode ? sampler.handlers : pad.handlers).onPointerMove(e) }}
      onPointerUp={e => { if (timeRail.contains(e)) timeRail.up(e); else if (rail.contains(e)) rail.up(e); else (sampleMode ? sampler.handlers : pad.handlers).onPointerUp(e) }}
      onPointerCancel={e => { timeRail.up(e); rail.up(e); sampler.handlers.onPointerCancel(e); pad.handlers.onPointerCancel(e) }}
      onLostPointerCapture={e => { timeRail.up(e); rail.up(e); sampler.handlers.onLostPointerCapture(e); pad.handlers.onLostPointerCapture(e) }}
      onContextMenu={pad.handlers.onContextMenu} />
    {!zenMode && <VoiceAnalysisOverlay studio={studio} layers={layers} visible={visible} />}
    {status && <p className="canvas-status" role={importStatus === 'failed' ? 'alert' : 'status'}>{status}</p>}
    {!zenMode && <CanvasControls studio={studio} toolbar={toolbar} importBusy={importStatus === 'loading'} onImport={onImport}
      pianoOpen={pianoOpen} onTogglePiano={onTogglePiano}
      sampleTool={sampleTool}
      onSelectSampleTool={tool => setSampleTool(tool)}
      onSelectSoundBrush={() => setSampleTool(undefined)}
      pianoSnap={pianoSnap} onTogglePianoSnap={() => setPianoSnap(value => !value)}
      padPin={padPin} onTogglePadPin={onTogglePadPin}
      clearCount={totalClearCount}
      onClearPinned={clearAllActive} />}
    {zenMode && <>
      <div className="zen-left-controls">
        <div className="zen-capsule zen-brushes-wide segmented-control" role="group" aria-label={t.toolPalette}>
          <button type="button" aria-pressed={sampleTool === 'slice'} aria-label={t.sampleSlice} title={t.sampleSliceHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('slice') }}>
            <SliceToolIcon size={14} />
          </button>
          <button type="button" aria-pressed={sampleTool === 'brush'} aria-label={t.sampleBrush} title={t.sampleBrushHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('brush') }}>
            <BrushToolIcon size={14} />
          </button>
          <button type="button" aria-pressed={sampleTool === 'box'} aria-label={t.sampleBox} title={t.sampleBoxHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('box') }}>
            <BoxToolIcon size={14} />
          </button>
          {timbres.map((value, idx) => (
            <button key={value} type="button" data-group-start={idx === 0 || undefined}
              aria-pressed={!sampleMode && studio.settings.timbre === value}
              aria-label={t.instruments[value]} title={t.instruments[value]}
              onClick={() => {
                setZenBrushMenu(false)
                studio.updateSettings({ timbre: value })
                setSampleTool(undefined)
              }}>
              <TimbreIcon timbre={value} size={14} />
            </button>
          ))}
        </div>
        <div className="zen-capsule zen-brushes-compact segmented-control" role="group" aria-label={t.toolPalette}>
          <button type="button" aria-pressed={sampleTool === 'slice'} aria-label={t.sampleSlice} title={t.sampleSliceHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('slice') }}>
            <SliceToolIcon size={14} />
          </button>
          <button type="button" aria-pressed={sampleTool === 'brush'} aria-label={t.sampleBrush} title={t.sampleBrushHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('brush') }}>
            <BrushToolIcon size={14} />
          </button>
          <button type="button" aria-pressed={sampleTool === 'box'} aria-label={t.sampleBox} title={t.sampleBoxHint}
            onClick={() => { setZenBrushMenu(false); setSampleTool('box') }}>
            <BoxToolIcon size={14} />
          </button>
          <button type="button" data-group-start="true" aria-pressed={!sampleMode} aria-expanded={zenBrushMenu}
            aria-label={t.instruments[studio.settings.timbre]} title={`${t.instruments[studio.settings.timbre]} · ${t.timbre}`}
            onClick={() => {
              if (sampleMode) setSampleTool(undefined)
              else setZenBrushMenu(v => !v)
            }}>
            <TimbreIcon timbre={studio.settings.timbre} size={14} />
          </button>
        </div>
        {zenBrushMenu && <div className="canvas-popover brush-popover zen-brush-popover" role="group" aria-label={t.timbre}>
          {timbres.map(value => (
            <button key={value} type="button" aria-pressed={!sampleMode && studio.settings.timbre === value}
              onClick={() => {
                studio.updateSettings({ timbre: value })
                setSampleTool(undefined)
                setZenBrushMenu(false)
              }}>
              <TimbreIcon timbre={value} size={14} /><span>{t.instruments[value]}</span>
            </button>
          ))}
        </div>}
      </div>
      <div className="zen-corner-controls">
        {totalClearCount > 0 && <button type="button" className="studio-pill clear-active-pill zen-clear-pill"
          aria-label={t.clearAllLoops} title={t.clearAllLoops}
          onClick={clearAllActive}>× {totalClearCount}</button>}
        <div className="zen-capsule segmented-control">
          <button type="button" aria-pressed={pianoSnap}
            aria-label={t.livePianoSnapToggle(pianoSnap)} title={t.livePianoSnapToggle(pianoSnap)}
            onClick={() => setPianoSnap(value => !value)}>
            <MagnetIcon size={14} />
          </button>
          {onTogglePadPin && <button type="button" aria-pressed={padPin}
            aria-label={t.pinSpectrum} title={t.pinSpectrum} onClick={onTogglePadPin}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z" />
            </svg>
          </button>}
          <button type="button" aria-pressed={pianoOpen}
            aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}
            onClick={onTogglePiano}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M12 5v14M16.5 5v14"/><path d="M7.5 5v7M16.5 5v7" strokeWidth="3" />
            </svg>
          </button>
          {onExitZen && <button type="button" aria-label={t.zenModeOff} title={t.zenModeOff} onClick={onExitZen}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>}
        </div>
      </div>
    </>}
    {showOudGuides && <button type="button" className="studio-pill oud-guides"
      aria-pressed={oudGuides} onClick={() => setOudGuides(value => !value)}>{t.oudGuides}</button>}
    {frozenEndMs !== undefined && <button type="button" className="live-return-pill"
      aria-label="Live" title="Live" onClick={() => setFrozenEndMs(undefined)}>Live</button>}
    {trainer?.target !== undefined && <div className="sr-only">
      <span role="status">{t.targetNote} · {studio.copy.note(trainer.target)}{trainer.listening && ' · ' + t.listen}</span>
      <progress value={trainer.progress} max={1} aria-label={t.holdProgress} />
    </div>}
  </section>
}

function drawQuarterToneGuides(context: CanvasRenderingContext2D, left: number, right: number,
  range: PitchView, yAt: (midi: number) => number, step: number, color: string) {
  if (step < 6) return
  context.save()
  context.globalAlpha = 0.25
  context.strokeStyle = color
  context.setLineDash([2, 5])
  context.beginPath()
  for (let midi = Math.ceil(range.min - 0.5) + 0.5; midi <= range.max; midi++) {
    const y = yAt(midi)
    context.moveTo(left, y)
    context.lineTo(right, y)
  }
  context.stroke()
  context.restore()
}

function pill(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, fill: string) {
  context.beginPath()
  context.roundRect(x, y, width, height, Math.min(height / 2, width / 2))
  context.fillStyle = fill
  context.fill()
}

function drawHead(context: CanvasRenderingContext2D, x: number, y: number, radius: number, intensity: number, color: string) {
  const halo = radius * (2.1 + 1.6 * intensity)
  const glow = context.createRadialGradient(x, y, 0, x, y, halo)
  glow.addColorStop(0, color)
  glow.addColorStop(0.35, color + (intensity > 0.78 ? 'aa' : '56'))
  glow.addColorStop(1, color + '00')
  context.fillStyle = glow
  context.fillRect(x - halo, y - halo, halo * 2, halo * 2)
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fillStyle = color
  context.fill()
  context.beginPath()
  context.arc(x, y, radius * 0.58, 0, Math.PI * 2)
  context.fillStyle = '#fff8f4'
  context.fill()
}

function drawTarget(context: CanvasRenderingContext2D, left: number, tip: number, width: number,
  top: number, bottom: number, step: number, pitchY: number, note: string,
  theme: { highlight: string; text: string; reference: string }, onAxis: boolean, progress: number, pulse: number, opacity = 1) {
  const offscreen = pitchY < top || pitchY > bottom
  const y = Math.max(top, Math.min(bottom, pitchY))
  const label = pitchY < top ? '▲ ' + note : pitchY > bottom ? '▼ ' + note : note
  context.save()
  if (step < 12) context.font = step < 9.5 ? '700 9px system-ui' : '700 10px system-ui'
  const height = targetHeight(step)
  const badgeWidth = step < 12 ? context.measureText(label).width + 8 : offscreen ? 42 : 32
  const x = onAxis ? Math.min(width - 3 - badgeWidth, width - 19 - badgeWidth / 2) : left + 4
  const gold = '#dfaa45'
  context.globalAlpha = opacity
  context.lineWidth = 1
  context.strokeStyle = offscreen ? gold : theme.reference
  if (offscreen) context.setLineDash([4, 4])
  context.beginPath()
  context.moveTo(left, y)
  context.lineTo(onAxis ? x : tip, y)
  context.stroke()
  context.setLineDash([])
  if (progress > 0) {
    const fillTo = left + (tip - left) * progress
    const trail = context.createLinearGradient(left, y, tip, y)
    trail.addColorStop(0, gold + '88')
    trail.addColorStop(1, gold)
    context.strokeStyle = trail
    context.shadowColor = gold
    context.shadowBlur = 7 + 7 * pulse
    context.lineWidth = 2.5 + pulse
    context.lineCap = 'round'
    context.beginPath()
    context.moveTo(left, y)
    context.lineTo(fillTo, y)
    context.stroke()
    context.shadowBlur = 0
  }
  pill(context, x, y - height / 2, badgeWidth, height, theme.highlight)
  if (progress > 0) {
    context.save()
    context.clip()
    context.fillStyle = gold + '77'
    context.fillRect(x, y - height / 2, badgeWidth * progress, height)
    context.restore()
  }
  context.fillStyle = theme.text
  context.fillText(label, x + badgeWidth / 2, y + 0.8)
  context.restore()
}
