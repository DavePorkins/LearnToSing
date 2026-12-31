import { useEffect, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { LiveReturnButton, SpectrumDisplayButtons } from './CanvasControls'
import { historyViewport } from './spectrogram'
import type { Studio } from './useStudio'

const sliderMax = 10000

export function LiveTimeline({ studio, earliest, latest, frozenEnd, onSeek, clearCount, onClear, zen, visible }: {
  studio: Studio; earliest: RefObject<number | undefined>; latest: RefObject<number | undefined>; frozenEnd?: number; zen: boolean; visible: boolean
  onSeek: (end?: number) => void; clearCount: number; onClear: () => void
}) {
  const { t } = studio.copy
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
      <span className="timeline-position" aria-hidden="true">{offset < 80 ? t.timeWidthValue(studio.timeSpanSec) : '−' + t.timeWidthValue(offset / 1000)}</span>
    </label>
    <LiveReturnButton studio={studio} live={frozenEnd === undefined} onClick={() => onSeek()} />
  </div>
}
