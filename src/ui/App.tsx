import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ClipSession } from './ClipStudio'
import type { Clip } from '../storage/db'
import { Journal } from './Journal'
import { InfoModal } from './InfoModal'
import { MicCheck } from './MicCheck'
import { Progress } from './Progress'
import { refreshPwaApp, subscribePwaUpdate } from './pwaUpdate'
import { ShareModal } from './ShareModal'
import { Studio } from './Studio'
import { StudioSettings } from './StudioSettings'
import { themes, themeSpectrum } from './themes'
import type { ResolvedMode } from './themes'
import { useTrainer } from './Trainer'
import { useStudio } from './useStudio'
import { useFullscreen } from './useFullscreen'
import type { Tab } from './useStudio'
import type { ColorMode, Palette } from '../storage/db'

const tabs: Tab[] = ['studio', 'progress', 'journal']
const palettes = Object.keys(themes) as Palette[]
const modes = ['auto', 'light', 'dark'] as const satisfies readonly ColorMode[]
const modeIcons = {
  auto: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" /></>,
  dark: <path d="M20.7 14.5A9 9 0 1 1 9.5 3.3a7 7 0 0 0 11.2 11.2Z" />,
}

function HeaderIcon({ children, className }: { children: ReactNode; className?: string }) {
  return <svg aria-hidden="true" className={className} width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
}

