import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { timbres } from '../audio/synth'
import type { Timbre } from '../audio/synth'
import { maxBpm } from '../storage/db'
import { BoxToolIcon, BrushToolIcon, MagnetIcon, SliceToolIcon, TimbreIcon } from './TimbreIcon'
import type { SampleTool } from './useLiveSampler'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const

export function CanvasControls({
  studio, toolbar, importBusy, onImport, pianoOpen, onTogglePiano,
  sampleTool, onSelectSampleTool, onSelectSoundBrush,
  pianoSnap = false, onTogglePianoSnap, padHold = false, onTogglePadHold, clearCount = 0, onClearPinned,
}: {
  studio: Studio; pianoOpen: boolean; onTogglePiano: () => void
  sampleTool?: SampleTool
  onSelectSampleTool: (tool: SampleTool) => void
  onSelectSoundBrush: (timbre?: Timbre) => void
  pianoSnap?: boolean; onTogglePianoSnap?: () => void
  padHold?: boolean; onTogglePadHold?: () => void
  clearCount?: number; onClearPinned?: () => void
  toolbar: RefObject<HTMLDivElement | null>; importBusy: boolean; onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const micOn = studio.mic === 'on'
  const starting = studio.mic === 'starting'
  const filePicker = useRef<HTMLInputElement>(null)
  const brushWrap = useRef<HTMLDivElement>(null)
  const [brushPickerOpen, setBrushPickerOpen] = useState(false)
  const currentTimbre = studio.settings.timbre
  const sampleActive = sampleTool !== undefined

  useEffect(() => {
    if (!brushPickerOpen) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !brushWrap.current?.contains(event.target)) setBrushPickerOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setBrushPickerOpen(false) }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [brushPickerOpen])

  const sampleButtons = (size: number) => <>
    <button type="button" aria-pressed={sampleTool === 'slice'} aria-label={t.sampleSlice} title={t.sampleSliceHint}
      onClick={() => { setBrushPickerOpen(false); onSelectSampleTool('slice') }}>
      <SliceToolIcon size={size} />
    </button>
    <button type="button" aria-pressed={sampleTool === 'brush'} aria-label={t.sampleBrush} title={t.sampleBrushHint}
      onClick={() => { setBrushPickerOpen(false); onSelectSampleTool('brush') }}>
      <BrushToolIcon size={size} />
    </button>
    <button type="button" aria-pressed={sampleTool === 'box'} aria-label={t.sampleBox} title={t.sampleBoxHint}
      onClick={() => { setBrushPickerOpen(false); onSelectSampleTool('box') }}>
      <BoxToolIcon size={size} />
    </button>
  </>

  return <div className="canvas-controls" ref={toolbar}>
    <button type="button" className="studio-pill piano-toggle" aria-pressed={pianoOpen} aria-expanded={pianoOpen} onClick={onTogglePiano}
      aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}>
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M12 5v14M16.5 5v14"/><path d="M7.5 5v7M16.5 5v7" strokeWidth="3" />
      </svg>
    </button>
    <button type="button" className="studio-pill trainer-pill" aria-label={t.trainer} title={t.trainer}
      aria-expanded={studio.trainerOpen} onClick={() => studio.setTrainerOpen(!studio.trainerOpen)}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="8.2" />
        <circle cx="12" cy="12" r="4.3" />
        <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      </svg>
      <span className="trainer-pill-label">{t.trainer}</span>
    </button>
    {/* Flat unified Tool Palette: 3 clear Sample tools (Slice | Brush | Box) + Instruments (flat on desktop, picker on mobile). */}
    <div className="brush-palette" ref={brushWrap}>
      <div className="brush-island brush-island-wide segmented-control" role="group" aria-label={t.toolPalette}>
        {sampleButtons(15)}
        {timbres.map((value, idx) => (
          <button key={value} type="button" data-group-start={idx === 0 || undefined}
            aria-pressed={!sampleActive && currentTimbre === value}
            aria-label={t.instruments[value]} title={t.instruments[value]}
            onClick={() => {
              setBrushPickerOpen(false)
              studio.updateSettings({ timbre: value })
              onSelectSoundBrush(value)
            }}>
            <TimbreIcon timbre={value} size={15} />
          </button>
        ))}
      </div>
      <div className="brush-island brush-island-compact segmented-control" role="group" aria-label={t.toolPalette}>
        {sampleButtons(14)}
        <button type="button" data-group-start="true" aria-pressed={!sampleActive} aria-expanded={brushPickerOpen}
          aria-label={t.instruments[currentTimbre]} title={`${t.instruments[currentTimbre]} · ${t.timbre}`}
          onClick={() => {
            if (sampleActive) {
              onSelectSoundBrush(currentTimbre)
            } else {
              setBrushPickerOpen(v => !v)
            }
          }}>
          <TimbreIcon timbre={currentTimbre} size={14} />
        </button>
      </div>
      {brushPickerOpen && <div className="canvas-popover brush-popover" role="group" aria-label={t.timbre}>
        {timbres.map(value => (
          <button key={value} type="button" aria-pressed={!sampleActive && currentTimbre === value}
            onClick={() => {
              studio.updateSettings({ timbre: value })
              onSelectSoundBrush(value)
              setBrushPickerOpen(false)
            }}>
            <TimbreIcon timbre={value} size={15} /><span>{t.instruments[value]}</span>
          </button>
        ))}
      </div>}
    </div>
    {/* Independent Modifiers: consistent across tools! */}
    {onTogglePianoSnap && <button type="button" className="studio-pill snap-toggle-pill"
      aria-pressed={pianoSnap}
      aria-label={t.livePianoSnapToggle(pianoSnap)}
      title={t.livePianoSnapToggle(pianoSnap)}
      onClick={onTogglePianoSnap}>
      <MagnetIcon />
    </button>}
    {!pianoOpen && onTogglePadHold && <button type="button" className="studio-pill hold-tool-pill"
      aria-pressed={padHold} aria-label={t.holdNote} title={t.holdNote}
      onClick={onTogglePadHold}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z" />
      </svg>
      <span className="hold-tool-label">{t.holdShort}</span>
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
    <div className="capture-controls">
      {!micOn && <button data-mic-toggle type="button" className={'mic-button' + (micOn ? '' : ' mic-muted')} disabled={starting}
        aria-label={starting ? t.micStarting : micOn ? t.muteMic : t.unmuteMic}
        title={micOn ? t.activeMic : t.micOff} aria-pressed={micOn}
        onClick={() => micOn ? studio.stopMic(true) : void studio.beginMic()}>
        <span className="mic-symbol" aria-hidden="true" />
        {!micOn && <span className="mute-slash" aria-hidden="true" />}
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
  </div>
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
