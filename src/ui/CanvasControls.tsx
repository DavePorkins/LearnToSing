import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { timbres } from '../audio/synth'
import { maxBpm } from '../storage/db'
import { BoxToolIcon, BrushToolIcon, MagnetIcon, SliceToolIcon, TimbreIcon } from './TimbreIcon'
import type { SampleTool } from './useLiveSampler'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const

export function CanvasControls({
  studio, toolbar, brush, importBusy, onImport, sampleTool, onSelectSampleTool, onExitZen, zen = false,
}: {
  brush: BrushSettings
  studio: Studio; toolbar: RefObject<HTMLDivElement | null>
  importBusy: boolean; onImport: (file: File) => void; zen?: boolean; onExitZen?: () => void
  sampleTool?: SampleTool; onSelectSampleTool: (tool: SampleTool) => void
}) {
  const { t } = studio.copy
  const starting = studio.mic === 'starting'
  const filePicker = useRef<HTMLInputElement>(null)
  const tools = [
    { tool: 'slice', label: t.sampleSlice, hint: t.sampleSliceHint, Icon: SliceToolIcon },
    { tool: 'brush', label: t.sampleBrush, hint: t.sampleBrushHint, Icon: BrushToolIcon },
    { tool: 'box', label: t.sampleBox, hint: t.sampleBoxHint, Icon: BoxToolIcon },
  ] as const
  return <div className={'canvas-controls' + (zen ? ' zen-toolbar' : '')} ref={toolbar}>
    <div className={'sample-tools segmented-control' + (zen ? ' zen-capsule' : '')} role="group" aria-label={t.toolPalette}>
      {tools.map(({ tool, label, hint, Icon }) => <button key={tool} type="button" aria-label={label} title={hint}
        aria-pressed={sampleTool === tool} onClick={() => onSelectSampleTool(tool)}>
        <Icon size={15} />
      </button>)}
    </div>
    <div className={"capture-controls" + (zen ? " zen-capture-controls" : "")}>
      {studio.mic !== 'on' && <button data-mic-toggle type="button" className="mic-button mic-muted" disabled={starting}
        aria-label={starting ? t.micStarting : t.unmuteMic} title={t.micOff} onClick={() => void studio.beginMic()}>
        <span className="mic-symbol" aria-hidden="true" />
        <span className="mute-slash" aria-hidden="true" />
      </button>}
      <input hidden ref={filePicker} type="file" accept="audio/*" disabled={importBusy || studio.recording !== 'idle'}
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onImport(file)
        }} />
      <button type="button" className="studio-pill import-pill" disabled={importBusy || studio.recording !== 'idle'}
        aria-label={t.importAudio} title={t.importAudio} onClick={() => filePicker.current?.click()}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 19V6h6l2 2h10v2m-18 9 3-8h16l-3 8H3Z" /></svg>
        <span className="import-pill-label">{t.importAudio}</span>
      </button>
      <RecordButton studio={studio} disabled={importBusy} />
    </div>
    {zen && onExitZen && <div className="zen-actions zen-capsule segmented-control">
      <button type="button" aria-label={t.zenModeOff} title={t.zenModeOff} onClick={onExitZen}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>}
    {sampleTool === 'brush' && <BrushWidth studio={studio} brush={brush} />}
  </div>
}

type BrushSettings = { width: number; change: (value: number) => void }

export function BrushWidth({ studio, brush }: { studio: Studio; brush: BrushSettings }) {
  const { t } = studio.copy
  return <label className="brush-width">{t.brushWidth}
    <input type="range" min={2} max={24} step={1} value={brush.width}
      aria-valuetext={brush.width + ' ' + t.brushUnit} onChange={event => brush.change(event.currentTarget.valueAsNumber)} />
    <span>{brush.width} {t.brushUnit}</span>
  </label>
}