export function App() {
  const fullscreen = useFullscreen()
  const [zenMode, setZenMode] = useState(false)
  const zenEnteredFullscreen = useRef(false)
  const [tab, setTab] = useState<Tab>('studio')
  const [clip, setClip] = useState<ClipSession>()
  const [clipOpenStatus, setClipOpenStatus] = useState<'loading' | 'failed'>()
  const openingClip = useRef(false)
  const micBeforeClip = useRef(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [checkOpen, setCheckOpen] = useState(false)
  const [dialog, setDialog] = useState<'info' | 'share'>()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [updateReady, setUpdateReady] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const studio = useStudio(tab, checkOpen)
  const activeZen = zenMode && tab === 'studio' && !clip
  const blocked = settingsOpen || checkOpen || paletteOpen || dialog !== undefined
  const trainer = useTrainer(studio, studio.trainerOpen && tab === 'studio' && !blocked && !clip && !activeZen)
  const { settings, copy } = studio
  const { t } = copy
  const palettePicker = useRef<HTMLDivElement>(null)
  const paletteToggle = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)

  async function openClip(source: File | Clip) {
    if (openingClip.current || studio.recording !== 'idle') return
    openingClip.current = true
    setClipOpenStatus('loading')
    try {
      const context = await studio.engine.resumeFromGesture()
      const importing = source instanceof File
      const blob = importing ? source : source.blob
      const buffer = await context.decodeAudioData(await blob.arrayBuffer())
      const saved = importing ? await studio.importClip(source, buffer.duration) : source
      micBeforeClip.current = studio.mic === 'on' || studio.mic === 'starting'
      studio.silence()
      studio.stopMic()
      main.current?.scrollTo(0, 0)
      setClip({ id: saved.id, context, buffer, label: saved.label })
      setTab('studio')
      setClipOpenStatus(undefined)
    } catch {
      setClipOpenStatus('failed')
    } finally {
      openingClip.current = false
    }
  }

  useEffect(() => subscribePwaUpdate(setUpdateReady), [])

  useEffect(() => {
    if (!zenMode) {
      zenEnteredFullscreen.current = false
      return
    }
    if (fullscreen.active) zenEnteredFullscreen.current = true
    else if (zenEnteredFullscreen.current) setZenMode(false)
  }, [zenMode, fullscreen.active])

  useEffect(() => {
    if (!zenMode) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setZenMode(false)
        void fullscreen.exit()
      }
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [zenMode, fullscreen])

  function enterZen() {
    studio.silence()
    setSettingsOpen(false)
    setCheckOpen(false)
    setDialog(undefined)
    setPaletteOpen(false)
    setClip(undefined)
    setTab('studio')
    setZenMode(true)
    void fullscreen.enter()
  }

  function returnToLive() {
    studio.silence()
    setClip(undefined)
    if (micBeforeClip.current) {
      micBeforeClip.current = false
      void studio.beginMic()
    }
  }

  function exitZen() {
    // Exiting Sparkle/Zen Mode intentionally keeps browser Fullscreen active!
    studio.silence()
    setZenMode(false)
  }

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

  const nextMode = modes[(modes.indexOf(settings.colorMode) + 1) % modes.length]
  const modeLabel = t.modeToggle(t[settings.colorMode], t[nextMode])
  const refreshLabel = updateReady ? t.updateReady : t.refreshApp
  const recordingActive = studio.recording === 'active'
  const refresh = <button type="button" className={'icon-button refresh-button' + (updateReady ? ' update-ready' : '')}
    aria-label={refreshLabel} title={refreshLabel} disabled={refreshing} onClick={() => {
      setRefreshing(true)
      void studio.prepareRefresh().then(canReload => {
        if (canReload) return refreshPwaApp()
        setRefreshing(false)
        setClip(undefined)
        setTab('journal')
      })
    }}><HeaderIcon className={refreshing ? 'spin' : undefined}>
      <path d="M19.79 7.5A9 9 0 1 0 21 12M19.79 2.5v5h-5" />
    </HeaderIcon></button>
  function languageToggle(className: string) {
    return <button type="button" className={'language-toggle ' + className}
      aria-label={t.language + ' · ' + t[settings.language]} title={t.language}
      onClick={() => studio.updateSettings({ language: settings.language === 'de' ? 'en' : 'de' })}>
      <span data-active={settings.language === 'de'}>{t.de}</span>
      <span className="lang-sep" aria-hidden="true">/</span>
      <span data-active={settings.language === 'en'}>{t.en}</span>
    </button>
  }
  return <div className={'app-shell' + (tab === 'studio' ? ' studio-active' : '') + (fullscreen.active ? ' app-fullscreen' : '') + (fullscreen.fallback ? ' app-fullscreen-fallback' : '') + (activeZen ? ' app-zen' : '')}>
    <header className="app-header">
      <div className="header-inner">
        <button type="button" className="brand" title={copy.about.share} aria-haspopup="dialog"
          onClick={() => setDialog('share')}><Logo /><span className="brand-copy"><span className="brand-title">{t.app}{window.location.hostname === 'learn2sing-synth-pad-test.daveporkins.chatgpt.site' && <small className="preview-version">v5</small>}</span><small className="brand-sub">Made with AI</small></span></button>
        <div className="header-options">
          <div className="palette-picker header-preference header-style-option" ref={palettePicker}>
            <button type="button" ref={paletteToggle} className="icon-button" aria-label={t.palette}
              title={t.palette} aria-expanded={paletteOpen} onClick={() => setPaletteOpen(!paletteOpen)}>
              <Swatch palette={settings.palette} mode={studio.resolvedMode} />
            </button>
            {paletteOpen && <div className="palette-popover">
              {palettes.map(p => <button type="button" key={p} aria-pressed={settings.palette === p}
                onClick={() => { studio.updateSettings({palette:p}); setPaletteOpen(false); paletteToggle.current?.focus() }}>
                <Swatch palette={p} mode={studio.resolvedMode} />{t.palettes[p]}
              </button>)}
            </div>}
          </div>
          <button type="button" className="icon-button header-preference header-style-option" aria-label={modeLabel} title={modeLabel}
            onClick={() => studio.updateSettings({ colorMode: nextMode })}>
            <HeaderIcon>{modeIcons[settings.colorMode]}</HeaderIcon>
          </button>
          {languageToggle('header-language header-preference')}
          <button type="button" className="icon-button header-preference" aria-label={copy.about.info}
            title={copy.about.info} aria-haspopup="dialog" onClick={() => setDialog('info')}>
            <HeaderIcon><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></HeaderIcon>
          </button>
          <button type="button" className="icon-button settings-button" aria-label={t.audioSettings} title={t.audioSettings}
            onClick={() => { studio.silence(); setSettingsOpen(true) }}>
            <HeaderIcon>
              <path d="M10 3h4l.6 2.5 2 .9 2.3-1.3 2 3.5-1.9 1.8v2.3l1.9 1.8-2 3.5-2.3-1.3-2 .9-.6 2.4h-4l-.6-2.4-2-.9-2.3 1.3-2-3.5L5 12.7v-2.3L3.1 8.6l2-3.5 2.3 1.3 2-.9z" />
              <circle cx="12" cy="11.5" r="3" />
            </HeaderIcon>
          </button>
          <button type="button" className="icon-button zen-button" aria-pressed={activeZen}
            aria-label={activeZen ? t.zenModeOff : t.zenModeOn}
            title={activeZen ? t.zenModeOff : t.zenModeOn}
            onClick={() => activeZen ? exitZen() : enterZen()}>
            <HeaderIcon>
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
              <path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
            </HeaderIcon>
          </button>
          <button type="button" className="icon-button fullscreen-button" aria-pressed={fullscreen.active}
            aria-label={fullscreen.active ? t.fullscreenOff : t.fullscreenOn}
            title={fullscreen.active ? t.fullscreenOff : t.fullscreenOn} onClick={() => void fullscreen.toggle()}>
            <HeaderIcon>{fullscreen.active
              ? <path d="M3 9h6V3m12 6h-6V3M3 15h6v6M21 15h-6v6" />
              : <path d="M9 3H3v6m12-6h6v6M3 15v6h6M15 21h6v-6" />}</HeaderIcon>
          </button>
          <span className={'header-refresh' + (updateReady ? ' is-ready' : '')}>{refresh}</span>
        </div>
      </div>
      <nav className="tabs" aria-label={t.nav}>
        {tabs.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined}
          onClick={() => {
            if (item === tab) return
            studio.silence()
            main.current?.scrollTo(0, 0)
            setClip(undefined)
            setTab(item)
          }}><span className="tab-label">{t[item]}</span><TabIcon tab={item} />
          {item === 'studio' && tab !== 'studio' && recordingActive &&
            <span className="tab-recording" role="img" aria-label={t.recording} />}</button>)}
      </nav>
    </header>
    <main ref={main}>
      {studio.notice && !checkOpen && <div className="notice" role="status">
        <span>{t[studio.notice]}</span>
        <button type="button" aria-label={t.close} onClick={studio.dismissNotice}><span aria-hidden="true">×</span></button>
      </div>}
      <div className="studio-area" hidden={tab !== 'studio'}>
        <Studio studio={studio} blocked={blocked} visible={tab === 'studio'} trainer={trainer}
          clip={clip} onLive={returnToLive}
          importStatus={clipOpenStatus} onImport={file => void openClip(file)}
          zenMode={activeZen} onExitZen={exitZen} />
      </div>
      {tab === 'progress' && <Progress studio={studio} />}
      {tab === 'journal' && <Journal studio={studio} openStatus={clipOpenStatus} onOpen={source => void openClip(source)} />}
    </main>
    {dialog === 'share' && <ShareModal copy={copy} onClose={() => setDialog(undefined)} />}
    {dialog === 'info' && <InfoModal studio={studio} onClose={() => setDialog(undefined)} />}
    {settingsOpen && <StudioSettings studio={studio} onClose={() => setSettingsOpen(false)}
      onEnterZen={enterZen}
      onAdvanced={() => { setSettingsOpen(false); setCheckOpen(true) }}
      onInfo={() => { setSettingsOpen(false); setDialog('info') }}
      onRefresh={() => {
        setSettingsOpen(false)
        void studio.prepareRefresh().then(canReload => {
          if (canReload) return refreshPwaApp()
          setClip(undefined); setTab('journal')
        })
      }} />}
    {checkOpen && <MicCheck studio={studio} trainer={trainer} onClose={() => setCheckOpen(false)} compactPreferences={
      <div className="compact-preferences">
        <div className="compact-palettes" role="group" aria-label={t.palette}>
          {palettes.map(palette => <button key={palette} type="button" className="icon-button"
            title={t.palettes[palette]} aria-label={t.palettes[palette]} aria-pressed={palette === settings.palette}
            onClick={() => studio.updateSettings({ palette })}><Swatch palette={palette} mode={studio.resolvedMode} /></button>)}
        </div>
        {languageToggle('')}{refresh}
      </div>
    } />}
  </div>
}

