import { useEffect, useState } from 'react'

export function useFullscreen() {
  const [active, setActive] = useState(false)
  function exit() {
    setActive(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => setActive(!!document.fullscreenElement))
  }
  function enter() {
    setActive(true)
    // Keep the compact layout on browsers that only allow CSS fullscreen.
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {})
  }
  useEffect(() => {
    const sync = () => setActive(!!document.fullscreenElement)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) exit()
    }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  return { active, toggle: active ? exit : enter, enter }
}
