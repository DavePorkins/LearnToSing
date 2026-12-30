import { useEffect, useId, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { timbres, type Timbre } from '../audio/synth'
import { maxBpm, minBpm, normalizeBpm } from '../storage/db'
import { maxTimeSpan, minTimeSpan } from './pitchView'
import { TimeZoom } from './TimeZoom'
import type { ZoomMode } from './pitchView'
import { analysisLayers, hasActiveAnalysisLayer } from './VoiceAnalysisOverlay'
import type { AnalysisLayer, AnalysisLayersState } from './VoiceAnalysisOverlay'
import type { Studio } from './useStudio'

export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const
const quickFilters = ['off', 'speaker'] as const
const zoomModes = ['auto', 'full', 'manual'] as const

export function CanvasControls({
  studio, visible, layers, onToggleLayer, toolbar, detectedBpm, onZoomMode, importBusy, onImport, pianoOpen, onTogglePiano,
}: {
  studio: Studio
  pianoOpen: boolean
  onTogglePiano: () => void
  visible: boolean
  layers: AnalysisLayersState
  onToggleLayer: (layer: AnalysisLayer) => void
  toolbar: RefObject<HTMLDivElement | null>
  detectedBpm?: number
  onZoomMode: (mode: ZoomMode) => void
  importBusy: boolean
  onImport: (file: File) => void
}) {
  const { t } = studio.copy
  const { mic, engine, settings } = studio
  const [panel, setPanel] = useState<'mic' | 'bpm' | 'lab'>()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const micPicker = useRef<HTMLDivElement>(null)
  const bpmPicker = useRef<HTMLDivElement>(null)
  const labPicker = useRef<HTMLDivElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const micToggle = useRef<HTMLButtonElement>(null)
  const bpmToggle = useRef<HTMLButtonElement>(null)
  const labToggle = useRef<HTMLButtonElement>(null)
  const discardDraft = useRef(false)
  const micId = useId()
  const bpmId = useId()
  const labId = useId()
  const labActive = hasActiveAnalysisLayer(layers)
  const micOn = mic === 'on'
  const starting = mic === 'starting'
  const bpm = settings.bpm
  const [draft, setDraft] = useState<string>()

  function changeBpm(value: number) {
    studio.updateSettings({ bpm: normalizeBpm(value) })
    setDraft(undefined)
  }

  useEffect(() => {
    if (!visible) setPanel(undefined)
  }, [visible])

  useEffect(() => {
    if (!panel) return
    const picker = panel === 'mic' ? micPicker : panel === 'bpm' ? bpmPicker : labPicker
    const toggle = panel === 'mic' ? micToggle : panel === 'bpm' ? bpmToggle : labToggle
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) {
        if (panel === 'bpm') bpmPicker.current?.querySelector('input')?.blur()
        setPanel(undefined)
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      discardDraft.current = true
      setDraft(undefined)
      setPanel(undefined)
      toggle.current?.focus()
      discardDraft.current = false
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [panel])

  useEffect(() => {
    if (panel !== 'mic') return
    let active = true
    let generation = 0
    const refresh = async () => {
      const request = ++generation
      const audio = await engine.listAudioDevices().catch(() => undefined)
      if (active && request === generation) setDevices(audio?.inputs ?? [])
    }
    void refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => {
      active = false
      navigator.mediaDevices?.removeEventListener('devicechange', refresh)
    }
  }, [panel, engine, mic])

  const currentDevice = engine.trackSettings?.deviceId
  const selectedDevice = settings.mic.inputDeviceId ?? ''
  const activeName = engine.activeMicLabel || devices.find(device => device.deviceId === currentDevice)?.label || t.inputDevice
  const pickDevice = (id: string) => studio.pickInput(id)
  const speakerMode = settings.mic.referenceFilter !== 'off'
  const nextFilter = speakerMode ? 'off' : 'speaker'
  const filterLabel = t.audioOutputToggle(t.quickFilters[speakerMode ? 'speaker' : 'off'], t.quickFilters[nextFilter])

  return <>
    <div className="canvas-controls" ref={toolbar}>
      <button type="button" className="studio-pill piano-toggle" aria-expanded={pianoOpen} onClick={onTogglePiano}
        aria-label={pianoOpen ? t.padHidePiano : t.padPiano} title={pianoOpen ? t.padHidePiano : t.padPiano}>
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M12 5v14M16.5 5v14"/>
          <path d="M7.5 5v7M16.5 5v7" strokeWidth="3" />
        </svg>
        <span aria-hidden="true">{pianoOpen ? '▾' : '▴'}</span>
      </button>
      <button type="button" className="studio-pill trainer-pill" aria-label={t.trainer} title={t.trainer}
        aria-expanded={studio.trainerOpen} onClick={() => studio.setTrainerOpen(!studio.trainerOpen)}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19h16M9 15h11m-6-4h6m-2-4h2M4 15v4m5-8v4m5-8v4" />
        </svg>
        <span className="trainer-pill-label">{t.trainer}</span>
      </button>
      <div className="canvas-picker" ref={bpmPicker}>
        <button ref={bpmToggle} type="button" className="bpm-pill" title={t.tempoView}
          aria-label={t.tempoView + ' · ' + t.bpm(bpm)} aria-expanded={panel === 'bpm'}
          aria-controls={panel === 'bpm' ? bpmId : undefined}
          onClick={() => { setDraft(undefined); setPanel(panel === 'bpm' ? undefined : 'bpm') }}>
          {t.bpm(bpm)}
        </button>
        {panel === 'bpm' && <div className="canvas-popover bpm-popover" id={bpmId} role="group" aria-label={t.tempoView}>
          <div className="bpm-stepper">
            <button type="button" aria-label={t.slowerTempo} disabled={studio.autoBpm || bpm <= minBpm}
              onClick={() => changeBpm(bpm - 1)}>−</button>
            <input name="bpm" type="number" inputMode="numeric" min={minBpm} max={maxBpm} step={1}
              aria-label={t.tempo} disabled={studio.autoBpm} value={draft ?? bpm} onChange={event => setDraft(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              onBlur={event => {
                if (!discardDraft.current && draft !== undefined && Number.isFinite(event.currentTarget.valueAsNumber)) {
                  changeBpm(event.currentTarget.valueAsNumber)
                } else setDraft(undefined)
              }} />
            <button type="button" aria-label={t.fasterTempo} disabled={studio.autoBpm || bpm >= maxBpm}
              onClick={() => changeBpm(bpm + 1)}>+</button>
          </div>
          <div className="bpm-presets">{bpmPresets.map(value => <button key={value} type="button"
            aria-pressed={bpm === value} disabled={studio.autoBpm} onClick={() => changeBpm(value)}>{value}</button>)}</div>
          <div className="bpm-detection">
            <button type="button" aria-pressed={studio.autoBpm}
              onClick={() => studio.setAutoBpm(!studio.autoBpm)}>{t.autoBpm}</button>
            {detectedBpm !== undefined && (studio.autoBpm
              ? <output className="detected-bpm" aria-live="off">{t.detectedBpm(detectedBpm)}</output>
              : <button type="button" onClick={() => changeBpm(detectedBpm)}>{t.applyDetectedBpm(detectedBpm)}</button>)}
          </div>
          <div className="bpm-view">
            <label className="pad-timbre-picker">{t.timbre}
              <select aria-label={t.timbre} value={settings.timbre} onChange={event => studio.updateSettings({ timbre: event.currentTarget.value as Timbre })}>
                {timbres.map(value => <option key={value} value={value}>{t.instruments[value]}</option>)}
              </select>
            </label>
            <button type="button" aria-pressed={settings.referenceMuted}
              onClick={() => studio.updateSettings({ referenceMuted: !settings.referenceMuted })}>{settings.referenceMuted ? t.unmuteReference : t.muteReference}</button>
            <div className="pitch-mode-buttons" role="group" aria-label={t.zoom}>
              {zoomModes.map(mode => <button key={mode} type="button" aria-pressed={studio.zoom === mode}
                onClick={() => onZoomMode(mode)}>{t.zooms[mode]}</button>)}
            </div>
            <label className="time-span">
              <span>{t.timeWidth}</span><span>{t.timeWidthValue(studio.timeSpanSec)}</span>
              <input type="range" min={minTimeSpan} max={maxTimeSpan} step={0.1} value={studio.timeSpanSec}
                aria-label={t.timeWidth} aria-valuetext={t.timeWidthValue(studio.timeSpanSec)}
                onChange={event => studio.setTimeSpanSec(event.currentTarget.valueAsNumber)} />
            </label>
          </div>
        </div>}
      </div>
      <TimeZoom seconds={studio.timeSpanSec} setSeconds={studio.setTimeSpanSec} label={t.timeWidth} title={t.timeZoomHint} />
      <div className="canvas-picker" ref={labPicker}>
        <button ref={labToggle} type="button" className="studio-pill lab-pill"
          aria-pressed={labActive} aria-label={t.analysisLabTitle} title={t.analysisLabTitle}
          aria-expanded={panel === 'lab'} aria-controls={panel === 'lab' ? labId : undefined}
          onClick={() => setPanel(panel === 'lab' ? undefined : 'lab')}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 13h3l2.5-6 3.5 11 3-8 2.5 3H21" />
          </svg>
          <span className="lab-label">{t.analysisLab}</span>
        </button>
        {panel === 'lab' && <div className="canvas-popover lab-popover" id={labId} role="group"
          aria-label={t.analysisLabTitle} aria-describedby={labId + '-hint'}>
          <p className="secondary mic-mode-hint" id={labId + '-hint'}>{t.analysisHint}</p>
          <div className="lab-layer-list">
            {analysisLayers.map(layer => <button key={layer} type="button" aria-pressed={layers[layer]}
              onClick={() => onToggleLayer(layer)}>
              <span>{t.analysisLayers[layer]}</span>
              <span aria-hidden="true">{layers[layer] ? '✓' : ''}</span>
            </button>)}
          </div>
        </div>}
      </div>
      <div className="capture-controls">
        <button type="button" className="studio-pill output-mode-pill" disabled={starting}
          aria-pressed={!studio.musicMode && speakerMode} aria-label={filterLabel} title={filterLabel}
          onClick={() => {
            if (studio.musicMode) studio.setMusicMode(false)
            else studio.updateMic({ ...settings.mic, referenceFilter: nextFilter })
          }}>
          {speakerMode
            ? <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              <path d="M16 9a4 4 0 0 1 0 6m2.5-8.5a7.5 7.5 0 0 1 0 11" />
            </svg>
            : <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 13a8 8 0 0 1 16 0" />
              <rect x="3" y="13" width="4" height="7" rx="2" />
              <rect x="17" y="13" width="4" height="7" rx="2" />
            </svg>}
        </button>
        <div className="mic-picker" ref={micPicker}>
          <button ref={micToggle} className={'mic-button' + (micOn ? '' : ' mic-muted')} type="button"
            aria-label={t.inputDevice} title={micOn ? activeName : t.inputDevice}
            aria-expanded={panel === 'mic'} aria-controls={panel === 'mic' ? micId : undefined}
            onClick={() => setPanel(panel === 'mic' ? undefined : 'mic')}>
            <span className="mic-symbol" aria-hidden="true" />
            {!micOn && <span className="mute-slash" aria-hidden="true" />}
          </button>
          {panel === 'mic' && <div className="canvas-popover mic-popover" id={micId} role="group" aria-label={t.inputDevice}>
            <div className="active-mic">
              <span>{t.activeMic}</span>
              <strong title={micOn ? activeName : undefined}>{micOn ? activeName : starting ? t.micStarting : t.micOff}</strong>
            </div>
            <button type="button" disabled={starting} onClick={micOn ? studio.stopMic : () => void studio.beginMic()}>
              {micOn ? t.muteMic : t.unmuteMic}
            </button>
            <div className="pills mic-filter-pills" role="group" aria-label={t.referenceFilter}
              aria-describedby={micId + '-mode-hint'}>
              {quickFilters.map(referenceFilter => <button key={referenceFilter} type="button" disabled={starting}
                aria-pressed={!studio.musicMode && settings.mic.referenceFilter === referenceFilter}
                onClick={() => {
                  studio.setMusicMode(false)
                  studio.updateMic({ ...settings.mic, referenceFilter })
                }}>
                {t.quickFilters[referenceFilter]}
              </button>)}
            </div>
            <button type="button" disabled={starting} aria-pressed={studio.musicMode}
              onClick={studio.toggleMusicMode}>
              {t.musicModeButton}
            </button>
            <p className="secondary mic-mode-hint" id={micId + '-mode-hint'}>{t.micModeHint}</p>
            <p className="secondary mic-mode-hint">{t.androidMicVolumeHint}</p>
            {settings.mic.referenceFilter === 'nlms' && <small className="secondary">{t.filters.nlms}</small>}
            {settings.mic.referenceFilter === 'aec' && <small className="secondary">{t.filters.aec}</small>}
            <div className="mic-device-list">
              <button type="button" disabled={starting} aria-pressed={micOn && !selectedDevice}
                onClick={() => pickDevice('')}>{t.systemDevice}</button>
              {devices.filter(device => device.deviceId && device.deviceId !== 'default').map((device, index) =>
                <button type="button" key={device.deviceId} disabled={starting}
                  title={device.label || undefined}
                  aria-pressed={micOn && (device.deviceId === currentDevice
                    || (!currentDevice && device.deviceId === selectedDevice))}
                  onClick={() => pickDevice(device.deviceId)}>{device.label || t.inputDeviceOption(index + 1)}</button>)}
            </div>
          </div>}
        </div>
        <input hidden ref={filePicker} type="file" accept="audio/*" disabled={importBusy || studio.recording !== 'idle'}
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) onImport(file)
          }} />
        <button type="button" className="studio-pill import-pill" disabled={importBusy || studio.recording !== 'idle'}
          aria-label={t.importAudio} title={t.importAudio} onClick={() => filePicker.current?.click()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 19V6h6l2 2h10v2m-18 9 3-8h16l-3 8H3Z" />
          </svg>
          <span className="import-pill-label">{t.importAudio}</span>
        </button>
        <RecordButton studio={studio} disabled={importBusy} />
      </div>
    </div>
  </>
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
