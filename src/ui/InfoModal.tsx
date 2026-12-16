import { useEffect, useState } from 'react'
import { buildAgentHandoff } from '../storage/agentHandoff'
import { AppDialog } from './AppDialog'
import type { Studio } from './useStudio'

const sourceUrl = 'https://github.com/DavePorkins/LearnToSing'
const securityUrl = 'https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html'
const terminologyUrl = 'https://www.nats.org/_Library/Science_Informed_Voice_Pedagogy_Resource/Terminology_and_Definitions_1st_update_10-24-22_docx.pdf'
const registerUrl = 'https://www.lam.jussieu.fr/Membres/Castellengo/publications/2009a-Vocal-Registers-revisited_Engl.pdf'

export function InfoModal({ studio, onClose }: { studio: Studio; onClose: () => void }) {
  const { copy, flushProgress, progress } = studio
  const { t, about } = copy
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => {
    let active = true
    void flushProgress(true).then(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [flushProgress])
  const snapshot = buildAgentHandoff(progress)
  const payload = JSON.stringify(snapshot, null, 2)

  async function copySnapshot() {
    try {
      await navigator.clipboard.writeText(payload)
      setStatus(about.copied)
    } catch {
      setStatus(about.copyFailed)
    }
  }

  function downloadSnapshot() {
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'learn2sing-practice.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <AppDialog title={about.info} closeLabel={t.close} onClose={onClose} className="info-dialog">
    <details name="about-sections" open>
      <summary>{about.manifest}</summary>
      <p className="ai-badge">{about.builtWithAi}</p>
      <ul><li>{about.manifestText}</li><li>{about.tipJar}</li></ul>
      <a className="sheet-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">{about.source}</a>
    </details>
    <details name="about-sections">
      <summary>{about.privacy}</summary>
      <ul><li>{about.localFirst}</li><li>{about.transparency}</li><li>{about.injection}</li></ul>
      <a className="sheet-link" href={securityUrl} target="_blank" rel="noopener noreferrer">{about.injectionSource}</a>
    </details>
    <details name="about-sections">
      <summary>{about.glossary}</summary>
      <div className="glossary">
        {about.glossaryItems.map(({ term, definition }) => <details key={term} name="glossary-terms">
          <summary>{term}</summary>
          <p>{definition}</p>
        </details>)}
      </div>
      <div className="sheet-actions">
        <a className="sheet-link" href={terminologyUrl} target="_blank" rel="noopener noreferrer">{about.voiceSource}</a>
        <a className="sheet-link" href={registerUrl} target="_blank" rel="noopener noreferrer">{about.registerSource}</a>
      </div>
    </details>
    <details name="about-sections">
      <summary>{about.handoff}</summary>
      <p>{about.handoffText}</p>
      {snapshot.range.length === 2 && <p className="small secondary">
        {t.vocalRange} · {t.octaveRange(copy.note(snapshot.range[0].midi), copy.note(snapshot.range[1].midi))}
      </p>}
      <div className="sheet-actions">
        <button type="button" className="primary" disabled={!ready} onClick={() => void copySnapshot()}>{about.copySnapshot}</button>
        <button type="button" disabled={!ready} onClick={downloadSnapshot}>{about.downloadSnapshot}</button>
      </div>
      <p className="small secondary" role="status">{status}</p>
    </details>
  </AppDialog>
}
