import { useEffect, useRef, useState } from 'react'
import { formatNoteName } from '../audio/pitchMath'
import { Journal } from './Journal'
import { MicCheck } from './MicCheck'
import { Piano } from './Piano'
import { refreshPwaApp, subscribePwaUpdate } from './pwaUpdate'
import { Resonance } from './Resonance'
import { useStudio } from './useStudio'
import { VoiceDock } from './VoiceDock'
import { Warmup } from './Warmup'

const tabs = ['home', 'piano', 'warmup', 'journal'] as const
const notations = ['international', 'german'] as const

export function App() {
  const studio = useStudio()
  const { settings, copy } = studio
  const { t } = copy
  const [tab, setTab] = useState<(typeof tabs)[number]>('home')
  const [collapsed, setCollapsed] = useState(false)
  const [checkOpen, setCheckOpen] = useState(false)
  const [updateReady, setUpdateReady] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const main = useRef<HTMLElement>(null)

  useEffect(() => subscribePwaUpdate(setUpdateReady), [])

  function openCheck() {
    studio.stopPractice()
    setCheckOpen(true)
  }

  function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    studio.stopPractice()
    void refreshPwaApp()
  }

  return <div className="app-shell">
    <header className="app-header">
      <div className="header-inner">
        <div className="brand"><img src={import.meta.env.BASE_URL + 'icon.svg'} width={36} height={36} alt="" /><span>{t.app}</span></div>
        <span className="mode-badge"><span aria-hidden="true" />{t[settings.mode]}</span>
        <div className="header-options">
          <div className="segmented" role="group" aria-label={t.language}>
            {(['de', 'en'] as const).map(language => <button type="button" key={language} aria-pressed={settings.language === language}
              onClick={() => studio.updateSettings({ language })}>{t[language]}</button>)}
          </div>
          <div className="segmented" role="group" aria-label={t.notation}>
            {notations.map(notation => <button type="button" key={notation} aria-pressed={settings.notation === notation}
              onClick={() => studio.updateSettings({ notation })}>{formatNoteName(71, notation).slice(0, -1)}</button>)}
          </div>
          <div className="header-actions">
            <button type="button" onClick={openCheck}>{t.micCheck}</button>
            <button
              type="button"
              className={updateReady ? 'refresh-button update-ready' : 'refresh-button'}
              aria-label={updateReady ? t.updateReady : t.refreshApp}
              title={updateReady ? t.updateReady : t.refreshApp}
              disabled={refreshing}
              onClick={handleRefresh}
            >
              <span aria-hidden="true" className={refreshing ? 'spin' : undefined}>↻</span>
            </button>
          </div>
        </div>
      </div>
      <nav className="tabs" aria-label={t.nav}>
        {tabs.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined}
          onClick={() => {
            if (tab === item) return
            studio.stopPractice()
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
      {tab === 'home' && <Resonance studio={studio} />}
      {tab === 'piano' && <Piano studio={studio} blocked={checkOpen} />}
      {tab === 'warmup' && <Warmup studio={studio} />}
      {tab === 'journal' && <Journal studio={studio} />}
    </main>
    <VoiceDock studio={studio} collapsed={collapsed} onCollapse={() => setCollapsed(value => !value)} openCheck={openCheck} />
    {checkOpen && <MicCheck studio={studio} onClose={() => setCheckOpen(false)} />}
  </div>
}
