const listeners = new Set<(ready: boolean) => void>()
let registration: ServiceWorkerRegistration | null = null
let updateReady = false

function notify(ready: boolean) {
  if (updateReady === ready) return
  updateReady = ready
  for (const listener of listeners) listener(ready)
}

function trackRegistration(reg: ServiceWorkerRegistration) {
  registration = reg
  if (reg.waiting && navigator.serviceWorker.controller) {
    notify(true)
  }
  reg.addEventListener('updatefound', () => {
    const installing = reg.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        notify(true)
      }
    })
  })
}

export function initPwaServiceWorker() {
  const { hostname, protocol } = window.location
  const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]'
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !(protocol === 'https:' || local)) {
    return
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' })
      .then(trackRegistration)
      .catch(error => console.error('LearnToSing service worker registration failed', error))
  }, { once: true })
}

export function subscribePwaUpdate(listener: (ready: boolean) => void) {
  listeners.add(listener)
  listener(updateReady)
  return () => {
    listeners.delete(listener)
  }
}

export async function refreshPwaApp() {
  if ('serviceWorker' in navigator) {
    try {
      const reg = registration ?? (await navigator.serviceWorker.getRegistration()) ?? null
      if (reg) {
        registration = reg
        await Promise.race([
          reg.update().catch(() => undefined),
          new Promise<void>(resolve => window.setTimeout(resolve, 1800)),
        ])
        const waiting = reg.waiting ?? (reg.installing && reg.installing.state === 'installed' ? reg.installing : null)
        if (waiting) {
          let reloaded = false
          const reloadOnce = () => {
            if (reloaded) return
            reloaded = true
            window.location.reload()
          }
          navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true })
          waiting.postMessage({ type: 'SKIP_WAITING' })
          window.setTimeout(reloadOnce, 1200)
          return
        }
      }
    } catch {
      // Fall through to a normal reload if service worker lookup fails.
    }
  }
  window.location.reload()
}
