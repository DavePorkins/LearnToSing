import { useEffect, useRef } from 'react'
import { timbres, type Timbre } from '../audio/synth'
import { maxBpm, minBpm, type Palette, type ColorMode } from '../storage/db'
import { themes } from './themes'
import { clampPitchView, defaultTimeSpan, fullPitchView, maxTimeSpan, minTimeSpan, pitchMaxMidi, pitchMinMidi, zoomPitchView, type ZoomMode } from './pitchView'
import type { Studio } from './useStudio'
import { analysisLayers } from './VoiceAnalysisOverlay'
import { bpmPresets } from './CanvasControls'

const zoomModes: ZoomMode[] = ['auto', 'full', 'manual']
const palettes = Object.keys(themes) as Palette[]
const colorModes: ColorMode[] = ['auto', 'light', 'dark']

export function StudioSettings({ studio, onClose, onAdvanced, onInfo, onRefresh, onEnterZen }: {
  studio: Studio; onClose: () => void; onAdvanced: () => void; onInfo: () => void; onRefresh: () => void; onEnterZen?: () => void
}) {
  const { t } = studio.copy
  const { settings, mic, layers } = studio
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  const active = mic === 'on'
  const span = studio.manualPitchView.max - studio.manualPitchView.min
  const center = (studio.manualPitchView.max + studio.manualPitchView.min) / 2
  function pitchZoom(factor: number) {
    studio.setManualPitchView(zoomPitchView(studio.zoom === 'manual' ? studio.manualPitchView : fullPitchView, factor))
    studio.setZoom('manual')
  }
  return <dialog className="mic-dialog studio-settings" ref={dialog} onClose={onClose} aria-labelledby="compact-settings-title">
    <div className="dialog-heading settings-heading">
      <h2 id="compact-settings-title">{t.audioSettings}</h2>
      <button type="button" aria-label={t.close} onClick={() => dialog.current?.close()}><span aria-hidden="true">×</span></button>
    </div>
    <section className="settings-group" aria-labelledby="input-heading">
      <h3 id="input-heading">{t.compactInput}</h3>
      <button type="button" className={active ? 'settings-mic-active' : ''} aria-pressed={active} disabled={mic === 'starting'}
        onClick={() => active ? studio.stopMic(true) : void studio.beginMic()}>
        <span className="settings-mic-dot" />{mic === 'starting' ? t.micStarting : active ? t.activeMic : t.micOff}
      </button>
      {studio.notice && <p className="secondary" role="status">{t[studio.notice]}</p>}
      <label className="compact-toggle"><input type="checkbox" checked={settings.autoMic}
        onChange={event => studio.updateSettings({autoMic:event.currentTarget.checked})} />{t.autoMicEntry}</label>
      <p className="settings-hint">{t.autoMicHelp}</p>
      <div className="settings-row"><span>{t.analysisMode}</span><div className="settings-segment">
        <button type="button" aria-pressed={settings.analysisMode === 'polyphonic'} onClick={() => studio.updateSettings({analysisMode:'polyphonic'})}>{t.polyphonicMode}</button>
        <button type="button" aria-pressed={settings.analysisMode === 'voice'} onClick={() => {
          studio.setMusicMode(false)
          studio.updateSettings({analysisMode:'voice'})
        }}>{t.voiceMode}</button>
      </div></div>
      <p className="settings-hint">{t.analysisModeHelp}</p>
      <label className="compact-toggle"><input type="checkbox" checked={studio.musicMode}
        onChange={event => {
          if (event.currentTarget.checked) studio.updateSettings({analysisMode:'polyphonic'})
          studio.setMusicMode(event.currentTarget.checked)
        }} />{t.sensitivityMode} (+8 dB)</label>
      <label className="settings-row">{t.referenceFilter}
        <select value={settings.mic.referenceFilter} disabled={mic === 'starting'} onChange={event => studio.updateMic({...settings.mic,referenceFilter:event.currentTarget.value as typeof settings.mic.referenceFilter})}>
          {Object.entries(t.filters).map(([key,label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      <label className="compact-toggle"><input type="checkbox" checked={layers.spectrogram}
        onChange={() => studio.toggleLayer('spectrogram')} />{t.analysisLayers.spectrogram}</label>
      <label className="compact-toggle"><input type="checkbox" checked={layers.pitchTrace}
        onChange={() => studio.toggleLayer('pitchTrace')} />{t.analysisLayers.pitchTrace}</label>
      <label className="compact-toggle"><input type="checkbox" checked={layers.synthTrace}
        onChange={() => studio.toggleLayer('synthTrace')} />{t.analysisLayers.synthTrace}</label>
    </section>
    <section className="settings-group" aria-labelledby="sound-heading">
      <h3 id="sound-heading">{t.compactSound}</h3>
      <label className="settings-row">{t.timbre}
        <select value={settings.timbre} onChange={event => studio.updateSettings({timbre:event.currentTarget.value as Timbre})}>
          {timbres.map(value => <option key={value} value={value}>{t.instruments[value]}</option>)}
        </select>
      </label>
      <label className="settings-range"><span>{t.referenceVolume}<output>{Math.round(settings.referenceVolume * 100)}%</output></span>
        <input type="range" min={0} max={100} value={Math.round(settings.referenceVolume * 100)}
          onChange={event => studio.updateSettings({referenceVolume:event.currentTarget.valueAsNumber/100})} /></label>
      <label className="compact-toggle"><input type="checkbox" checked={settings.referenceMuted}
        onChange={event => studio.updateSettings({referenceMuted:event.currentTarget.checked})} />{t.muteReference}</label>
      <p className="settings-hint">{t.morphHelp}</p>
    </section>
    <section className="settings-group" aria-labelledby="view-heading">
      <h3 id="view-heading">{t.compactView}</h3>
      <label className="settings-range"><span>{t.timeWidth}<output>{studio.timeSpanSec.toFixed(1)} s</output></span>
        <input type="range" min={minTimeSpan} max={maxTimeSpan} step={0.1} value={studio.timeSpanSec}
          onChange={event => studio.setTimeSpanSec(event.currentTarget.valueAsNumber)} /></label>
      <button type="button" onClick={() => studio.setTimeSpanSec(defaultTimeSpan)}>{t.timeWidthValue(defaultTimeSpan)} · {t.fitPitch}</button>
      <div className="settings-row"><span>{t.zoom}</span><div className="settings-segment">
        {zoomModes.map(mode => <button key={mode} type="button" aria-pressed={studio.zoom === mode} onClick={() => {
          if (mode === 'manual' && studio.zoom !== 'manual') studio.setManualPitchView(fullPitchView)
          studio.setZoom(mode)
        }}>{t.zooms[mode]}</button>)}
      </div></div>
      {studio.zoom === 'manual' && <>
        <label className="settings-range"><span>{t.padRange}<output>{span.toFixed(1)}</output></span>
          <input type="range" min={12} max={pitchMaxMidi-pitchMinMidi} step={.5} value={span}
            onChange={event => {const width=event.currentTarget.valueAsNumber; studio.setManualPitchView(clampPitchView(center-width/2,width))}} /></label>
        <label className="settings-range"><span>{t.padCenter}<output>{studio.copy.note(Math.round(center))}</output></span>
          <input type="range" min={pitchMinMidi+span/2} max={pitchMaxMidi-span/2} step={.5} value={center}
            onChange={event => studio.setManualPitchView(clampPitchView(event.currentTarget.valueAsNumber-span/2,span))} /></label>
      </>}
      <div className="settings-segment"><button type="button" onClick={() => pitchZoom(.8)}>{t.pitchZoomIn}</button><button type="button" onClick={() => pitchZoom(1.25)}>{t.pitchZoomOut}</button></div>
      <label className="compact-toggle"><input type="checkbox" checked={layers.noteGrid}
        onChange={() => studio.toggleLayer('noteGrid')} />{t.analysisLayers.noteGrid}</label>
      {onEnterZen && <button type="button" onClick={onEnterZen}>{t.zenMode}</button>}
      <label className="compact-toggle"><input type="checkbox" checked={settings.twoOctaves}
        onChange={event => studio.updateSettings({ twoOctaves: event.currentTarget.checked })} />{t.twoOctaves}</label>
      <details className="settings-detail"><summary>{t.beatGrid}</summary>
        <label className="settings-range"><span>{t.tempo}<output>{t.bpm(settings.bpm)}</output></span>
          <input type="range" min={minBpm} max={maxBpm} step={1} value={settings.bpm} disabled={studio.autoBpm}
            onChange={event => studio.updateSettings({bpm:event.currentTarget.valueAsNumber})} /></label>
        <div className="settings-presets">{bpmPresets.map(bpm => <button key={bpm} type="button" disabled={studio.autoBpm}
          aria-pressed={settings.bpm===bpm} onClick={() => studio.updateSettings({bpm})}>{bpm}</button>)}</div>
        <label className="compact-toggle"><input type="checkbox" checked={studio.autoBpm}
          onChange={event => studio.setAutoBpm(event.currentTarget.checked)} />{t.autoBpm}</label>
        {studio.detectedBpm !== undefined && <button type="button" onClick={() => studio.updateSettings({bpm:studio.detectedBpm})}>
          {t.applyDetectedBpm(studio.detectedBpm)}</button>}
      </details>
    </section>
    <section className="settings-group" aria-labelledby="look-heading">
      <h3 id="look-heading">{t.compactLook}</h3>
      <div className="settings-row"><span>{t.palette}</span><div className="settings-segment">
        {palettes.map(palette => <button type="button" key={palette} aria-pressed={settings.palette===palette} title={t.palettes[palette]}
          aria-label={t.palettes[palette]} onClick={() => studio.updateSettings({palette})}>
          <span className="settings-swatch" style={{background:themes[palette][studio.resolvedMode].trace}} /></button>)}
      </div></div>
      <div className="settings-segment">{colorModes.map(mode => <button type="button" key={mode} aria-pressed={settings.colorMode===mode}
        onClick={() => studio.updateSettings({colorMode:mode})}>{t[mode]}</button>)}</div>
      <label className="settings-row">{t.language}<select value={settings.language} onChange={event => studio.updateSettings({language:event.currentTarget.value as 'de'|'en'})}>
        <option value="de">{t.de}</option><option value="en">{t.en}</option></select></label>
    </section>
    <details className="settings-group settings-detail"><summary>{t.extraOverlays}</summary>
      {analysisLayers.filter(layer => layer!=='spectrogram' && layer!=='pitchTrace' && layer!=='noteGrid' && layer!=='synthTrace').map(layer => <label key={layer} className="compact-toggle">
        <input type="checkbox" checked={layers[layer]} onChange={() => studio.toggleLayer(layer)} />{t.analysisLayers[layer]}</label>)}
      <button type="button" onClick={onAdvanced}>{t.advancedSettings}</button>
    </details>
    <div className="settings-footer"><button type="button" onClick={onInfo}>{studio.copy.about.info}</button>
      <button type="button" onClick={onRefresh}>{t.refreshApp}</button></div>
    <p className="settings-made-with-ai">Learn2Sing · Made with AI</p>
  </dialog>
}
