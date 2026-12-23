import { useEffect, useRef, useState } from 'react'
import { patchWebmDuration } from '../audio/webmDuration'
import type { Clip } from '../storage/db'
import type { ClipSession } from './ClipStudio'
import type { Studio } from './useStudio'

function extension(mimeType: string) {
  if (mimeType.startsWith('audio/mp4')) return 'm4a'
  if (mimeType.startsWith('audio/ogg')) return 'ogg'
  if (mimeType.startsWith('audio/webm')) return 'webm'
  return 'wav'
}

export function clipDownloadName(label: string, createdAt: number, mimeType: string) {
  const clean = label.trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 64) || 'learn-to-sing'
  const date = new Date(createdAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`
  return `${clean}_${stamp}.${extension(mimeType)}`
}

function ClipRow({ clip, studio, disabled, analyze }: {
  clip: Clip; studio: Studio; disabled: boolean; analyze: () => void
}) {
  const { copy } = studio
  const { t } = copy
  const unsaved = studio.isClipUnsaved(clip.id)
  const audio = useRef<HTMLAudioElement>(null)
  const [playback, setPlayback] = useState<{ source: Blob; url: string }>()
  const url = playback?.source === clip.blob ? playback.url : ''
  useEffect(() => {
    const element = audio.current
    return () => element?.pause()
  }, [url])
  const [label, setLabel] = useState(clip.label)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!confirm) return
    const timer = window.setTimeout(() => setConfirm(false), 3500)
    return () => window.clearTimeout(timer)
  }, [confirm])
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    const show = (blob: Blob) => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setPlayback({ source: clip.blob, url: objectUrl })
    }
    if (clip.mimeType.startsWith('audio/webm')) {
      void patchWebmDuration(clip.blob, clip.durationMs).then(show, () => show(clip.blob))
    } else {
      show(clip.blob)
    }
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [clip.blob, clip.durationMs, clip.mimeType])

  const download = clipDownloadName(label.trim() || clip.label, clip.createdAt, clip.mimeType)
  return <article className="clip-row">
    <div className="clip-details">
      <form className="clip-label" onSubmit={async event => {
        event.preventDefault()
        if (!label.trim() || busy) return
        setBusy(true)
        const value = label.trim()
        if (await studio.renameClip(clip, value)) setLabel(value)
        setBusy(false)
      }}>
        <input aria-label={t.clipLabel} maxLength={100} value={label} onChange={event => setLabel(event.currentTarget.value)} />
        {(unsaved || label !== clip.label) && <button type="submit" disabled={!label.trim() || busy}>
          {unsaved ? t.retrySave : t.saveLabel}
        </button>}
      </form>
      <p className="secondary small">{copy.date(clip.createdAt)} · {copy.clock(Math.round(clip.durationMs / 1000))}</p>
      {unsaved && <p role="status">{t.clipUnsaved}</p>}
    </div>
    {url && <audio ref={audio} src={url} controls preload="metadata" aria-label={t.clipPlayer(clip.label)}
      onPlay={() => {
        // Release the mic stream when playing back an idle clip so Android switches from earpiece to full media speaker.
        if (studio.recording === 'idle' && studio.mic === 'on') studio.stopMic()
      }} />}
    <div className="clip-actions">
      <button type="button" className="primary" disabled={disabled || busy} onClick={analyze}>{t.analyzeClip}</button>
      {url && <a className="button" href={url} download={download}>{t.download}</a>}
      <button type="button" className={'danger delete-button' + (confirm ? ' is-armed' : '')} disabled={busy}
        aria-label={confirm ? t.deleteConfirm : t.delete}
        onBlur={() => setConfirm(false)}
        onClick={async () => {
          if (!confirm) {
            setConfirm(true)
            return
          }
          setBusy(true)
          if (!(await studio.deleteClip(clip.id))) {
            setBusy(false)
            setConfirm(false)
          }
        }}>{confirm ? t.deleteConfirm : t.delete}</button>
    </div>
  </article>
}

export function Journal({ studio, onOpen }: { studio: Studio; onOpen: (session: ClipSession) => void }) {
  const { copy, clips } = studio
  const { t } = copy
  const picker = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const disabled = loading || studio.recording !== 'idle'
  async function open(source: File | Clip) {
    if (disabled) return
    setLoading(true)
    setFailed(false)
    try {
      const context = await studio.engine.resumeFromGesture()
      const blob = source instanceof File ? source : source.blob
      const buffer = await context.decodeAudioData(await blob.arrayBuffer())
      const clip = source instanceof File ? await studio.importClip(source, buffer.duration) : source
      if (picker.current) onOpen({ context, buffer, label: clip.label })
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }

  const [storage, setStorage] = useState<StorageEstimate>()
  useEffect(() => {
    let current = true
    navigator.storage?.estimate?.().then(estimate => { if (current) setStorage(estimate) }).catch(() => undefined)
    return () => { current = false }
  }, [clips])
  const size = clips.reduce((total, clip) => total + clip.blob.size, 0)
  return <section className="view journal-view" aria-label={t.journal}>
    <section className="panel journal-panel" aria-label={t.journal}>
      <div className="journal-tools">
        <div>
          <strong>{t.clipStorage(copy.size(size))}</strong>
          <p className="secondary small">{storage?.usage !== undefined && storage.quota !== undefined
            ? t.usedStorage(copy.size(storage.usage), copy.size(storage.quota)) : t.storageUnavailable}</p>
        </div>
        <input hidden ref={picker} type="file" accept="audio/*" onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void open(file)
        }} />
        <button type="button" disabled={disabled} onClick={() => picker.current?.click()}>{t.importAudio}</button>
        <button type="button" onClick={() => void studio.exportMetadata()}>{t.exportMetadata}</button>
      </div>
      {loading && <p role="status">{t.clipLoading}</p>}
      {failed && <p role="alert">{t.clipFailed}</p>}
      {studio.recording !== 'idle' && <p role="status">{t.finishRecording}</p>}
      {clips.length ? clips.map(clip => <ClipRow key={clip.id} clip={clip} studio={studio}
        disabled={disabled} analyze={() => void open(clip)} />)
        : <p className="empty-state">{t.noRecordings}</p>}
    </section>
  </section>
}
