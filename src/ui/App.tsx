import { useEffect, useRef, useState } from 'react'
import { Journal } from './Journal'
import { MicCheck } from './MicCheck'
import { Progress } from './Progress'
import { refreshPwaApp, subscribePwaUpdate } from './pwaUpdate'
import { Studio } from './Studio'
import { themes } from './themes'
import { useStudio } from './useStudio'
import type { Tab } from './useStudio'
import type { Palette } from '../storage/db'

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
  return <div className="app-shell">
    <header className="app-header">
      <div className="header-inner">
        <div className="brand"><img src={import.meta.env.BASE_URL + 'icon.svg'} width={28} height={28} alt="" /><span>{t.app}</span></div>
        <div className="header-options">
          <div className="palette-picker" ref={palettePicker}>
            <button type="button" className="icon-button" ref={paletteToggle} aria-label={t.palette} title={t.palette}
              aria-expanded={paletteOpen} aria-controls={paletteOpen ? 'theme-palettes' : undefined}
              onClick={() => setPaletteOpen(value => !value)}>
              <Swatches palette={settings.palette} />
            </button>
            {paletteOpen && <div id="theme-palettes" className="palette-popover" role="group" aria-label={t.palette}>
              {palettes.map(palette => <button type="button" key={palette} aria-pressed={palette === settings.palette}
                onClick={() => {
                  studio.updateSettings({ palette })
                  setPaletteOpen(false)
                  paletteToggle.current?.focus()
                }}><Swatches palette={palette} /><span>{t.palettes[palette]}</span></button>)}
            </div>}
          </div>
          <button type="button" className="icon-button mode-toggle" aria-label={t[nextMode]} title={t[nextMode]}
            onClick={() => studio.updateSettings({ colorMode: nextMode })}>
            <span aria-hidden="true">{settings.colorMode === 'light' ? '☀' : '☾'}</span>
          </button>
          <button type="button" className="icon-button text-toggle" aria-label={t.language + ' · ' + t[settings.language]}
            title={t.language} onClick={() => studio.updateSettings({ language: settings.language === 'de' ? 'en' : 'de' })}>
            {t[settings.language]}
          </button>
          <button type="button" className="icon-button text-toggle" aria-label={t.notation + ' · ' + copy.note(71).slice(0, -1)}
            title={t.notation} onClick={() => studio.updateSettings({ notation: settings.notation === 'international' ? 'german' : 'international' })}>
            {copy.note(71).slice(0, -1)}
          </button>
          <button type="button" className="icon-button settings-button" aria-label={t.audioSettings} title={t.audioSettings}
            onClick={() => { studio.silence(); setCheckOpen(true) }}><span aria-hidden="true">⚙</span></button>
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
      {tab === 'studio' && <Studio studio={studio} blocked={checkOpen || paletteOpen} />}
      {tab === 'progress' && <Progress studio={studio} />}
      {tab === 'journal' && <Journal studio={studio} />}
    </main>
    {checkOpen && <MicCheck studio={studio} onClose={() => setCheckOpen(false)} />}
  </div>
}

function Swatches({ palette }: { palette: Palette }) {
  return <span className="swatches" aria-hidden="true">
    {themes[palette].swatches.map(color => <span key={color} style={{ backgroundColor: color }} />)}
  </span>
}
