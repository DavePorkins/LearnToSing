import { useEffect, useState } from 'react'

/** Fill the app viewport without triggering the browser's native fullscreen prompt. */
export function useFullscreen() {
  const [active, setActive] = useState(false)
  useEffect(() => {
    if (!active) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setActive(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [active])
  return { active, toggle: () => setActive(value => !value), enter: () => setActive(true) }
}
