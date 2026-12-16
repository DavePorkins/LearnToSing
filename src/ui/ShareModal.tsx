import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { Locale } from '../i18n'
import { AppDialog } from './AppDialog'
import { appShareUrl, qrPath, qrViewSize } from './qrCode'

const path = qrPath(appShareUrl)
const whatsappUrl = 'https://wa.me/?text=' + encodeURIComponent(appShareUrl)

export function ShareModal({ copy, onClose }: { copy: Locale; onClose: () => void }) {
  const { t, about } = copy
  const [status, setStatus] = useState('')
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(appShareUrl)
      setStatus(about.copied)
    } catch {
      setStatus(about.copyFailed)
    }
  }

  const shareData = { title: t.app, url: appShareUrl }
  const nativeShare = typeof navigator.share === 'function' && (navigator.canShare?.(shareData) ?? true)
  async function share(event: MouseEvent<HTMLAnchorElement>) {
    if (!nativeShare) return
    event.preventDefault()
    try {
      await navigator.share(shareData)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) window.location.assign(whatsappUrl)
    }
  }

  return <AppDialog title={about.share} closeLabel={t.close} onClose={onClose} className="share-dialog">
    <svg className="share-qr" viewBox={`0 0 ${qrViewSize} ${qrViewSize}`} shapeRendering="crispEdges"
      role="img" aria-label={about.qrLabel}>
      <rect width={qrViewSize} height={qrViewSize} fill="white" />
      <path d={path} fill="black" />
    </svg>
    <input className="share-link" aria-label={about.shareLink} value={appShareUrl} readOnly
      onFocus={event => event.currentTarget.select()} />
    <div className="sheet-actions">
      <button type="button" className="primary" onClick={() => void copyLink()}>{about.copyLink}</button>
      <a className="button" href={whatsappUrl} target="_blank" rel="noopener noreferrer"
        onClick={event => void share(event)}>{nativeShare ? about.shareApp : about.whatsapp}</a>
    </div>
    <p className="small secondary" role="status">{status}</p>
  </AppDialog>
}
