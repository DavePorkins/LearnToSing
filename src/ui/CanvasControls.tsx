import { useEffect, useId, useRef, useState } from 'react'
import { maxBpm, minBpm, normalizeBpm } from '../storage/db'
import type { Studio } from './useStudio'

const zoomModes = ['auto', 'full'] as const
export const bpmPresets = [40, 60, 80, 100, 120, 160, maxBpm] as const
const quickFilters = ['off', 'aec'] as const

export function CanvasControls({ studio, visible }: { studio: Studio; visible: boolean }) {
  const { t } = studio.copy
  const { mic, engine, settings } = studio
  const [panel, setPanel] = useState<'mic' | 'bpm'>()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const micPicker = useRef<HTMLDivElement>(null)
  const bpmPicker = useRef<HTMLDivElement>(null)
  const micToggle = useRef<HTMLButtonElement>(null)
  const bpmToggle = useRef<HTMLButtonElement>(null)
  const discardDraft = useRef(false)
  const micId = useId()
  const bpmId = useId()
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
    const picker = panel === 'mic' ? micPicker : bpmPicker
    const toggle = panel === 'mic' ? micToggle : bpmToggle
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

  return <>
    <div className="canvas-controls">
      <div className="canvas-picker" ref={micPicker}>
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
              aria-pressed={settings.mic.referenceFilter === referenceFilter}
              onClick={() => studio.updateMic({ ...settings.mic, referenceFilter })}>
              {t.quickFilters[referenceFilter]}
            </button>)}
          </div>
          <p className="secondary mic-mode-hint" id={micId + '-mode-hint'}>{t.micModeHint}</p>
          {settings.mic.referenceFilter === 'nlms' && <small className="secondary">{t.filters.nlms}</small>}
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
      <div className="zoom-pills pills" role="group" aria-label={t.zoom}>
        {zoomModes.map(mode => <button key={mode} type="button" aria-pressed={mode === studio.zoom}
          onClick={() => studio.setZoom(mode)}>{t.zooms[mode]}</button>)}
      </div>
      <div className="canvas-picker" ref={bpmPicker}>
        <button ref={bpmToggle} type="button" className="bpm-pill" title={t.tempo}
          aria-label={t.tempo + ' · ' + t.bpm(bpm)} aria-expanded={panel === 'bpm'}
          aria-controls={panel === 'bpm' ? bpmId : undefined}
          onClick={() => { setDraft(undefined); setPanel(panel === 'bpm' ? undefined : 'bpm') }}>
          {t.bpm(bpm)}
        </button>
        {panel === 'bpm' && <div className="canvas-popover bpm-popover" id={bpmId} role="group" aria-label={t.tempo}>
          <div className="bpm-stepper">
            <button type="button" aria-label={t.slowerTempo} disabled={bpm <= minBpm} onClick={() => changeBpm(bpm - 1)}>−</button>
            <input name="bpm" type="number" inputMode="numeric" min={minBpm} max={maxBpm} step={1}
              aria-label={t.tempo} value={draft ?? bpm} onChange={event => setDraft(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              onBlur={event => {
                if (!discardDraft.current && Number.isFinite(event.currentTarget.valueAsNumber)) changeBpm(event.currentTarget.valueAsNumber)
                else setDraft(undefined)
              }} />
            <button type="button" aria-label={t.fasterTempo} disabled={bpm >= maxBpm} onClick={() => changeBpm(bpm + 1)}>+</button>
          </div>
          <div className="bpm-presets">{bpmPresets.map(value => <button key={value} type="button"
            aria-pressed={bpm === value} onClick={() => changeBpm(value)}>{value}</button>)}</div>
        </div>}
      </div>
      <RecordButton studio={studio} />
    </div>
    {!studio.micUsed && !micOn && !panel && <button type="button" className="start-mic" disabled={starting}
      onClick={() => void studio.beginMic()}>
      <span className="mic-symbol" aria-hidden="true" />
      {starting ? t.micStarting : t.tapMic}
    </button>}
  </>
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
