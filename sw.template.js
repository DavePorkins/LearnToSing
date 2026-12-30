const previewHost = self.location.hostname === 'learn2sing-synth-pad-test.daveporkins.chatgpt.site'
const cacheName = 'learn-to-sing-__BUILD_VERSION__'
const precache = __PRECACHE_FILES__
const shell = new URL('./index.html', self.registration.scope).href
const cachedUrls = new Set(precache.map(path => new URL(path, self.registration.scope).href))

self.addEventListener('install', event => {
  // The public iteration host must not hold onto stale builds or private-session responses.
  if (previewHost) { event.waitUntil(self.skipWaiting()); return }
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(precache.map(path => new Request(new URL(path, self.registration.scope), { cache: 'reload' })))
  ))
})

// The new version waits for existing tabs to close or an explicit user refresh before retiring the old shell and worklet.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('learn-to-sing-') && (previewHost || key !== cacheName))
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  if (previewHost) return // no interception or offline cache on this test host
  const { request } = event
  const url = new URL(request.url)
  const scope = self.registration.scope
  if (request.method !== 'GET' || !url.href.startsWith(scope)) return
  const path = url.pathname.slice(new URL(scope).pathname.length)
  if (path === '.well-known' || path.startsWith('.well-known/')) return
  // Only serve the shell for app navigations, never for a missing hashed asset.
  const key = request.mode === 'navigate' && !path.startsWith('assets/') ? shell : url.href
  if (!cachedUrls.has(key)) return
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(key)) ?? fetch(request)))
})
