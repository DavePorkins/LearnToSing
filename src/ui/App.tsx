import { useEffect, useRef, useState } from 'react'
import { Journal } from './Journal'
import { MicCheck } from './MicCheck'
import { Progress } from './Progress'
import { refreshPwaApp, subscribePwaUpdate } from './pwaUpdate'
import { Studio } from './Studio'
import { themes, themeSpectrum } from './themes'
import { useStudio } from './useStudio'
import type { Studio as StudioState, Tab } from './useStudio'
import type { ColorMode, Palette } from '../storage/db'

const tabs: Tab[] = ['studio', 'progress', 'journal']
const palettes = Object.keys(themes) as Palette[]

export function App() {
  const [tab, setTab] = useState<Tab>('studio')
  const [checkOpen, setCheckOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [updateReady, setUpdateReady] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const studio = useStudio(tab, checkOpen)
  const { settings, copy } = studio
  const { t } = copy
  const palettePicker = useRef<HTMLDivElement>(null)
  const paletteToggle = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)

  useEffect(() => subscribePwaUpdate(setUpdateReady), [])

  useEffect(() => {
    if (!paletteOpen) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !palettePicker.current?.contains(event.target)) setPaletteOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPaletteOpen(false)
        paletteToggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [paletteOpen])

  const nextMode = settings.colorMode === 'light' ? 'dark' : 'light'
  const refreshLabel = updateReady ? t.updateReady : t.refreshApp
  const recordingActive = studio.recording === 'active'
  function preferences(className: string) {
    return <>
      <button type="button" className={'icon-button text-toggle ' + className}
        aria-label={t.language + ' · ' + t[settings.language]} title={t.language}
        onClick={() => studio.updateSettings({ language: settings.language === 'de' ? 'en' : 'de' })}>
        {t[settings.language]}
      </button>
      <button type="button" className={'icon-button text-toggle ' + className}
        aria-label={t.notation + ' · ' + copy.pitchClass(71)} title={t.notation}
        onClick={() => studio.updateSettings({ notation: settings.notation === 'international' ? 'german' : 'international' })}>
        {copy.pitchClass(71)}
      </button>
    </>
  }
  return <div className="app-shell">
    <header className="app-header">
      <div className={'header-inner' + (recordingActive ? ' is-recording' : '')}>
        <div className="brand"><img src={import.meta.env.BASE_URL + 'icon.svg'} width={28} height={28} alt="" /><span>{t.app}</span></div>
        <div className="header-options">
          {recordingActive && <RecordingStop studio={studio} />}
          <div className="palette-picker" ref={palettePicker}>
            <button type="button" className="icon-button" ref={paletteToggle} aria-label={t.palette} title={t.palette}
              aria-expanded={paletteOpen} aria-controls={paletteOpen ? 'theme-palettes' : undefined}
              onClick={() => setPaletteOpen(value => !value)}>
              <Swatch palette={settings.palette} mode={settings.colorMode} />
            </button>
            {paletteOpen && <div id="theme-palettes" className="palette-popover" role="group" aria-label={t.palette}>
              {palettes.map(palette => <button type="button" key={palette} aria-pressed={palette === settings.palette}
                onClick={() => {
                  studio.updateSettings({ palette })
                  setPaletteOpen(false)
                  paletteToggle.current?.focus()
                }}><Swatch palette={palette} mode={settings.colorMode} /><span>{t.palettes[palette]}</span></button>)}
              {recordingActive && <div className="popover-preferences">{preferences('')}</div>}
            </div>}
          </div>
          <button type="button" className="icon-button mode-toggle" aria-label={t[nextMode]} title={t[nextMode]}
            onClick={() => studio.updateSettings({ colorMode: nextMode })}>
            <span aria-hidden="true">{settings.colorMode === 'light' ? '☀' : '☾'}</span>
          </button>
          {preferences('header-preference')}
          <button type="button" className="icon-button settings-button" aria-label={t.audioSettings} title={t.audioSettings}
            onClick={() => { studio.silence(); setCheckOpen(true) }}>
            <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 3h4l.6 2.5 2 .9 2.3-1.3 2 3.5-1.9 1.8v2.3l1.9 1.8-2 3.5-2.3-1.3-2 .9-.6 2.4h-4l-.6-2.4-2-.9-2.3 1.3-2-3.5L5 12.7v-2.3L3.1 8.6l2-3.5 2.3 1.3 2-.9z" />
              <circle cx="12" cy="11.5" r="3" />
            </svg>
          </button>
          <button type="button" className={'icon-button refresh-button' + (updateReady ? ' update-ready' : '')}
            aria-label={refreshLabel} title={refreshLabel} disabled={refreshing} onClick={() => {
              setRefreshing(true)
              void studio.prepareRefresh().then(refreshPwaApp)
            }}><span aria-hidden="true" className={refreshing ? 'spin' : undefined}>↻</span></button>
        </div>
      </div>
      <nav className="tabs" aria-label={t.nav}>
        {tabs.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined}
          onClick={() => {
            if (item === tab) return
            studio.silence()
            main.current?.scrollTo(0, 0)
            setTab(item)
          }}>{t[item]}</button>)}
      </nav>
    </header>
    <main ref={main}>
      {studio.notice && !checkOpen && <div className="notice" role="status">
        <span>{t[studio.notice]}</span>
        <button type="button" aria-label={t.close} onClick={studio.dismissNotice}><span aria-hidden="true">×</span></button>
      </div>}
      <div className="studio-area" hidden={tab !== 'studio'}>
        <Studio studio={studio} blocked={checkOpen || paletteOpen} visible={tab === 'studio'} />
      </div>
      {tab === 'progress' && <Progress studio={studio} />}
      {tab === 'journal' && <Journal studio={studio} />}
    </main>
    {checkOpen && <MicCheck studio={studio} onClose={() => setCheckOpen(false)} />}
  </div>
}

function Swatch({ palette, mode }: { palette: Palette; mode: ColorMode }) {
  return <span className="spectrum" style={{ background: themeSpectrum(palette, mode) }} aria-hidden="true" />
}

function RecordingStop({ studio }: { studio: StudioState }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - studio.recordedAt) / 1000)), 250)
    return () => window.clearInterval(timer)
  }, [studio.recordedAt])
  const time = studio.copy.clock(seconds)
  const label = studio.copy.t.recordTime(time)
  return <button type="button" className="recording-stop" aria-label={label} title={label} onClick={studio.stopRecording}>
    <span className="record-dot" aria-hidden="true" /><span>{time}</span>
  </button>
}
