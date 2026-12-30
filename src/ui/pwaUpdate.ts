const listeners = new Set<(ready: boolean) => void>()
let registration: ServiceWorkerRegistration | null = null
let updateReady = false
let lastCheckAt = 0
const bootAt = typeof performance !== 'undefined' ? performance.now() : 0
const autoReloadKey = 'learn2sing.otaAutoReloaded'

function notify(ready: boolean) {
  if (updateReady === ready) return
  updateReady = ready
  for (const listener of listeners) listener(ready)
}

function maybeAutoApplyOnBoot(worker: ServiceWorker) {
  // If an OTA update finishes installing within the first few seconds after opening
  // the app, silently apply it once so the user lands on the latest build without hunting Refresh.
  if (typeof performance === 'undefined' || performance.now() - bootAt > 6000) return
  try {
    if (sessionStorage.getItem(autoReloadKey) === '1') return
    sessionStorage.setItem(autoReloadKey, '1')
  } catch {
    return
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  worker.postMessage({ type: 'SKIP_WAITING' })
}

function trackRegistration(reg: ServiceWorkerRegistration) {
  registration = reg
  if (reg.waiting && navigator.serviceWorker.controller) {
    notify(true)
    maybeAutoApplyOnBoot(reg.waiting)
  }
  reg.addEventListener('updatefound', () => {
    const installing = reg.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        notify(true)
        maybeAutoApplyOnBoot(installing)
      }
    })
  })
}

function waitForInstalled(worker: ServiceWorker, timeoutMs: number): Promise<ServiceWorker | null> {
  if (worker.state === 'installed') return Promise.resolve(worker)
  if (worker.state === 'redundant' || worker.state === 'activated') return Promise.resolve(null)
  return new Promise(resolve => {
    let settled = false
    const done = (result: ServiceWorker | null) => {
      if (settled) return
      settled = true
      worker.removeEventListener('statechange', onState)
      window.clearTimeout(timer)
      resolve(result)
    }
    const onState = () => {
      if (worker.state === 'installed') done(worker)
      else if (worker.state === 'redundant' || worker.state === 'activated') done(null)
    }
    const timer = window.setTimeout(() => done(worker.state === 'installed' ? worker : null), timeoutMs)
    worker.addEventListener('statechange', onState)
  })
}

async function resolveWaitingWorker(reg: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  if (reg.waiting) return reg.waiting
  if (reg.installing) return waitForInstalled(reg.installing, 4000)

  const found = await new Promise<ServiceWorker | null>(resolve => {
    let settled = false
    const finish = (worker: ServiceWorker | null) => {
      if (settled) return
      settled = true
      reg.removeEventListener('updatefound', onFound)
      window.clearTimeout(timer)
      resolve(worker)
    }
    const onFound = () => finish(reg.installing)
    const timer = window.setTimeout(() => finish(reg.waiting ?? reg.installing), 450)
    reg.addEventListener('updatefound', onFound, { once: true })
    reg.update().then(() => {
      if (reg.waiting || reg.installing) finish(reg.waiting ?? reg.installing)
    }, () => finish(null))
  })
  if (!found) return reg.waiting
  return waitForInstalled(found, 4000)
}

export function initPwaServiceWorker() {
  const { hostname, protocol } = window.location
  const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]'
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !(protocol === 'https:' || local)) {
    return
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' })
      .then(reg => {
        trackRegistration(reg)
        lastCheckAt = Date.now()
        void reg.update().catch(() => undefined)
        document.addEventListener('visibilitychange', () => {
          if (document.hidden || Date.now() - lastCheckAt < 15_000) return
          lastCheckAt = Date.now()
          void reg.update().catch(() => undefined)
        })
      })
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
  if (window.location.hostname === 'learn2sing-synth-pad-test.daveporkins.chatgpt.site') {
    // Explicit update after prepareRefresh() saved active recordings. This
    // test origin must never stay on a stale cache-first app shell.
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
      if (reg?.scope === window.location.origin + '/' &&
          [reg.active,reg.waiting,reg.installing].some(worker => worker && new URL(worker.scriptURL).pathname === '/sw.js')) {
        await reg.unregister()
      }
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.filter(key => key.startsWith('learn-to-sing-')).map(key => caches.delete(key)))
      }
    } catch { /* continue with a fresh network navigation */ }
    window.location.replace('/?preview-refresh=' + Date.now())
    return
  }

  if ('serviceWorker' in navigator) {
    try {
      const reg = registration ?? (await navigator.serviceWorker.getRegistration()) ?? null
      if (reg) {
        registration = reg
        const waiting = await resolveWaitingWorker(reg)
        if (waiting) {
          let reloaded = false
          const reloadOnce = () => {
            if (reloaded) return
            reloaded = true
            window.location.reload()
          }
          navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true })
          waiting.postMessage({ type: 'SKIP_WAITING' })
          window.setTimeout(reloadOnce, 1500)
          return
        }
      }
    } catch {
      // Fall through to a normal reload if service worker lookup fails.
    }
  }
  window.location.reload()
}
