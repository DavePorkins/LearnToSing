import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { centsBetween, isNoteInScale, octaveEquivalentCents, midiToHz, PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import { themes } from './themes'
import type { Studio } from './useStudio'

const zoomModes = ['auto', 'full', 'detail'] as const
const traceDuration = 4800
const bridgeMs = 140
const traceOpacity = [0.35, 0.62, 1]

export function PitchCanvas({ studio, reference, scale, octaveAware, visible, scoring }: {
  studio: Studio
  reference?: number
  scale: { rootMidi: number; kind: ScaleKind }
  octaveAware: boolean
  visible: boolean
  scoring: boolean
}) {
  const { t } = studio.copy
  const [zoom, setZoom] = useState<(typeof zoomModes)[number]>('auto')
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ min: 39, max: 65, last: 0 })
  const current = useEffectEvent((context: CanvasRenderingContext2D, width: number, height: number, now: number) => {
    const { copy, history, settings } = studio
    const theme = themes[settings.palette][settings.colorMode]
    context.clearRect(0, 0, width, height)
    if (width < 64 || height < 80) return
    const gridRight = width - 49
    const left = 11
    const tip = gridRight
    const top = 54
    const bottom = height - 14
    const speed = (tip - left) / traceDuration
    const recent = history.latest?.time ?? -Infinity
    let first = history.length
    let min = 39
    let max = 65
    let lastVoice: ReturnType<typeof history.at>
    for (let i = history.length - 1; i >= 0; i--) {
      const frame = history.at(i)
      if (!frame || frame.time < now - traceDuration - bridgeMs) break
      first = i
      if (frame.frequency <= 0) continue
      lastVoice ??= frame
      min = Math.min(min, frame.midi - 1.5)
      max = Math.max(max, frame.midi + 1.5)
    }
    const live = lastVoice && now - lastVoice.time < bridgeMs && now - recent < bridgeMs
      ? lastVoice : undefined
    const livePitch = live?.midi
    if (reference !== undefined) {
      min = Math.min(min, reference - 1.5)
      max = Math.max(max, reference + 1.5)
    }
    if (zoom === 'full') {
      min = 35.5
      max = 86.5
    } else if (zoom === 'detail') {
      const center = octaveAware ? livePitch ?? reference ?? 55 : reference ?? livePitch ?? 55
      min = center - 8
      max = center + 8
    }
    const range = view.current
    const ease = range.last ? 1 - Math.exp(-Math.min(150, now - range.last) / 170) : 1
    range.min += (min - range.min) * ease
    range.max += (max - range.max) * ease
    range.last = now
    const yFor = (midi: number) => bottom - (midi - range.min) * (bottom - top) / (range.max - range.min)
    const xFor = (time: number) => tip + (time - now) * speed

    context.lineWidth = 1
    context.font = '600 11px system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.textAlign = 'center'
    context.strokeStyle = theme.grid
    context.beginPath()
    context.moveTo(gridRight + 0.5, top - 4)
    context.lineTo(gridRight + 0.5, bottom + 5)
    for (let time = Math.floor(now / 1000) * 1000 - traceDuration; xFor(time) <= gridRight; time += 1000) {
      const x = xFor(time)
      if (x < left) continue
      context.moveTo(x, top)
      context.lineTo(x, bottom)
    }
    context.stroke()

    const firstNote = Math.ceil(range.min)
    const lastNote = Math.floor(range.max)
    let nextLabel = -Infinity
    // Work downward so an adjacent grid label never covers an octave badge.
    for (let midi = lastNote; midi >= firstNote; midi--) {
      const y = yFor(midi)
      const primary = midi === reference
      const isGuide = primary || (octaveAware && reference !== undefined && (midi - reference) % 12 === 0)
      const inScale = scale.kind !== 'off' && isNoteInScale(midi, scale.rootMidi, scale.kind)
      if (inScale) {
        const tonic = (midi - scale.rootMidi) % 12 === 0
        context.globalAlpha = tonic ? 0.52 : 0.27
        context.fillStyle = tonic ? theme.highlight : theme.lilac
        context.fillRect(left, y - 2, width - left - 6, 4)
        context.globalAlpha = 1
      }
      context.beginPath()
      context.moveTo(left, y)
      context.lineTo(gridRight, y)
      context.strokeStyle = isGuide || inScale ? theme.reference : theme.grid
      context.globalAlpha = isGuide && !primary ? 0.60 : !isGuide && inScale ? 0.34 : 1
      if (isGuide && !primary) context.setLineDash([4, 4])
      context.stroke()
      if (isGuide && !primary) context.setLineDash([])
      context.globalAlpha = 1
      if (isGuide) {
        pill(context, width - 43, y - 8, 36, 16, primary ? theme.highlight : theme.lilac)
        context.fillStyle = theme.text
      } else {
        if (y < nextLabel || nearGuide(y, midi, reference, octaveAware, firstNote, lastNote, yFor)) continue
        const compressed = (bottom - top) / (range.max - range.min) < 15
        if ((zoom === 'full' || compressed) && midi % 12 !== 0 && !inScale) continue
        if (inScale) pill(context, width - 43, y - 7, 36, 14, theme.lilac)
        context.fillStyle = inScale ? theme.text : theme.muted
      }
      context.fillText(copy.note(midi), width - 25, y)
      nextLabel = y + 15
    }

    const targetHz = reference === undefined ? undefined : midiToHz(reference)
    const match = scoring && live && targetHz !== undefined && octaveAware
      ? octaveEquivalentCents(live.frequency, targetHz) : undefined
    const locked = Boolean(match?.isOctaveMatch || (scoring && !octaveAware && live && targetHz !== undefined
      && Math.abs(centsBetween(live.frequency, targetHz)) <= PITCH_TOLERANCE_CENTS))
    context.save()
    context.beginPath()
    context.rect(left - 4, top - 4, gridRight - left + 10, bottom - top + 8)
    context.clip()

    context.strokeStyle = theme.trace
    context.lineWidth = 2.5
    context.lineCap = 'round'
    for (let band = 0; band < traceOpacity.length; band++) {
      context.globalAlpha = traceOpacity[band]
      context.beginPath()
      let previous: ReturnType<typeof history.at>
      for (let i = first; i < history.length; i++) {
        const frame = history.at(i)
        if (!frame || frame.frequency <= 0) continue
        if (previous) {
          const gap = frame.time - previous.time
          const clarity = Math.min(frame.clarity, previous.clarity)
          const segmentBand = gap > 33 || clarity < 0.65 ? 0 : clarity < 0.84 ? 1 : 2
          if (gap < bridgeMs && segmentBand === band) {
            context.moveTo(Math.min(tip, xFor(previous.time)), yFor(previous.midi))
            context.lineTo(Math.min(tip, xFor(frame.time)), yFor(frame.midi))
          }
        }
        previous = frame
      }
      context.stroke()
    }
    if (live && livePitch !== undefined && livePitch >= range.min && livePitch <= range.max) {
      const y = yFor(livePitch)
      context.globalAlpha = Math.max(0.2, 1 - Math.max(0, now - live.time - 24) / bridgeMs)
      context.beginPath()
      context.moveTo(Math.min(tip, xFor(live.time)), y)
      context.lineTo(tip, y)
      context.stroke()
      context.beginPath()
      context.shadowColor = locked ? theme.glow : theme.trace
      context.shadowBlur = locked ? 16 : 9
      context.fillStyle = theme.trace
      context.arc(tip, y, 4.5, 0, Math.PI * 2)
      context.fill()
    }
    context.restore()

    if (live && livePitch !== undefined) {
      const y = Math.max(top, Math.min(bottom, yFor(livePitch)))
      const label = copy.note(Math.round(livePitch))
      const octave = match?.isOctaveMatch ? match.octaveOffset : 0
      const message = octave ? label + ' · ' + t.octaveMatch(octave) : label
      const textWidth = context.measureText(message).width + 16
      const x = Math.max(left, tip - textWidth - 8)
      const badgeY = y - 25 < 44 ? y + 7 : y - 25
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
      const scale = window.devicePixelRatio || 1
      const pixelsWide = Math.round(width * scale)
      const pixelsHigh = Math.round(height * scale)
      if (element.width !== pixelsWide || element.height !== pixelsHigh) {
        element.width = pixelsWide
        element.height = pixelsHigh
      }
      context.setTransform(scale, 0, 0, scale, 0, 0)
      current(context, width, height, now)
      id = requestAnimationFrame(draw)
    }
    id = requestAnimationFrame(draw)
    return () => { observer.disconnect(); cancelAnimationFrame(id) }
  }, [visible])

  const micOn = studio.mic === 'on'
  const starting = studio.mic === 'starting'
  const micLabel = micOn ? t.muteMic : starting ? t.micStarting : t.unmuteMic
  return <section className="pitch-canvas" aria-label={t.pitchTrace}>
    <canvas ref={canvas} aria-hidden="true" onClick={() => { if (!micOn && !starting) void studio.beginMic() }} />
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
      {studio.recording !== 'active' && <button type="button" className="record-button"
        disabled={studio.recording === 'saving' || !micOn}
        aria-label={studio.recording === 'saving' ? t.saving : t.record}
        title={studio.recording === 'saving' ? t.saving : t.record} onClick={studio.toggleRecording}>
        <span className="record-dot" aria-hidden="true" />
      </button>}
    </div>
    {!studio.micUsed && !micOn && <button type="button" className="start-mic" disabled={starting} onClick={() => void studio.beginMic()}>
      <span className="mic-symbol" aria-hidden="true" />
      {starting ? t.micStarting : t.tapMic}
    </button>}
  </section>
}

function pill(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, fill: string) {
  context.beginPath()
  context.roundRect(x, y, width, height, Math.min(height / 2, width / 2))
  context.fillStyle = fill
  context.fill()
}

function nearGuide(y: number, midi: number, reference: number | undefined, octaveAware: boolean,
  min: number, max: number, yFor: (midi: number) => number) {
  if (reference === undefined) return false
  const guide = octaveAware ? reference + Math.round((midi - reference) / 12) * 12 : reference
  return guide >= min && guide <= max && Math.abs(y - yFor(guide)) < 14
}
