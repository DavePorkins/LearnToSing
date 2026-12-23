import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { micFftSize } from '../audio/audioEngine'
import { vocalFryThreshold } from '../audio/mpm'
import { musicHoldMs as musicBridgeMs, MusicMelodyTracker } from '../audio/musicMelody'
import type { MusicMelodyFrame } from '../audio/musicMelody'
import { centsBetween, isNoteInScale, midiToHz, octaveEquivalentCents, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import { laserColors, themes } from './themes'
import { CanvasControls } from './CanvasControls'
import { loadAnalysisLayers, saveAnalysisLayers, VoiceAnalysisOverlay } from './VoiceAnalysisOverlay'
import type { AnalysisLayer } from './VoiceAnalysisOverlay'
import { axisLabels, beatPeriod, followPitch, guideHeight, pitchRange, pitchWindowMs, targetHeight } from './pitchView'
import { LiveSpectrogram } from './spectrogram'
import type { Studio } from './useStudio'
import { voiceBridgeMs as bridgeMs } from './useStudio'

const completionMs = 520

class MusicHistory {
  private readonly frames = new Array<MusicMelodyFrame | undefined>(384)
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

export function PitchCanvas({ studio, reference, scale, octaveAware, visible, trainer, trainerStatus }: {
  studio: Studio
  reference?: number
  scale: { rootMidi: number; kind: ScaleKind }
  octaveAware: boolean
  visible: boolean
  trainer?: { target?: number; progress: number; completion?: { midi: number; time: number }; listening: boolean }
  trainerStatus?: string
}) {
  const { t } = studio.copy
  const { zoom } = studio
  const [layers, setLayers] = useState(loadAnalysisLayers)
  const canvas = useRef<HTMLCanvasElement>(null)
  const spectrogram = useRef<LiveSpectrogram>(null)
  const musicTracker = useRef<MusicMelodyTracker>(null)
  const musicHistory = useRef<MusicHistory>(null)
  const { engine, musicMode } = studio
  const showSpectrogram = layers.spectrogram || musicMode
  useEffect(() => {
    if (!visible || !showSpectrogram) return
    spectrogram.current = new LiveSpectrogram(engine)
    return () => { spectrogram.current = null }
  }, [engine, showSpectrogram, visible, musicMode])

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
  const view = useRef({ min: 39, max: 65, center: 52, last: 0, progress: 0, target: reference })
  const drawFrame = useEffectEvent((context: CanvasRenderingContext2D, width: number, height: number, now: number) => {
    const { copy, history, settings, resolvedMode } = studio
    const isMusic = studio.musicMode
    const theme = themes[settings.palette][resolvedMode]
    const colors = laserColors[settings.palette][resolvedMode]
    context.clearRect(0, 0, width, height)
    if (width < 64 || height < 80) return

    const spec = spectrogram.current?.update(now, resolvedMode, isMusic)
    if (spec && isMusic && musicTracker.current && musicHistory.current) {
      musicHistory.current.push(musicTracker.current.analyze(spec.binsDb, spec.sampleRate, micFftSize, spec.time))
    }

    const left = 9
    const tip = width - 57
    const top = 50
    const bottom = height - (trainerStatus ? 30 : 14)
    if (tip <= left || bottom <= top) return
    const period = beatPeriod(settings.bpm)
    const duration = pitchWindowMs(period)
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
    const recentPitch = now - (lastVoice?.time ?? -Infinity) < 700 ? lastVoice?.visualMidi : undefined
    const range = view.current
    const elapsed = range.last ? Math.min(120, now - range.last) : 16
    if (range.target !== reference) {
      range.target = reference
      range.progress = 0
    }
    const guide = reference !== undefined && recentPitch !== undefined && octaveAware
      ? reference + 12 * Math.round((recentPitch - reference) / 12) : reference
    const steady = live !== undefined && guide !== undefined && Math.abs(live.visualMidi - guide) < 0.55
      && high - low < 1.5 && live.stability > 0.65
    const desiredCenter = steady ? guide : recentPitch ?? guide ?? range.center
    range.center = followPitch(range.center, desiredCenter, elapsed, recentPitch !== undefined && !steady ? 2.5 : 0,
      steady ? 480 : 650)
    const next = zoom === 'full' ? { min: 35.5, max: 86.5 }
      : pitchRange(range.center, guide ?? range.center, low, high, steady)
    const { min, max } = next
    const widening = min < range.min || max > range.max
    const ease = 1 - Math.exp(-elapsed / (widening ? 290 : 760))
    range.min += (min - range.min) * ease
    range.max += (max - range.max) * ease
    range.last = now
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
    const latestBeat = Math.floor(now / period)
    for (let beat = Math.ceil((now - duration) / period); beat <= latestBeat; beat++) {
      const x = xFor(beat * period)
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
    range.progress += (targetProgress - range.progress) * (1 - Math.exp(-elapsed / 75))
    if (completion && pulse > 0 && completion.midi !== reference) {
      drawTarget(context, left, tip, width, top, bottom, step, yFor(completion.midi),
        copy.note(completion.midi), theme, 1, pulse, pulse)
    }
    if (reference !== undefined) {
      drawTarget(context, left, tip, width, top, bottom, step, yFor(reference), copy.note(reference),
        theme, range.progress, completion?.midi === reference ? pulse : 0)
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
      const label = arrow + copy.note(Math.round(live.midi))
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
    })
    observer.observe(element)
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
    return () => { observer.disconnect(); cancelAnimationFrame(id) }
  }, [visible])

  return <section className="pitch-canvas" aria-label={t.pitchTrace}>
    <canvas ref={canvas} aria-hidden="true" />
    <VoiceAnalysisOverlay studio={studio} layers={layers} visible={visible} />
    {trainerStatus && <p className="canvas-status" role="status">{trainerStatus}</p>}
    <CanvasControls studio={studio} visible={visible} layers={layers} onToggleLayer={toggleLayer} />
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
  theme: { highlight: string; text: string; reference: string }, progress: number, pulse: number, opacity = 1) {
  const offscreen = pitchY < top || pitchY > bottom
  const y = Math.max(top, Math.min(bottom, pitchY))
  const label = pitchY < top ? '▲ ' + note : pitchY > bottom ? '▼ ' + note : note
  context.save()
  if (step < 12) context.font = step < 9.5 ? '700 9px system-ui' : '700 10px system-ui'
  const height = targetHeight(step)
  const badgeWidth = step < 12 ? context.measureText(label).width + 10 : offscreen ? 49 : 38
  const x = Math.min(width - 5 - badgeWidth, width - 25 - badgeWidth / 2)
  const gold = '#dfaa45'
  context.globalAlpha = opacity
  context.lineWidth = 1
  context.strokeStyle = offscreen ? gold : theme.reference
  if (offscreen) context.setLineDash([4, 4])
  context.beginPath()
  context.moveTo(left, y)
  context.lineTo(x, y)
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
