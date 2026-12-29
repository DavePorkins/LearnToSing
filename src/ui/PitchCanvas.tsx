import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { micFftSize } from '../audio/audioEngine'
import { LiveBpmDetector } from '../audio/bpmDetector'
import { formatMicrotonalNote, nearestTuningStep, tuningStepsInRange } from '../audio/microtonal'
import { vocalFryThreshold } from '../audio/mpm'
import { musicHoldMs as musicBridgeMs, MusicMelodyTracker } from '../audio/musicMelody'
import type { MusicMelodyFrame } from '../audio/musicMelody'
import { centsBetween, isNoteInScale, midiToHz, octaveEquivalentCents, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { ReferenceSynth } from '../audio/synth'
import { laserColors, themes } from './themes'
import { CanvasControls } from './CanvasControls'
import { loadAnalysisLayers, saveAnalysisLayers, VoiceAnalysisOverlay } from './VoiceAnalysisOverlay'
import type { AnalysisLayer } from './VoiceAnalysisOverlay'
import {
  axisLabels, beatPeriod, clampPitchView, defaultTimeSpan, followPitch, fullPitchView, guideHeight,
  maxTimeSpan, pitchRange, targetHeight, zoomPitchView,
} from './pitchView'
import type { PitchView, ZoomMode } from './pitchView'
import { LiveSpectrogram } from './spectrogram'
import { usePitchGestures } from './usePitchGestures'
import { useSynthPad } from './useSynthPad'
import type { LivePlot } from './usePitchGestures'
import type { Studio } from './useStudio'
import { voiceBridgeMs as bridgeMs } from './useStudio'

const completionMs = 520
const auditionMs = 650
const softPeekMs = 1400

class MusicHistory {
  private readonly frames = new Array<MusicMelodyFrame | undefined>(maxTimeSpan * 50 + 10)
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
  studio, reference, scale, octaveAware, visible, trainer, trainerStatus, onDetectedMidis, importStatus, onImport, padRange, padCompact, onOpenPad, padBlocked,
}: {
  studio: Studio
  padRange?: PitchView
  padCompact?: boolean
  padBlocked?: boolean
  onOpenPad: () => void
  reference?: number
  scale: { rootMidi: number; kind: ScaleKind }
  octaveAware: boolean
  visible: boolean
  trainer?: { target?: number; progress: number; completion?: { midi: number; time: number }; listening: boolean }
  trainerStatus?: string
  onDetectedMidis: (midis: readonly number[]) => void
  importStatus?: 'loading' | 'failed'
  onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const status = importStatus === 'loading' ? t.clipLoading : importStatus === 'failed' ? t.clipFailed : trainerStatus
  const { zoom } = studio
  const [layers, setLayers] = useState(loadAnalysisLayers)
  const canvas = useRef<HTMLCanvasElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const plot = useRef<LivePlot | undefined>(undefined)
  const plotTop = useRef(50)
  const spectrogram = useRef<LiveSpectrogram>(null)
  const [bpmDetector] = useState(() => new LiveBpmDetector())
  const [detectedBpm, setDetectedBpm] = useState<number>()
  const lastDetected = useRef<{ time: number; midis: readonly number[] }>({ time: -Infinity, midis: [] })
  const musicTracker = useRef<MusicMelodyTracker>(null)
  const musicHistory = useRef<MusicHistory>(null)
  const { engine, musicMode } = studio
  const showSpectrogram = Boolean(padRange) || layers.spectrogram || musicMode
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
  }, [onDetectedMidis, studio.mic, visible, musicMode])

  useEffect(() => {
    if (!musicMode) {
      musicTracker.current?.reset()
      musicHistory.current?.clear()
      return
    }
    musicTracker.current ??= new MusicMelodyTracker()
    musicHistory.current ??= new MusicHistory()
    musicTracker.current.reset()
    musicHistory.current.clear()
  }, [musicMode])

  useEffect(() => {
    if (studio.mic !== 'on') {
      musicTracker.current?.reset()
      musicHistory.current?.clear()
    }
  }, [studio.mic])

  function toggleLayer(layer: AnalysisLayer) {
    setLayers(current => {
      const next = { ...current, [layer]: !current[layer] }
      saveAnalysisLayers(next)
      return next
    })
  }
  const view = useRef({ center: 52, last: 0, progress: 0, target: reference, mode: zoom })
  const pitchView = useRef(zoom === 'manual' ? studio.manualPitchView : fullPitchView)
  const peek = useRef<{ range: PitchView; outsideSince?: number } | undefined>(undefined)
  const [peeking, setPeeking] = useState(false)
  const audition = useRef<{ x: number; y: number; midi: number; time: number } | undefined>(undefined)
  const holdVoice = useRef<{ x: number; y: number; midi: number; token: number; synth?: ReferenceSynth; active: boolean }>({
    x: 0, y: 0, midi: 60, token: 0, active: false,
  })
  const beatGrid = useRef({ anchor: 0, period: 0 })

  function stopHoldVoice() {
    const state = holdVoice.current
    state.token++
    if (!state.active) return
    state.active = false
    state.synth?.noteOff(state.midi, 'canvas-hold')
    state.synth = undefined
  }

  useEffect(() => {
    if (!visible) stopHoldVoice()
    return () => stopHoldVoice()
  }, [visible, Boolean(padRange)])

  function clearPeek() {
    peek.current = undefined
    setPeeking(false)
  }

  function fit() {
    clearPeek()
    if (zoom === 'manual') studio.setManualPitchView(fullPitchView)
    studio.setTimeSpanSec(defaultTimeSpan)
  }

  function changeZoom(mode: ZoomMode) {
    if (mode === zoom) return
    clearPeek()
    if (mode === 'manual') studio.setManualPitchView(zoomPitchView(pitchView.current, 1))
    studio.setZoom(mode)
  }

  function adjustPitch(range: PitchView) {
    if (range.min === pitchView.current.min && range.max === pitchView.current.max) return
    pitchView.current = range
    if (zoom === 'manual') studio.setManualPitchView(range)
    else {
      peek.current = { range }
      setPeeking(true)
    }
  }

  const { handlers, isInteracting } = usePitchGestures({
    enabled: !padRange, canvas, plot, range: pitchView, timeSpanSec: studio.timeSpanSec, onPitch: adjustPitch, onTime: studio.setTimeSpanSec,
    onTap: (point, rawMidi) => {
      const { tuning, tuningRootMidi } = studio.settings
      const bounds = plot.current
      const exactMidi = bounds
        ? pitchView.current.max - (point.y - bounds.top) / (bounds.bottom - bounds.top)
          * (pitchView.current.max - pitchView.current.min)
        : rawMidi
      const midi = tuning === '12-edo' ? rawMidi
        : tuning === 'ribbon' ? exactMidi
          : (nearestTuningStep(exactMidi, tuning, tuningRootMidi)?.step.midi ?? rawMidi)
      audition.current = { ...point, midi, time: performance.now() }
      void studio.getSynth().then(synth => synth?.playNote(midi, 0.45))
    },
    onHoldStart: (point, exactMidi) => {
      const { tuning, tuningRootMidi } = studio.settings
      const startMidi = tuning === 'ribbon' ? exactMidi
        : tuning === '12-edo' ? Math.round(exactMidi)
          : (nearestTuningStep(exactMidi, tuning, tuningRootMidi)?.step.midi ?? exactMidi)
      const state = holdVoice.current
      const token = ++state.token
      state.x = point.x
      state.y = point.y
      state.midi = startMidi
      state.active = true
      state.synth = undefined
      void studio.getSynth().then(synth => {
        if (!synth || state.token !== token || !state.active) return
        state.synth = synth
        synth.noteOn(state.midi, 'canvas-hold')
      })
    },
    onHoldMove: (point, exactMidi) => {
      const state = holdVoice.current
      if (!state.active) return
      state.x = point.x
      state.y = point.y
      state.midi = exactMidi
      state.synth?.updateVoicePitch('canvas-hold', exactMidi)
    },
    onHoldEnd: () => stopHoldVoice(),
  })

  const pad = useSynthPad(Boolean(padRange) && visible && !padBlocked, plot, pitchView, studio.getSynth)

  const drawFrame = useEffectEvent((context: CanvasRenderingContext2D, width: number, height: number, now: number) => {
    const { copy, history, settings, resolvedMode } = studio
    const isMusic = studio.musicMode
    const theme = themes[settings.palette][resolvedMode]
    const colors = laserColors[settings.palette][resolvedMode]
    context.clearRect(0, 0, width, height)
    plot.current = undefined
    if (width < 64 || height < 80) return

    const spec = spectrogram.current?.update(now, resolvedMode, isMusic, showSpectrogram)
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

    const left = 9
    const tip = width - 57
    const top = padRange && padCompact ? 12 : plotTop.current
    const bottom = height - (status ? 30 : 14)
    if (tip <= left || bottom <= top) return
    plot.current = { left, tip, top, bottom }
    const period = beatPeriod(settings.bpm)
    const duration = studio.timeSpanSec * 1000
    const xFor = (time: number) => Math.min(tip, tip + (time - now) * (tip - left) / duration)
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
      if (mHist.latest && mHist.latest.frequency > 0 && now - mHist.latest.lastObservedMs < musicBridgeMs) {
        lastVoice = mHist.latest
      }
      for (let i = mHist.length - 1; i >= 0; i--) {
        const frame = mHist.at(i)
        if (!frame || frame.time < now - duration - musicBridgeMs) break
        firstMusic = i
        if (frame.frequency > 0) {
          if (now - frame.time < 700) {
            low = Math.min(low, frame.visualMidi)
            high = Math.max(high, frame.visualMidi)
          }
        }
      }
    } else {
      for (let i = history.length - 1; i >= 0; i--) {
        const frame = history.at(i)
        if (!frame || frame.time < now - duration - bridgeMs) break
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
    const activeBridgeMs = isMusic ? musicBridgeMs : verifying ? probeBridgeMs : bridgeMs
    const live = !liveFry && lastVoice && now - lastVoice.time < activeBridgeMs ? lastVoice : undefined
    if (studio.mic === 'on' && now - lastDetected.current.time >= 85) {
      const micro = settings.tuning !== '12-edo'
      const snap = (midi: number) => micro
        ? Math.round(midi * 20) / 20
        : Math.round(midi)
      const midis: number[] = live ? [snap(live.midi)] : []
      const music = isMusic ? musicHistory.current?.latest : undefined
      if (music && now - music.time < musicBridgeMs) {
        for (const track of music.secondary) {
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
    if (motion.mode !== zoom) {
      motion.mode = zoom
      if (peek.current) clearPeek()
    }
    const peeked = peek.current
    if (peeked) {
      const outOfView = live && (live.visualMidi < peeked.range.min || live.visualMidi > peeked.range.max)
      if (!outOfView || isInteracting()) peeked.outsideSince = undefined
      else {
        peeked.outsideSince ??= now
        if (now - peeked.outsideSince >= softPeekMs) clearPeek()
      }
    }
    if (padRange) pitchView.current = padRange
    else if (zoom === 'manual') pitchView.current = studio.manualPitchView
    else if (peek.current) pitchView.current = peek.current.range
    else {
      const auto = pitchRange(motion.center, guide ?? motion.center, low, high, steady)
      const { min, max } = zoom === 'full' ? fullPitchView : clampPitchView(auto.min, auto.max - auto.min)
      const current = pitchView.current
      const ease = 1 - Math.exp(-elapsed / (min < current.min || max > current.max ? 290 : 580))
      pitchView.current = { min: current.min + (min - current.min) * ease, max: current.max + (max - current.max) * ease }
    }
    const range = pitchView.current
    motion.last = now
    const step = (bottom - top) / (range.max - range.min)
    const yFor = (midi: number) => bottom - (midi - range.min) * step

    if (showSpectrogram) {
      spectrogram.current?.draw(context, { left, tip, top, bottom }, range, now, duration)
    }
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
    context.beginPath()
    context.moveTo(tip + 0.5, top - 4)
    context.lineTo(tip + 0.5, bottom + 5)
    const grid = beatGrid.current
    if (period !== grid.period) {
      const phase = grid.period ? ((now - grid.anchor) % grid.period) / grid.period : 0
      grid.anchor = now - phase * period
      grid.period = period
    }
    const latestBeat = Math.floor((now - grid.anchor) / period)
    for (let beat = Math.ceil((now - duration - grid.anchor) / period); beat <= latestBeat; beat++) {
      const x = xFor(grid.anchor + beat * period)
      context.moveTo(x, top)
      context.lineTo(x, bottom)
    }
    context.stroke()

    const firstNote = Math.ceil(range.min)
    const lastNote = Math.floor(range.max)
    const isGuide = (midi: number) => reference !== undefined &&
      (midi === reference || (octaveAware && (midi - reference) % 12 === 0))
    for (let midi = lastNote; midi >= firstNote; midi--) {
      const y = yFor(midi)
      const primary = midi === reference
      const guided = isGuide(midi)
      const isC = midi % 12 === 0
      const inScale = scale.kind !== 'off' && isNoteInScale(midi, scale.rootMidi, scale.kind)
      if (inScale) {
        const tonic = (midi - scale.rootMidi) % 12 === 0
        context.globalAlpha = tonic ? 0.52 : 0.27
        context.fillStyle = tonic ? theme.highlight : theme.lilac
        context.fillRect(left, y - 2, tip - left, 4)
      }
      context.beginPath()
      context.moveTo(left, y)
      context.lineTo(tip, y)
      context.strokeStyle = guided || inScale ? theme.reference : isC ? theme.border : theme.grid
      context.globalAlpha = guided && !primary ? 0.60 : !guided && inScale ? 0.34 : 1
      if (guided && !primary) context.setLineDash([4, 4])
      context.stroke()
      if (guided && !primary) context.setLineDash([])
      context.globalAlpha = 1
    }

    if (settings.tuning !== '12-edo' && settings.tuning !== 'ribbon') {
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
        context.globalAlpha = microStep.isRoot ? 0.55 : 0.32
        if (!microStep.isRoot) context.setLineDash([2, 4])
        context.stroke()
        context.setLineDash([])
      }
      context.restore()
    }

    const compactLabels = step < 12
    const guidePillH = guideHeight(step)
    context.font = step < 9.5 ? '600 9px system-ui, sans-serif'
      : compactLabels ? '600 10px system-ui, sans-serif' : '600 11px system-ui, sans-serif'
    for (const label of axisLabels(firstNote, lastNote, step, scale, reference, octaveAware)) {
      const y = yFor(label.midi) + label.offsetY
      const text = label.guided || label.isC ? copy.note(label.midi) : copy.pitchClass(label.midi)
      if (label.guided) {
        const w = compactLabels ? context.measureText(text).width + 8 : 36
        pill(context, width - 25 - w / 2, y - guidePillH / 2, w, guidePillH,
          compactLabels ? theme.lilac + '88' : theme.lilac)
        if (compactLabels) {
          context.strokeStyle = theme.reference + '55'
          context.lineWidth = 0.7
          context.stroke()
          context.lineWidth = 1
        }
      } else if (label.inScale && !compactLabels) {
        pill(context, width - 43, y - 7, 36, 14, theme.lilac)
      }
      context.fillStyle = label.guided || label.inScale ? theme.text : theme.muted
      context.fillText(text, width - 25, y)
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
    context.save()
    context.beginPath()
    context.rect(left - 4, top - 4, tip - left + 10, bottom - top + 8)
    context.clip()
    context.lineWidth = 2.8
    context.lineCap = 'round'
    context.lineJoin = 'round'
    if (isMusic && musicHistory.current) {
      const mHist = musicHistory.current
      // 1. Draw scrolling continuous harmony/instrument lines for secondary tracked voices first (under the lead laser).
      const prevSides = new Map<number, { time: number; midi: number }>()
      context.save()
      context.strokeStyle = theme.reference
      context.lineWidth = 2.0
      context.lineCap = 'round'
      for (let i = firstMusic; i < mHist.length; i++) {
        const frame = mHist.at(i)
        if (!frame) continue
        if (!frame.secondary.length) continue
        for (const side of frame.secondary) {
          const prev = prevSides.get(side.id)
          if (prev && frame.time - prev.time < musicBridgeMs && Math.abs(side.midi - prev.midi) < 3.5) {
            context.globalAlpha = Math.max(0.22, Math.min(0.68, 0.65 * side.confidence))
            context.beginPath()
            context.moveTo(xFor(prev.time), yFor(prev.midi))
            context.lineTo(xFor(frame.time), yFor(side.midi))
            context.stroke()
          }
          prevSides.set(side.id, { time: frame.time, midi: side.midi })
        }
      }
      context.restore()

      // 2. Draw primary lead melody laser (breaking cleanly on large discrete jumps instead of vertical zig-zags).
      let previousMusic: MusicMelodyFrame | undefined
      let stroke = ''
      for (let i = firstMusic; i < mHist.length; i++) {
        const frame = mHist.at(i)
        if (!frame) continue
        if (frame.frequency <= 0) {
          if (stroke) context.stroke()
          stroke = ''
          previousMusic = undefined
          continue
        }
        const color = colorFor(frame.brightness)
        if (previousMusic && frame.time - previousMusic.time < musicBridgeMs
          && Math.abs(frame.visualMidi - previousMusic.visualMidi) < 4.5) {
          if (stroke !== color) {
            if (stroke) context.stroke()
            context.beginPath()
            context.strokeStyle = stroke = color
            context.moveTo(xFor(previousMusic.time), yFor(previousMusic.visualMidi))
          }
          context.lineTo(xFor(frame.time), yFor(frame.visualMidi))
        } else if (stroke) {
          context.stroke()
          stroke = ''
        }
        previousMusic = frame
      }
      if (stroke) context.stroke()

      // 3. Draw live head dots & subtle compact note badges for active secondary tones.
      if (live && mHist.latest && mHist.latest.secondary.length) {
        const leadY = pitch !== undefined ? yFor(pitch) : -Infinity
        context.save()
        context.font = '600 10px system-ui, sans-serif'
        for (const side of mHist.latest.secondary) {
          const y = yFor(side.midi)
          if (y < top || y > bottom) continue
          const alpha = Math.max(0.32, Math.min(0.85, 0.85 * side.confidence))
          context.globalAlpha = alpha
          context.strokeStyle = theme.reference
          context.fillStyle = theme.reference
          context.lineWidth = 2.0
          const last = prevSides.get(side.id)
          if (last && now - last.time < musicBridgeMs) {
            context.beginPath()
            context.moveTo(xFor(last.time), y)
            context.lineTo(tip, y)
            context.stroke()
          }
          context.beginPath()
          context.arc(tip, y, 3.0, 0, 2 * Math.PI)
          context.fill()
          if (Math.abs(y - leadY) >= 24) {
            const sideLabel = copy.note(Math.round(side.midi))
            const sw = context.measureText(sideLabel).width + 12
            const sx = Math.max(left, tip - sw - 10)
            const sy = Math.max(top, Math.min(bottom - 16, y - 8))
            pill(context, sx, sy, sw, 16, theme.lilac)
            context.fillStyle = theme.text
            context.fillText(sideLabel, sx + sw / 2, sy + 8)
          }
        }
        context.restore()
      }
    } else {
      let previous: ReturnType<typeof history.at>
      let previousFry: ReturnType<typeof history.at>
      let fryPath: Path2D | undefined
      let stroke = ''
      let checking = false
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
        if (frame.breakTrace || frame.frequency <= 0) {
          if (frame.voiceEvidence === 'verifying') checking = true
          if (frame.breakTrace) {
            checking = false
            if (stroke) context.stroke()
            stroke = ''
            previous = undefined
          }
          continue
        }
        const color = colorFor(frame.brightness)
        if (previous && frame.time - previous.time < (checking ? probeBridgeMs : bridgeMs)) {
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
        checking = false
      }
      if (stroke) context.stroke()
      if (fryPath) {
        context.save()
        context.strokeStyle = theme.trace
        context.globalAlpha = 0.78
        context.lineWidth = 2
        context.setLineDash([3, 3])
        context.stroke(fryPath)
        context.restore()
      }
    }
    if (live && pitch !== undefined) {
      const y = yFor(pitch)
      context.beginPath()
      context.strokeStyle = colorFor(live.brightness)
      context.moveTo(xFor(live.time), y)
      context.lineTo(tip, y)
      context.stroke()
    }
    context.restore()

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
    if (liveFry) {
      const badgeWidth = context.measureText(t.vocalFry).width + 16
      const badgeY = Math.max(top, bottom - 33)
      pill(context, tip - badgeWidth - 8, badgeY, badgeWidth, 18, theme.lilac)
      context.fillStyle = theme.text
      context.fillText(t.vocalFry, tip - badgeWidth / 2 - 8, badgeY + 9)
    }

    if (live && pitch !== undefined) {
      const y = yFor(pitch)
      if (isMusic && musicHistory.current?.latest) {
        const latest = musicHistory.current.latest
        if (latest.time > latest.lastObservedMs) {
          context.globalAlpha = Math.max(0, 1 - (now - latest.lastObservedMs) / musicBridgeMs)
        }
      }
      if (y >= top - 3 && y <= bottom + 3) {
        const energy = Math.min(1, Math.sqrt(live.rms * 11))
        const intensity = Math.max(locked ? 1 : 0, live.stability)
        drawHead(context, tip, y, 2.8 + 1.4 * energy, intensity, locked ? theme.glow : colorFor(live.brightness))
      }
      const arrow = y < top - 3 ? '▲ ' : y > bottom + 3 ? '▼ ' : ''
      const noteText = settings.tuning !== '12-edo'
        ? formatMicrotonalNote(live.midi, settings.tuning, settings.notation, settings.tuningRootMidi)
        : copy.note(Math.round(live.midi))
      const label = arrow + noteText
      const octave = match?.isOctaveMatch ? match.octaveOffset : 0
      const message = octave ? label + ' · ' + t.octaveMatch(octave) : label
      const textWidth = context.measureText(message).width + 16
      const x = Math.max(left, tip - textWidth - 10)
      const badgeAnchor = Math.max(top, Math.min(bottom, y))
      const badgeY = badgeAnchor - top < 18 ? badgeAnchor + 8 : badgeAnchor - 26
      pill(context, x, badgeY, textWidth, 20, locked ? theme.highlight : theme.accent)
      context.fillStyle = locked ? theme.text : theme.accentText
      context.fillText(message, x + textWidth / 2, badgeY + 10)
      context.globalAlpha = 1
    }
    const ping = audition.current
    if (ping) {
      const age = Math.max(0, now - ping.time) / auditionMs
      if (age >= 1) audition.current = undefined
      else {
        context.save()
        context.globalAlpha = 1 - age
        context.strokeStyle = theme.accent
        context.fillStyle = theme.text
        context.lineWidth = 1.5
        context.beginPath()
        context.arc(ping.x, ping.y, 5 + 13 * age, 0, Math.PI * 2)
        context.stroke()
        const label = settings.tuning !== '12-edo'
          ? formatMicrotonalNote(ping.midi, settings.tuning, settings.notation, settings.tuningRootMidi)
          : copy.note(ping.midi)
        const halfWidth = context.measureText(label).width / 2
        const labelX = Math.max(left + halfWidth, Math.min(tip - halfWidth, ping.x))
        context.fillText(label, labelX, Math.max(top + 6, ping.y - 20))
        context.restore()
      }
    }
    const heldVoices = padRange ? Array.from(pad.voices.current.values()) : holdVoice.current.active ? [holdVoice.current] : []
    for (const held of heldVoices) {
      const hy = Math.max(top, Math.min(bottom, yFor(held.midi)))
      const hx = Math.max(left, Math.min(tip, held.x))
      context.save()
      context.strokeStyle = theme.accent
      context.globalAlpha = 0.6
      context.lineWidth = 1.25
      context.setLineDash([4, 4])
      context.beginPath()
      context.moveTo(left, hy)
      context.lineTo(tip, hy)
      context.stroke()
      context.setLineDash([])
      context.globalAlpha = 1
      drawHead(context, hx, hy, 5.5, 0.9, theme.accent)
      const noteText = formatMicrotonalNote(held.midi, settings.tuning === '12-edo' ? 'ribbon' : settings.tuning,
        settings.notation, settings.tuningRootMidi)
      const text = `${noteText} · ${Math.round(midiToHz(held.midi))} Hz`
      const pillW = context.measureText(text).width + 16
      const pillX = Math.max(left, Math.min(tip - pillW, hx - pillW / 2))
      const pillY = hy - top < 34 ? hy + 14 : hy - 34
      pill(context, pillX, pillY, pillW, 20, theme.accent)
      context.fillStyle = theme.accentText
      context.fillText(text, pillX + pillW / 2, pillY + 10)
      context.restore()
    }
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
  }, [visible, padCompact])

  return <section className="pitch-canvas live-pitch-canvas" aria-label={t.pitchTrace}>
    <canvas ref={canvas} aria-hidden="true" {...(padRange ? pad.handlers : handlers)} />
    {!padRange && <VoiceAnalysisOverlay studio={studio} layers={layers} visible={visible} />}
    {status && <p className="canvas-status" role={importStatus === 'failed' ? 'alert' : 'status'}>{status}</p>}
    {(!padRange || !padCompact) && <CanvasControls studio={studio} visible={visible} layers={layers} onToggleLayer={toggleLayer} toolbar={toolbar}
      detectedBpm={detectedBpm} onZoomMode={changeZoom} importBusy={importStatus === 'loading'} onImport={onImport} onOpenPad={padRange ? undefined : onOpenPad} />}
    {!padRange && (peeking || zoom === 'manual' || studio.timeSpanSec !== defaultTimeSpan) && <div className="viewport-controls">
      <button type="button" className="studio-pill" aria-label={t.pitchZoomOut}
        onClick={() => adjustPitch(zoomPitchView(pitchView.current, 1.25))}>−</button>
      <button type="button" className="studio-pill" aria-label={t.pitchZoomIn}
        onClick={() => adjustPitch(zoomPitchView(pitchView.current, 0.8))}>+</button>
      <button type="button" className="studio-pill fit-pill" aria-label={t.resetLiveView} onClick={fit}>↺ {t.fitPitch}</button>
    </div>}
    {trainer?.target !== undefined && <div className="sr-only">
      <span role="status">{t.targetNote} · {studio.copy.note(trainer.target)}{trainer.listening && ' · ' + t.listen}</span>
      <progress value={trainer.progress} max={1} aria-label={t.holdProgress} />
    </div>}
  </section>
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
  const badgeWidth = step < 12 ? context.measureText(label).width + 10 : offscreen ? 49 : 38
  const x = onAxis ? Math.min(width - 5 - badgeWidth, width - 25 - badgeWidth / 2) : left + 4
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
  context.fillText(label, x + badgeWidth / 2, y)
  context.restore()
}