export function InstrumentPalette({ studio, onSelect, padPin, onTogglePadPin, pianoSnap, onTogglePianoSnap, sampleActive, zen }: {
  studio: Studio; onSelect: () => void; padPin: boolean; onTogglePadPin?: () => void
  pianoSnap: boolean; onTogglePianoSnap: () => void; sampleActive: boolean; zen: boolean
}) {
  const { t } = studio.copy
  return <div className={'instrument-tools segmented-control' + (zen ? ' zen-capsule' : '')}
    role="group" aria-label={t.timbre}>
    <InstrumentButtons studio={studio} onSelect={onSelect} />
    {onTogglePadPin && <button type="button" className="pin-tool-pill instrument-divider" aria-pressed={padPin}
      disabled={sampleActive} aria-label={t.pinSpectrum} title={t.pinSpectrum} onClick={onTogglePadPin}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1z" />
      </svg>
    </button>}
    <button type="button" className={onTogglePadPin ? 'snap-toggle-pill' : 'snap-toggle-pill instrument-divider'}
      aria-pressed={pianoSnap} aria-label={t.livePianoSnapToggle(pianoSnap)}
      title={t.livePianoSnapToggle(pianoSnap)} onClick={onTogglePianoSnap}>
      <MagnetIcon />
    </button>
  </div>
}

export function KeyboardToggle({ studio, pianoOpen, onTogglePiano }: {
  studio: Studio; pianoOpen: boolean; onTogglePiano: () => void
}) {
  const { t } = studio.copy
  return <button type="button" className="studio-pill piano-toggle" aria-pressed={pianoOpen}
    aria-expanded={pianoOpen} onClick={onTogglePiano}
    aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="6" width="19" height="12" rx="1.5" />
      <path d="M7.25 6v12M12 6v12M16.75 6v12" />
      <path d="M7.25 6.5v4M16.75 6.5v4" strokeWidth="2.8" />
    </svg>
  </button>
}

export function SpectrumDisplayButtons({ studio }: { studio: Studio }) {
  const { t } = studio.copy
  return <div className="segmented-control spectrum-display-buttons">
    <button type="button" className="trainer-pill" aria-label={t.trainer} title={t.trainer}
      aria-expanded={studio.trainerOpen} onClick={() => studio.setTrainerOpen(!studio.trainerOpen)}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 10a7 7 0 1 1 14 0c0 3-2.1 4.1-3.5 5.6S14.3 21 11 21a3 3 0 0 1-3-3" />
        <path d="M8.5 10a3.5 3.5 0 1 1 7 0c0 2.4-3 2.6-3 4.5" />
      </svg>
    </button>
    <button type="button" aria-pressed={studio.layers.pitchTrace}
      aria-label={t.pitchTraceToggle(studio.layers.pitchTrace)} title={t.pitchTraceToggle(studio.layers.pitchTrace)}
      onClick={() => studio.toggleLayer('pitchTrace')}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 16c3.5-8 6.5-8 9.5-2s4.5 2 6.5-4" />
        <circle cx="19.5" cy="9.5" r="2.2" fill="currentColor" />
      </svg>
    </button>
  </div>
}

export function InstrumentButtons({ studio, onSelect }: {
  studio: Studio; onSelect?: () => void
}) {
  const { t } = studio.copy
  return <>
    {timbres.map(value => <button key={value} type="button" aria-label={t.instruments[value]} title={t.instruments[value]}
      aria-pressed={studio.settings.timbre === value} onClick={() => {
        studio.updateSettings({ timbre: value })
        onSelect?.()
      }}><TimbreIcon timbre={value} size={15} /></button>)}
  </>
}

export function LiveReturnButton({ studio, live, onClick }: { studio: Studio; live: boolean; onClick: () => void }) {
  const { t } = studio.copy
  return <button type="button" className="studio-pill live-return-pill"
    aria-label={t.returnToLive} title={t.returnToLive} aria-pressed={live} onClick={onClick}>
    <span className="live-return-dot" aria-hidden="true" />{t.liveShort}
  </button>
}

function RecordButton({ studio, disabled }: { studio: Studio; disabled: boolean }) {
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
  return <>
    {active && <output className="record-timer" aria-live="off">{clock(seconds)}</output>}
    <span className="sr-only" role="status">{studio.clipSaved && t.clipSaved}</span>
    <button type="button" className="record-button" disabled={disabled || saving || (!active && studio.mic !== 'on')}
      aria-pressed={active} aria-label={label} title={label} onClick={studio.toggleRecording}>
      {studio.clipSaved ? <span className="record-check" aria-hidden="true">✓</span>
        : <span className={active || saving ? 'record-square' : 'record-dot'} aria-hidden="true" />}
    </button>
  </>
}
