import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { appShareUrl, qrMatrix, qrPath, qrViewSize } from '../src/ui/qrCode'

describe('local share QR', () => {
  it('matches an independent version 2-L byte-mode encoding with mask 0', () => {
    expect(appShareUrl).toBe('https://learn2sing.web.app')
    const matrix = qrMatrix(appShareUrl)
    expect(matrix).toHaveLength(25)
    expect(matrix.every(row => row.length === 25 && row.filter(bit => typeof bit === 'boolean').length === 25)).toBe(true)
    const bytes = Buffer.from(matrix.flat().map(Number))
    expect(createHash('sha256').update(bytes).digest('hex'))
      .toBe('2fe404973e886c4971a8e10f7f55889a451becc8481a9383dfdc01fa33099a2e')
  })

  it('renders only dark modules with a four-module quiet zone', () => {
    const path = qrPath(appShareUrl)
    expect(qrViewSize).toBe(33)
    const modules = [...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)]
    expect(modules).toHaveLength(qrMatrix(appShareUrl).flat().filter(Boolean).length)
    expect(modules.every(([, x, y]) => [x, y].every(coord => Number(coord) >= 4 && Number(coord) < 29))).toBe(true)
  })

  it('accepts 32 ASCII bytes and rejects content outside its supported encoding', () => {
    expect(qrMatrix('a'.repeat(32))).toHaveLength(25)
    expect(() => qrMatrix('a'.repeat(33))).toThrow(RangeError)
    expect(() => qrMatrix('ä')).toThrow(RangeError)
  })
})
