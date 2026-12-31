import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { maxBpm } from '../storage/db'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const

export function CanvasControls({
  studio, toolbar, importBusy, onImport, pianoOpen, onTogglePiano, sampleMode, onToggleSampleMode,
  pianoSnap = false, onTogglePianoSnap, padHold = false, onTogglePadHold, clearCount = 0, onClearPinned,
}: {
  studio: Studio; pianoOpen: boolean; onTogglePiano: () => void
  sampleMode: boolean; onToggleSampleMode: () => void
  pianoSnap?: boolean; onTogglePianoSnap?: () => void
  padHold?: boolean; onTogglePadHold?: () => void
  clearCount?: number; onClearPinned?: () => void
  toolbar: RefObject<HTMLDivElement | null>; importBusy: boolean; onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const micOn = studio.mic === 'on'
  const starting = studio.mic === 'starting'
  const filePicker = useRef<HTMLInputElement>(null)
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
    <div className="mode-island segmented-control" role="group" aria-label={t.liveSample}>
      <button type="button" aria-pressed={!sampleMode} aria-label={t.synthPad} title={t.synthPad}
        onClick={() => { if (sampleMode) onToggleSampleMode() }}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
        </svg>
      </button>
      <button type="button" aria-pressed={sampleMode} aria-label={t.liveSample} title={t.liveSampleHint}
        onClick={() => { if (!sampleMode) onToggleSampleMode() }}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 12h2m14 0h2M6.5 9v6M10 6.5v11M13.5 9.5v5M17 8v8" />
        </svg>
      </button>
    </div>
    {!pianoOpen && onTogglePadHold && <button type="button" className="studio-pill hold-tool-pill"
      aria-pressed={padHold} aria-label={t.holdNote} title={t.holdNote}
      onClick={onTogglePadHold}>{t.holdShort}</button>}
    {!sampleMode && onTogglePianoSnap && <button type="button" className="studio-pill snap-toggle-pill"
      aria-pressed={pianoSnap}
      aria-label={t.livePianoSnapToggle(pianoSnap)}
      title={t.livePianoSnapToggle(pianoSnap)}
      onClick={onTogglePianoSnap}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {/* Classic bold horseshoe magnet with distinct pole tips + magnetic attraction dot */}
        <path d="M5 14V8a7 7 0 0 1 14 0v6h-3.8V8.2a3.2 3.2 0 0 0-6.4 0V14H5Z" />
        <path d="M5 14h3.8v3H5zM15.2 14H19v3h-3.8z" fill="currentColor" />
        <path d="M9.5 19.5c1.5 1.1 3.5 1.1 5 0" strokeWidth="1.6" />
        <circle cx="12" cy="21.2" r="1.15" fill="currentColor" stroke="none" />
      </svg>
      <span>Snap</span>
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
