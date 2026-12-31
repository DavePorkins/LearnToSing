import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { timbres } from '../audio/synth'
import { maxBpm } from '../storage/db'
import { BoxToolIcon, BrushToolIcon, MagnetIcon, SliceToolIcon, TimbreIcon } from './TimbreIcon'
import type { SampleTool } from './useLiveSampler'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const

export function CanvasControls({
  studio, toolbar, importBusy, onImport, pianoOpen, onTogglePiano,
  sampleTool, onSelectSampleTool, onSelectSoundBrush,
  pianoSnap = false, onTogglePianoSnap, padPin = false, onTogglePadPin, clearCount = 0, onClearPinned, onReturnToLive,
}: {
  studio: Studio; pianoOpen: boolean; onTogglePiano: () => void
  sampleTool?: SampleTool
  onSelectSampleTool: (tool: SampleTool) => void
  onSelectSoundBrush: () => void
  pianoSnap?: boolean; onTogglePianoSnap?: () => void
  padPin?: boolean; onTogglePadPin?: () => void
  clearCount?: number; onClearPinned?: () => void
  onReturnToLive?: () => void
  toolbar: RefObject<HTMLDivElement | null>; importBusy: boolean; onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const micOn = studio.mic === 'on'
  const starting = studio.mic === 'starting'
  const filePicker = useRef<HTMLInputElement>(null)
  return <div className="canvas-controls" ref={toolbar}>
    <div className="canvas-tool-scroll">
      <button type="button" className="studio-pill piano-toggle" aria-pressed={pianoOpen} aria-expanded={pianoOpen} onClick={onTogglePiano}
        aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}>
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M12 5v14M16.5 5v14"/><path d="M7.5 5v7M16.5 5v7" strokeWidth="3" />
        </svg>
      </button>
      <button type="button" className="studio-pill trainer-pill" aria-label={t.trainer} title={t.trainer}
        aria-expanded={studio.trainerOpen} onClick={() => studio.setTrainerOpen(!studio.trainerOpen)}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 10a7 7 0 1 1 14 0c0 3-2.1 4.1-3.5 5.6S14.3 21 11 21a3 3 0 0 1-3-3" />
          <path d="M8.5 10a3.5 3.5 0 1 1 7 0c0 2.4-3 2.6-3 4.5" />
        </svg>
      </button>
      <BrushPalette studio={studio} sampleTool={sampleTool}
        onSelectSampleTool={onSelectSampleTool} onSelectSoundBrush={onSelectSoundBrush} />
      {/* Independent Modifiers: consistent across tools! */}
      {onTogglePianoSnap && <button type="button" className="studio-pill snap-toggle-pill"
        aria-pressed={pianoSnap}
        aria-label={t.livePianoSnapToggle(pianoSnap)}
        title={t.livePianoSnapToggle(pianoSnap)}
        onClick={onTogglePianoSnap}>
        <MagnetIcon />
      </button>}
      {sampleTool === undefined && onTogglePadPin && <button type="button" className="studio-pill pin-tool-pill"
        aria-pressed={padPin} aria-label={t.pinSpectrum} title={t.pinSpectrum}
        onClick={onTogglePadPin}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z" />
        </svg>
        <span className="pin-tool-label">{t.pinShort}</span>
      </button>}
      <button type="button" className="studio-pill trace-toggle-pill"
        aria-pressed={studio.layers.pitchTrace}
        aria-label={t.pitchTraceToggle(studio.layers.pitchTrace)}
        title={t.pitchTraceToggle(studio.layers.pitchTrace)}
        onClick={() => studio.toggleLayer('pitchTrace')}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 16c3.5-8 6.5-8 9.5-2s4.5 2 6.5-4" />
          <circle cx="19.5" cy="9.5" r="2.2" fill="currentColor" />
        </svg>
      </button>
      {clearCount > 0 && onClearPinned && <button type="button" className="studio-pill clear-active-pill"
        aria-label={t.clearAllLoops} title={t.clearAllLoops} onClick={onClearPinned}>× {clearCount}</button>}
      {!micOn && <button data-mic-toggle type="button" className="mic-button mic-muted" disabled={starting}
          aria-label={starting ? t.micStarting : t.unmuteMic}
          title={t.micOff} aria-pressed={false}
          onClick={() => void studio.beginMic()}>
          <span className="mic-symbol" aria-hidden="true" />
          <span className="mute-slash" aria-hidden="true" />
        </button>}
    </div>
    <div className="capture-controls">
      {onReturnToLive && <LiveReturnButton studio={studio} onClick={onReturnToLive} />}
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
  </div>
}

export function BrushPalette({ studio, sampleTool, onSelectSampleTool, onSelectSoundBrush, zen = false }: {
  studio: Studio; sampleTool?: SampleTool; onSelectSampleTool: (tool: SampleTool) => void
  onSelectSoundBrush: () => void; zen?: boolean
}) {
  const { t } = studio.copy
  const tools = [
    { tool: 'slice', label: t.sampleSlice, hint: t.sampleSliceHint, Icon: SliceToolIcon },
    { tool: 'brush', label: t.sampleBrush, hint: t.sampleBrushHint, Icon: BrushToolIcon },
    { tool: 'box', label: t.sampleBox, hint: t.sampleBoxHint, Icon: BoxToolIcon },
  ] as const
  return <div className={'brush-island segmented-control' + (zen ? ' zen-capsule' : '')} role="group" aria-label={t.toolPalette}>
    <InstrumentButtons studio={studio} active={sampleTool === undefined} onSelect={onSelectSoundBrush} />
    {tools.map(({ tool, label, hint, Icon }, index) => <button key={tool} type="button"
      data-group-start={index === 0 || undefined} aria-label={label} title={hint}
      aria-pressed={sampleTool === tool} onClick={() => onSelectSampleTool(tool)}>
      <Icon size={15} />
    </button>)}
  </div>
}

export function InstrumentButtons({ studio, active = true, onSelect }: {
  studio: Studio; active?: boolean; onSelect?: () => void
}) {
  const { t } = studio.copy
  return <>
    {timbres.map(value => <button key={value} type="button" aria-label={t.instruments[value]} title={t.instruments[value]}
      aria-pressed={active && studio.settings.timbre === value} onClick={() => {
        studio.updateSettings({ timbre: value })
        onSelect?.()
      }}><TimbreIcon timbre={value} size={15} /></button>)}
  </>
}

export function LiveReturnButton({ studio, onClick }: { studio: Studio; onClick: () => void }) {
  const { t } = studio.copy
  return <button type="button" className="studio-pill live-return-pill"
    aria-label={t.returnToLive} title={t.returnToLive} onClick={onClick}>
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
