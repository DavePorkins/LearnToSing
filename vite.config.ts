import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/',
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        chunkFileNames: 'assets/clip-neural/[name]-[hash].js',
        assetFileNames: 'assets/clip-neural/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    react(),
    {
      name: 'learn-to-sing-offline',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const template = readFileSync('sw.template.js', 'utf8')
        const publicFiles = readdirSync('public', { recursive: true, withFileTypes: true })
          .filter(entry => entry.isFile())
          .map(entry => (entry.parentPath + '/' + entry.name).slice('public/'.length).replaceAll('\\', '/'))
          .sort()
        const hash = createHash('sha256').update(template)
        for (const name of publicFiles) hash.update(name).update(readFileSync('public/' + name))
        const names = Object.keys(bundle).sort()
        for (const name of names) {
          const file = bundle[name]
          hash.update(name).update(file.type === 'asset' ? file.source : file.code)
        }
        const files = [...names, ...publicFiles]
        const lazyFiles = files.filter(name => name === 'models/basic-pitch.onnx' || name.startsWith('assets/clip-neural/'))
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: template
            .replace('__BUILD_VERSION__', hash.digest('hex').slice(0, 16))
            .replace('__PRECACHE_FILES__', JSON.stringify(files
              .filter(name => name !== 'assets/preview-recovery.html' && !name.startsWith('models/') && !lazyFiles.includes(name))
              .map(name => './' + name))) + `
// Optional model assets enter the versioned cache only when requested by Clip Studio.
const lazyUrls = new Set(${JSON.stringify(lazyFiles)}.map(path => new URL(path, self.registration.scope).href))
self.addEventListener('fetch', event => {
  if (previewHost) return
  const { request } = event
  if (request.method !== 'GET' || request.mode === 'navigate' || !lazyUrls.has(request.url)) return
  const resource = caches.open(cacheName).then(async cache => {
    const stored = await cache.match(request)
    if (stored) return { response: stored }
    const response = await fetch(request)
    const saved = response.ok && response.status === 200 ? cache.put(request, response.clone()) : undefined
    return { response, saved }
  })
  event.respondWith(resource.then(({ response }) => response))
  event.waitUntil(resource.then(({ saved }) => saved).catch(() => {}))
})
`,
        })
      },
    },
  ],
})
