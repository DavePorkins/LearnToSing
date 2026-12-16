import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { centsBetween, isNoteInScale, midiToHz, octaveEquivalentCents, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import { laserColors, themes } from './themes'
import type { Studio } from './useStudio'

const zoomModes = ['auto', 'full'] as const
const speeds = [0.6, 1, 1.5]
const bridgeMs = 110
const naturalNotes = new Set([0, 2, 4, 5, 7, 9, 11])

export function PitchCanvas({ studio, reference, scale, octaveAware, visible, scoring }: {
  studio: Studio
  reference?: number
  scale: { rootMidi: number; kind: ScaleKind }
  octaveAware: boolean
  visible: boolean
  scoring: boolean
}) {
  const { t } = studio.copy
  const { zoom, setZoom } = studio
  const [speedIndex, setSpeedIndex] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ min: 39, max: 65, center: 52, last: 0, target: reference, changedAt: -Infinity, changedFrom: 52 })
  const drawFrame = useEffectEvent((context: CanvasRenderingContext2D, width: number, height: number, now: number) => {
    const { copy, history, settings, resolvedMode } = studio
    const theme = themes[settings.palette][resolvedMode]
    const colors = laserColors[settings.palette][resolvedMode]
    context.clearRect(0, 0, width, height)
    if (width < 64 || height < 80) return

    const left = 9
    const tip = width - 49
    const top = 56
    const bottom = height - 14
    const duration = 4800 / speeds[speedIndex]
    const xFor = (time: number) => Math.min(tip, tip + (time - now) * (tip - left) / duration)
    let first = history.length
    let lastVoice: ReturnType<typeof history.at>
    for (let i = history.length - 1; i >= 0; i--) {
      const frame = history.at(i)
      if (!frame || frame.time < now - duration - bridgeMs) break
      first = i
      if (frame.frequency > 0) lastVoice ??= frame
    }

    const latest = history.latest
    const liveFry = latest?.frequency === 0 && latest.vocalFry > 0.45 && now - latest.time < bridgeMs
    const live = !liveFry && lastVoice && now - lastVoice.time < bridgeMs ? lastVoice : undefined
    const recentPitch = lastVoice && now - lastVoice.time < 900 ? lastVoice.visualMidi : undefined
    const range = view.current
    if (range.target !== reference) {
      range.target = reference
      range.changedAt = now
      range.changedFrom = range.center
    }
    // Keep the new target in view on a jump. Once the voice settles, an octave-equivalent guide can anchor the view.
    const changing = now - range.changedAt < 450
    const guide = reference !== undefined && recentPitch !== undefined && octaveAware && !changing
      ? reference + 12 * Math.round((recentPitch - reference) / 12) : reference
    range.center = recentPitch ?? (changing && reference !== undefined ? range.changedFrom : guide) ?? range.center
    const anchor = guide ?? range.center
    const center = (range.center + anchor) / 2
    const span = Math.max(12.5, Math.abs(range.center - anchor) + 4)
    const min = zoom === 'full' ? 35.5 : center - span / 2
    const max = zoom === 'full' ? 86.5 : center + span / 2
    const widening = min < range.min || max > range.max
    const ease = range.last ? 1 - Math.exp(-Math.min(150, now - range.last) / (widening ? 120 : 320)) : 1
    range.min += (min - range.min) * ease
    range.max += (max - range.max) * ease
    range.last = now
    const step = (bottom - top) / (range.max - range.min)
    const yFor = (midi: number) => bottom - (midi - range.min) * step

    context.lineWidth = 1
    context.font = '600 11px system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.textAlign = 'center'
    context.strokeStyle = theme.grid
    context.beginPath()
    context.moveTo(tip + 0.5, top - 4)
    context.lineTo(tip + 0.5, bottom + 5)
    for (let time = Math.ceil((now - duration) / 1000) * 1000; time <= now; time += 1000) {
      const x = xFor(time)
      context.moveTo(x, top)
      context.lineTo(x, bottom)
    }
    context.stroke()

    const firstNote = Math.ceil(range.min)
    const lastNote = Math.floor(range.max)
    const isGuide = (midi: number) => reference !== undefined &&
      (midi === reference || (octaveAware && (midi - reference) % 12 === 0))
    const guidePositions: number[] = []
    const octavePositions: number[] = []
    for (let midi = lastNote; midi >= firstNote; midi--) {
      if (isGuide(midi)) guidePositions.push(yFor(midi))
      else if (midi % 12 === 0) octavePositions.push(yFor(midi))
    }
    let nextLabel = -Infinity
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

      if (guided) {
        pill(context, width - 43, y - 8, 36, 16, primary ? theme.highlight : theme.lilac)
      } else {
        if (guidePositions.some(label => Math.abs(label - y) < 14)) continue
        if (!isC && (y < nextLabel || octavePositions.some(label => Math.abs(label - y) < 14))) continue
        if (!isC && !inScale && (step < 7 || (!naturalNotes.has((midi + 120) % 12) && step < 20))) continue
        if (inScale) pill(context, width - 43, y - 7, 36, 14, theme.lilac)
      }
      context.fillStyle = guided || inScale ? theme.text : theme.muted
      context.fillText(guided || isC ? copy.note(midi) : copy.pitchClass(midi), width - 25, y)
      nextLabel = y + 14
    }

    const pitch = live?.visualMidi
    const acceptedPitch = live !== undefined && Math.abs(live.midi - live.visualMidi) < 1
    const targetHz = reference === undefined ? undefined : midiToHz(reference)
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
    let previous: ReturnType<typeof history.at>
    let stroke = ''
    for (let i = first; i < history.length; i++) {
      const frame = history.at(i)
      if (!frame) continue
      if (frame.frequency <= 0) {
        if (frame.vocalFry > 0.45) {
          if (stroke) context.stroke()
          stroke = ''
          previous = undefined
          drawFry(context, xFor(frame.time), bottom, frame.time, frame.vocalFry, theme.trace)
        }
        continue
      }
      const color = colorFor(frame.brightness)
      if (previous && frame.time - previous.time < bridgeMs) {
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
    if (live && pitch !== undefined) {
      const y = yFor(pitch)
      context.beginPath()
      context.strokeStyle = colorFor(live.brightness)
      context.moveTo(xFor(live.time), y)
      context.lineTo(tip, y)
      context.stroke()
    } else if (liveFry) {
      drawFry(context, tip - 1, bottom, now, latest.vocalFry, theme.trace)
    }
    context.restore()

    if (live && pitch !== undefined) {
      const y = yFor(pitch)
      if (y >= top - 3 && y <= bottom + 3) {
        const energy = Math.min(1, Math.sqrt(live.rms * 11))
        const intensity = Math.max(locked ? 1 : 0, live.stability)
        drawHead(context, tip, y, 3.2 + 2.1 * energy, intensity, locked ? theme.glow : colorFor(live.brightness))
      }
      const label = copy.note(Math.round(acceptedPitch ? live.midi : pitch))
      const octave = match?.isOctaveMatch ? match.octaveOffset : 0
      const message = octave ? label + ' · ' + t.octaveMatch(octave) : label
      const textWidth = context.measureText(message).width + 16
      const x = Math.max(left, tip - textWidth - 10)
      const badgeAnchor = Math.max(top, Math.min(bottom, y))
      const badgeY = badgeAnchor - top < 18 ? badgeAnchor + 8 : badgeAnchor - 26
      pill(context, x, badgeY, textWidth, 20, locked ? theme.highlight : theme.accent)
      context.fillStyle = locked ? theme.text : theme.accentText
      context.fillText(message, x + textWidth / 2, badgeY + 10)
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
      const dpr = window.devicePixelRatio || 1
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

  const micOn = studio.mic === 'on'
  const starting = studio.mic === 'starting'
  const micLabel = micOn ? t.muteMic : starting ? t.micStarting : t.unmuteMic
  const speedLabel = t.playbackRate(studio.copy.number(speeds[speedIndex], 1))
  return <section className="pitch-canvas" aria-label={t.pitchTrace}>
    <canvas ref={canvas} aria-hidden="true" />
    <div className="canvas-controls">
      {studio.micUsed && <button className={'mic-button' + (micOn ? '' : ' mic-muted')} type="button" disabled={starting}
        aria-label={micLabel} title={micLabel} onClick={micOn ? studio.stopMic : () => void studio.beginMic()}>
        <span className="mic-symbol" aria-hidden="true" />
        {!micOn && <span className="mute-slash" aria-hidden="true" />}
      </button>}
      <div className="zoom-pills pills" role="group" aria-label={t.zoom}>
        {zoomModes.map(mode => <button key={mode} type="button" aria-pressed={mode === zoom}
          onClick={() => setZoom(mode)}>{t.zooms[mode]}</button>)}
      </div>
      <button type="button" className="speed-pill" aria-label={t.traceSpeed + ' · ' + speedLabel} title={t.traceSpeed}
        onClick={() => setSpeedIndex(index => (index + 1) % speeds.length)}>{speedLabel}</button>
      <RecordButton studio={studio} />
    </div>
    {!studio.micUsed && !micOn && <button type="button" className="start-mic" disabled={starting} onClick={() => void studio.beginMic()}>
      <span className="mic-symbol" aria-hidden="true" />
      {starting ? t.micStarting : t.tapMic}
    </button>}
  </section>
}

function RecordButton({ studio }: { studio: Studio }) {
  const { t, clock } = studio.copy
  const active = studio.recording === 'active'
  const saving = studio.recording === 'saving'
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (!active) return
    const update = () => setSeconds(Math.floor((performance.now() - studio.recordedAt) / 1000))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [active, studio.recordedAt])
  const label = active ? t.recordTime(clock(seconds)) : saving ? t.saving : t.record
  return <div className="record-controls">
    {active && <output className="record-timer" aria-live="off">{clock(seconds)}</output>}
    <span className="sr-only" role="status">{studio.clipSaved && t.clipSaved}</span>
    <button type="button" className="record-button" disabled={saving || (!active && studio.mic !== 'on')}
      aria-pressed={active} aria-label={label} title={label} onClick={studio.toggleRecording}>
      {studio.clipSaved ? <span className="record-check" aria-hidden="true">✓</span>
        : <span className={active || saving ? 'record-square' : 'record-dot'} aria-hidden="true" />}
    </button>
  </div>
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

function drawFry(context: CanvasRenderingContext2D, x: number, bottom: number, time: number, amount: number, color: string) {
  const amplitude = 1.5 + 2.5 * amount
  const y = bottom - 3 + Math.sin(time / 18) * amplitude
  context.fillStyle = color
  context.globalAlpha = 0.28 + amount * 0.23
  context.fillRect(x, y, 2, 2)
  context.globalAlpha = 1
}