function TabIcon({ tab }: { tab: Tab }) {
  const paths = {
    studio: 'M2 12h4l3-7 4 14 3-7h6',
    progress: 'M5 19v-5m7 5V9m7 10V4',
    journal: 'M4 5h16v14H4zm4 4h8m-8 5h5',
  }
  return <svg className="tab-icon" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[tab]} /></svg>
}

function Swatch({ palette, mode }: { palette: Palette; mode: ResolvedMode }) {
  return <span className="spectrum" style={{ background: themeSpectrum(palette, mode) }} aria-hidden="true" />
}

function Logo() {
  return <svg className="brand-mark" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
    <defs>
      <linearGradient id="brand-cloud" x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="var(--lilac)" /><stop offset="1" stopColor="var(--highlight)" />
      </linearGradient>
      <linearGradient id="brand-wave">
        <stop stopColor="var(--logoWaveStart)" /><stop offset="1" stopColor="var(--logoWaveEnd)" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="16" r="15" fill="url(#brand-cloud)" />
    <path d="M5 16h2c2.4 0 2.5-6 4.7-6 2.5 0 2.4 12 4.8 12s2.2-9 4.6-9c2 0 2 3 3.8 3H27"
      fill="none" stroke="url(#brand-wave)" strokeOpacity=".7" strokeWidth="2.3" strokeLinecap="round" />
  </svg>
}
