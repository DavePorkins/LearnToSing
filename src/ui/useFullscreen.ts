import { useEffect, useState } from 'react'

/** Actual browser fullscreen when supported, otherwise fill the available viewport. */
export function useFullscreen() {
  const [native, setNative] = useState(false)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    const changed = () => setNative(Boolean(document.fullscreenElement))
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setFallback(false) }
    document.addEventListener('fullscreenchange', changed)
    document.addEventListener('keydown', escape)
    changed()
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  const toggle = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined)
      return
    }
    if (fallback) { setFallback(false); return }
    // Must run in this button's user gesture, without awaiting anything first.
    if (document.documentElement.requestFullscreen) {
      try { await document.documentElement.requestFullscreen(); return } catch { /* browser denied */ }
    }
    setFallback(true)
  }
  return { active: native || fallback, fallback, toggle }
}
