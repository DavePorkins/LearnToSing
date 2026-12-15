import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    {
      name: 'learn-to-sing-offline',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const template = readFileSync('sw.template.js', 'utf8')
        const publicFiles = readdirSync('public').sort()
        const hash = createHash('sha256').update(template)
        for (const name of publicFiles) hash.update(name).update(readFileSync('public/' + name))
        const names = Object.keys(bundle).sort()
        for (const name of names) {
          const file = bundle[name]
          hash.update(name).update(file.type === 'asset' ? file.source : file.code)
        }
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: template
            .replace('__BUILD_VERSION__', hash.digest('hex').slice(0, 16))
            .replace('__PRECACHE_FILES__', JSON.stringify([...names, ...publicFiles].map(name => './' + name))),
        })
      },
    },
  ],
})
