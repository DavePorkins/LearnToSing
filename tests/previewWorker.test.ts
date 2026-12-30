import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const template = readFileSync('sw.template.js','utf8')
function setup(hostname: string) {
  const handlers: Record<string, (event: any) => void> = {}
  const cache = { addAll: vi.fn(async () => {}), match: vi.fn(async () => 'cached shell') }
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ['learn-to-sing-old','learn-to-sing-build','other-app']),
    delete: vi.fn(async () => true),
  }
  const skipWaiting = vi.fn(async () => {})
  const claim = vi.fn(async () => {})
  const scope = 'https://' + hostname + '/'
  runInNewContext(template.replace('__BUILD_VERSION__','build').replace('__PRECACHE_FILES__','["./index.html","./assets/app.js"]'), {
    URL, Request, caches,
    self: { location: { hostname }, registration: { scope }, clients: { claim }, skipWaiting,
      addEventListener: (name: string, handler: (event: any) => void) => { handlers[name] = handler } },
    fetch: vi.fn(async () => 'network'),
  })
  return { handlers, cache, caches, skipWaiting, claim, scope }
}

describe('preview update recovery', () => {
  it('updates immediately, leaves asset and navigation requests to network, and deletes only Learn2Sing offline caches on the preview host', async () => {
    const {handlers, caches, skipWaiting, claim, scope} = setup('learn2sing-synth-pad-test.daveporkins.chatgpt.site')
    const waitUntil = vi.fn()
    handlers.install({waitUntil})
    await waitUntil.mock.calls[0][0]
    expect(skipWaiting).toHaveBeenCalledOnce()
    expect(caches.open).not.toHaveBeenCalled()
    handlers.activate({waitUntil})
    await waitUntil.mock.calls[1][0]
    expect(caches.delete.mock.calls.flat()).toEqual(['learn-to-sing-old','learn-to-sing-build'])
    expect(claim).toHaveBeenCalledOnce()
    const respondWith = vi.fn()
    handlers.fetch({request:{method:'GET',mode:'navigate',url:scope},respondWith})
    handlers.fetch({request:{method:'GET',mode:'cors',url:scope+'assets/app.js'},respondWith})
    expect(respondWith).not.toHaveBeenCalled()
  })

  it('retains the original Firebase offline behavior and ignores the un-cached recovery path', async () => {
    const {handlers, cache, caches, skipWaiting, scope} = setup('learn2sing.web.app')
    const waitUntil = vi.fn()
    handlers.install({waitUntil})
    await waitUntil.mock.calls[0][0]
    expect(cache.addAll).toHaveBeenCalledOnce()
    expect(skipWaiting).not.toHaveBeenCalled()
    handlers.activate({waitUntil})
    await waitUntil.mock.calls[1][0]
    expect(caches.delete.mock.calls.flat()).toEqual(['learn-to-sing-old'])
    const respondWith = vi.fn()
    handlers.fetch({request:{method:'GET',mode:'navigate',url:scope},respondWith})
    expect(await respondWith.mock.calls[0][0]).toBe('cached shell')
    respondWith.mockClear()
    handlers.fetch({request:{method:'GET',mode:'navigate',url:scope+'assets/preview-recovery.html'},respondWith})
    expect(respondWith).not.toHaveBeenCalled()
  })
})
