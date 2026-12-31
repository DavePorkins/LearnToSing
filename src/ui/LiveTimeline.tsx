import { useEffect, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { LiveReturnButton, SpectrumDisplayButtons } from './CanvasControls'
import { TimeZoom } from './TimeZoom'
import { historyViewport } from './spectrogram'
import type { Studio } from './useStudio'

const sliderMax = 10000

export function LiveTimeline({ studio, earliest, latest, frozenEnd, onSeek, clearCount, onClear, zen, visible,
  keyboardControlsOpen, onToggleKeyboardControls }: {
  studio: Studio; earliest: RefObject<number | undefined>; latest: RefObject<number | undefined>; frozenEnd?: number; zen: boolean; visible: boolean
  keyboardControlsOpen: boolean; onToggleKeyboardControls?: () => void
  onSeek: (end?: number) => void; clearCount: number; onClear: () => void
}) {
  const { t } = studio.copy
  const usesChords = zen || studio.settings.tuning === '12-edo'
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!visible) return
    const id = window.setInterval(() => setNow(performance.now()), 200)
    return () => window.clearInterval(id)
  }, [visible])

  const windowMs = studio.timeSpanSec * 1000
  const liveEdge = studio.mic === 'on' ? now : latest.current ?? now
  const { maxBack, offset } = historyViewport(liveEdge, earliest.current, windowMs, frozenEnd)
  const value = maxBack ? Math.round((1 - offset / maxBack) * sliderMax) : sliderMax
  const style = { '--timeline-thumb': (100 * windowMs / (windowMs + maxBack)) + '%' } as CSSProperties

  return <div className="live-timeline">
    {!zen && <SpectrumDisplayButtons studio={studio} />}
    {onToggleKeyboardControls && <button type="button" className="studio-pill keyboard-options-toggle"
      aria-label={usesChords ? t.chords : t.keyboardOptions} aria-expanded={keyboardControlsOpen}
      aria-controls="live-keyboard-controls" title={usesChords ? t.chords : t.keyboardOptions} onClick={onToggleKeyboardControls}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round">{usesChords ? <>
          <path d="M3 7h18M3 12h18M3 17h18" />
          <circle cx="8" cy="17" r="2" fill="currentColor" /><circle cx="12" cy="12" r="2" fill="currentColor" />
          <circle cx="16" cy="7" r="2" fill="currentColor" />
        </> : <path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 3v6m4 0v6M6 15v6" />}</svg>
      {usesChords && <span className="timeline-chord-label">{t.chords}</span>}
    </button>}
    {clearCount > 0 && <button type="button" className="studio-pill clear-active-pill"
      aria-label={t.clearAllLoops} title={t.clearAllLoops} onClick={onClear}>× {clearCount}</button>}
    <label className="live-timeline-slider">
      <input type="range" min={0} max={sliderMax} step={1} value={value}
        disabled={maxBack < 80} style={style} aria-label={t.liveTimeline}
        aria-valuetext={offset < 80 ? t.liveShort : t.timelineOffset(offset / 1000)}
        onChange={event => {
          const fraction = event.currentTarget.valueAsNumber / sliderMax
          const at = performance.now()
          const edge = studio.mic === 'on' ? at : latest.current ?? at
          const { maxBack } = historyViewport(edge, earliest.current, windowMs)
          const rewind = (1 - fraction) * maxBack
          setNow(at)
          onSeek(rewind < 80 ? undefined : edge - rewind)
        }} />
    </label>
    <TimeZoom seconds={studio.timeSpanSec} setSeconds={studio.setTimeSpanSec}
      label={t.timeWidth} valueLabel={t.timeWidthValue(studio.timeSpanSec)} title={t.timeZoomHint} />
    <LiveReturnButton studio={studio} live={frozenEnd === undefined} onClick={() => onSeek()} />
  </div>
}
