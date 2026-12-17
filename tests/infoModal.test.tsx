import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { locale } from '../src/i18n'
import { InfoModal } from '../src/ui/InfoModal'

it.each(['de', 'en'] as const)('shows author accountability and links only to the project source in %s', language => {
  const copy = locale(language, 'international')
  const studio = { copy, flushProgress: async () => {}, progress: [] }
  const html = renderToStaticMarkup(<InfoModal studio={studio} onClose={() => {}} />)
  expect(Array.from(html.matchAll(/href="([^"]+)"/g), match => match[1]))
    .toEqual(['https://github.com/DavePorkins/LearnToSing'])
  expect(html.split('</details>')[0]).toContain(copy.about.source)
  expect(html).toContain(copy.about.manifestText)
  expect(html).toContain(copy.about.accountability)
  expect(html.replace('https://github.com/DavePorkins/LearnToSing', '')).not.toMatch(/DavePorkins|tip jar|Trinkgeld/i)
  expect(html).toContain(copy.about.injection)
  const pentatonic = copy.about.glossaryItems.find(item => /pentatoni/i.test(item.term))
  expect(pentatonic?.definition).toMatch(/five notes.*no half steps|fünf Töne.*keine Halbtonschritte/)
})
