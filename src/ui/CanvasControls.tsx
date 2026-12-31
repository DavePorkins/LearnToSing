import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { timbres } from '../audio/synth'
import type { Timbre } from '../audio/synth'
import { maxBpm } from '../storage/db'
import { AudioBrushIcon, MagnetIcon, TimbreIcon } from './TimbreIcon'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const

export function CanvasControls({
  studio, toolbar, importBusy, onImport, pianoOpen, onTogglePiano,
  sampleMode, onSelectAudioBrush, onSelectSoundBrush,
  pianoSnap = false, onTogglePianoSnap, padHold = false, onTogglePadHold, clearCount = 0, onClearPinned,
}: {
  studio: Studio; pianoOpen: boolean; onTogglePiano: () => void
  sampleMode: boolean
  onSelectAudioBrush: () => void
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

  return <div className="canvas-controls" ref={toolbar}>
    <button type="button" className="studio-pill piano-toggle" aria-expanded={pianoOpen} onClick={onTogglePiano}
      aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}>
      <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M12 5v14M16.5 5v14"/><path d="M7.5 5v7M16.5 5v7" strokeWidth="3" />
      </svg><span aria-hidden="true">{pianoOpen ? '▾' : '▴'}</span>
    </button>
    <button type="button" className="studio-pill trainer-pill" aria-label={t.trainer} title={t.trainer}
      aria-expanded={studio.trainerOpen} onClick={() => studio.setTrainerOpen(!studio.trainerOpen)}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19h16M9 15h11m-6-4h6m-2-4h2M4 15v4m5-8v4" /></svg>
      <span className="trainer-pill-label">{t.trainer}</span>
    </button>
    {/* Flat unified Brush / Tool Palette: Audio-Brush + Sound-Brushes (expanded flat on desktop, sleek picker on mobile). */}
    <div className="brush-palette" ref={brushWrap}>
      <div className="brush-island brush-island-wide segmented-control" role="group" aria-label={t.toolPalette}>
        <button type="button" aria-pressed={sampleMode} aria-label={t.liveSample} title={t.liveSampleHint}
          onClick={() => { setBrushPickerOpen(false); onSelectAudioBrush() }}>
          <AudioBrushIcon />
        </button>
        {timbres.map(value => (
          <button key={value} type="button" aria-pressed={!sampleMode && currentTimbre === value}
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
        <button type="button" aria-pressed={sampleMode} aria-label={t.liveSample} title={t.liveSampleHint}
          onClick={() => { setBrushPickerOpen(false); onSelectAudioBrush() }}>
          <AudioBrushIcon />
        </button>
        <button type="button" aria-pressed={!sampleMode} aria-expanded={brushPickerOpen}
          aria-label={t.instruments[currentTimbre]} title={`${t.instruments[currentTimbre]} · ${t.timbre}`}
          onClick={() => {
            if (sampleMode) {
              onSelectSoundBrush(currentTimbre)
            } else {
              setBrushPickerOpen(v => !v)
            }
          }}>
          <TimbreIcon timbre={currentTimbre} size={15} />
        </button>
      </div>
      {brushPickerOpen && <div className="canvas-popover brush-popover" role="group" aria-label={t.timbre}>
        {timbres.map(value => (
          <button key={value} type="button" aria-pressed={!sampleMode && currentTimbre === value}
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
    {/* Independent Modifiers: ALWAYS present & consistent across every brush! */}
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
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 16c3.5-8 6.5-8 9.5-2s4.5 2 6.5-4" />
        <circle cx="19.5" cy="9.5" r="2.2" fill="currentColor" />
      </svg>
    </button>
    {clearCount > 0 && onClearPinned && <button type="button" className="studio-pill clear-active-pill"
      aria-label={t.clearLoop} title={t.clearLoop} onClick={onClearPinned}>× {clearCount}</button>}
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
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 19V6h6l2 2h10v2m-18 9 3-8h16l-3 8H3Z" /></svg>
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
