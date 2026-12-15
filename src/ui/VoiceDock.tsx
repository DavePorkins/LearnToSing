import { useEffect, useEffectEvent, useRef } from 'react'
import { dbFromGain } from '../audio/micOptions'
import { PITCH_TOLERANCE_CENTS } from '../audio/pitchMath'
import { evaluatePitch } from '../curriculum/evaluator'
import type { Studio } from './useStudio'

type TraceProps = Pick<Studio, 'copy' | 'history' | 'settings' | 'live'> & { locked: boolean }

const horizon = 4
const domain = 300

function PitchTrace({ history, live, settings, copy, locked }: TraceProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { targetMidi, octaveFlexible } = settings

  const draw = useEffectEvent(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const scale = Math.min(window.devicePixelRatio || 1, 3)
    const pixelWidth = Math.round(width * scale)
    const pixelHeight = Math.round(height * scale)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.clearRect(0, 0, width, height)
    for (let section = 1; section < 8; section++) {
      const x = section * width / 8
      context.strokeStyle = '#303640'
      context.beginPath()
      context.moveTo(x, 0)
      context.lineTo(x, height)
      context.stroke()
    }

    const y = (cents: number) => height / 2 - cents * (height / 2 - 7) / domain
    for (const cents of [-200, -100, 100, 200]) {
      context.strokeStyle = '#303640'
      context.beginPath()
      context.moveTo(0, y(cents))
      context.lineTo(width, y(cents))
      context.stroke()
    }
    const top = y(PITCH_TOLERANCE_CENTS)
    const bottom = y(-PITCH_TOLERANCE_CENTS)
    context.fillStyle = locked ? '#66d5a74a' : '#81c2a225'
    if (locked) {
      context.shadowBlur = 12
      context.shadowColor = '#7ce9b3'
    }
    context.fillRect(0, top, width, bottom - top)
    context.shadowBlur = 0

    let drawing = false
    let previous = 0
    let tail: { x: number; y: number } | undefined
    context.beginPath()
    for (let i = 0; i < history.frames.length; i++) {
      const frame = history.at(i)
      if (!frame || frame.timestamp < live.now - horizon) continue
      const score = evaluatePitch(frame.frequency, targetMidi, octaveFlexible)
      if (!score) {
        drawing = false
        tail = undefined
        continue
      }
      const x = width - 8 - (live.now - frame.timestamp) * (width - 8) / horizon
      const vertical = y(Math.max(-domain, Math.min(domain, score.cents)))
      if (drawing && frame.timestamp - previous < 0.1) context.lineTo(x, vertical)
      else context.moveTo(x, vertical)
      previous = frame.timestamp
      tail = { x, y: vertical }
      drawing = true
    }
    context.lineWidth = 2
    context.lineJoin = 'round'
    context.strokeStyle = locked ? '#a9ebcb' : '#ddabed'
    context.stroke()
    if (tail) {
      context.beginPath()
      context.arc(tail.x, tail.y, 3, 0, 2 * Math.PI)
      context.fillStyle = context.strokeStyle
      context.fill()
    }
  })

  useEffect(() => { draw() }, [history, live, locked, targetMidi, octaveFlexible])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const observer = new ResizeObserver(() => draw())
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  return <div className="trace">
    <canvas ref={ref} role="img" aria-label={copy.t.pitchTrace} />
    <span className="trace-target">{copy.t.targetTrace} {copy.note(targetMidi)}</span>
    {octaveFlexible && <span className="trace-mode">{copy.t.relativeTrace}</span>}
  </div>
}

export function VoiceDock({ studio, collapsed, onCollapse, openCheck }:
  { studio: Studio; collapsed: boolean; onCollapse: () => void; openCheck: () => void }) {
  const { copy, live, reading, scoring, mic, recording, savingSnapshot } = studio
  const { t } = copy
  const locked = Boolean(scoring && reading?.locked)
  const cents = scoring && reading ? Math.round(reading.cents) : undefined
  const level = Math.max(0, Math.min(1, (dbFromGain(live.frame?.rms ?? 0) + 60) / 60))
  const clarity = live.frame?.clarity ?? 0
  return <aside className="dock" aria-label={t.voiceDock}>
    <div className="dock-inner">
      <div className="dock-heading">
        <h2><span className={'signal-dot ' + (mic === 'on' ? 'signal-active' : '')}
          role="img" aria-label={mic === 'on' ? t.micActive : t.micInactive} />{t.voiceDock}</h2>
        {recording === 'active' && <span className="recording-status"><span className="signal-dot" />{t.recordingLive}</span>}
        {collapsed && reading && <span className="compact-note">{copy.note(reading.midi)} {locked && t.locked}</span>}
        {collapsed && locked && reading?.octaveOffset ? <span className="octave-match">{t.octaveMatch(reading.octaveOffset)}</span> : null}
        <button className="fold" type="button" aria-expanded={!collapsed} aria-controls="dock-monitor"
          aria-label={collapsed ? t.expand : t.collapse} onClick={onCollapse}>
          <span aria-hidden="true">{collapsed ? '⌃' : '⌄'}</span>
        </button>
      </div>
      <div id="dock-monitor" hidden={collapsed}>
        {!collapsed && <div className="dock-monitor">
          <PitchTrace history={studio.history} settings={studio.settings} copy={copy} live={live} locked={locked} />
          <div className="readout">
            <div className="note-line"><span>{t.pitch}</span><strong>{reading ? copy.note(reading.midi) : t.emptyValue}</strong></div>
            <div className={'cents-line ' + (locked ? 'locked' : '')}>
              <span>{cents === undefined ? t.emptyValue : locked ? t.lockCents(cents) : t.cents(cents)}</span>
              <div className="cents-track" aria-hidden="true">
                {cents !== undefined && <span style={{ left: (50 + Math.max(-48, Math.min(48, cents * 0.48))) + '%' }} />}
              </div>
            </div>
            {locked && reading?.octaveOffset ? <div className="octave-match">{t.octaveMatch(reading.octaveOffset)}</div> : null}
            <div className="voice-meters">
              <label>{t.levelShort}<meter aria-label={t.level} min={0} max={1} value={level} /></label>
              <label>{t.clarity}<meter min={0} max={1} value={clarity} /></label>
            </div>
          </div>
        </div>}
      </div>
      <div className="dock-actions">
        <button type="button" className={mic === 'on' ? 'mic-enabled' : 'primary'} disabled={mic === 'starting'}
          aria-pressed={mic === 'on'} onClick={() => mic === 'on' ? studio.stopMic() : void studio.beginMic()}>
          {mic === 'starting' ? t.micStarting : mic === 'on' ? t.micOff : t.micOn}
        </button>
        <button type="button" className={recording === 'active' ? 'recording-button' : ''}
          disabled={recording === 'saving' || (mic !== 'on' && recording === 'idle')} onClick={studio.toggleRecording}>
          {recording === 'active' ? t.stop : recording === 'saving' ? t.saving : t.record}
        </button>
        <button type="button" disabled={mic !== 'on' || savingSnapshot} onClick={() => void studio.saveSnapshot()}>
          {savingSnapshot ? t.saving : t.save5}
        </button>
        <button type="button" onClick={openCheck}>{t.micCheck}</button>
      </div>
    </div>
  </aside>
}
