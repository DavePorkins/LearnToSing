export const appShareUrl = 'https://learn2sing.web.app'

// QR version 2-L uses a single block of 34 data and 10 error correction codewords.
const size = 25
const dataLength = 34
const parityLength = 10
const quietZone = 4
export const qrViewSize = size + 2 * quietZone

function multiply(a: number, b: number) {
  let product = 0
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d)
    if ((b >>> bit) & 1) product ^= a
  }
  return product
}

function codewords(value: string) {
  const bytes = new TextEncoder().encode(value)
  if (bytes.length > dataLength - 2 || bytes.some(byte => byte > 127)) {
    throw new RangeError('QR version 2-L requires an ASCII payload of at most 32 bytes')
  }
  const bits: number[] = []
  function append(value: number, width: number) {
    for (let bit = width - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1)
  }
  append(0b0100, 4)
  append(bytes.length, 8)
  for (const byte of bytes) append(byte, 8)
  append(0, 4)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((word, bit) => (word << 1) | bit, 0))
  }
  for (let pad = 0xec; data.length < dataLength; pad ^= 0xec ^ 0x11) data.push(pad)

  // Build the Reed–Solomon generator from its consecutive roots in GF(256).
  const generator = new Uint8Array(parityLength)
  generator[parityLength - 1] = 1
  let root = 1
  for (let i = 0; i < parityLength; i++) {
    for (let j = 0; j < parityLength; j++) {
      generator[j] = multiply(generator[j], root) ^ (generator[j + 1] ?? 0)
    }
    root = multiply(root, 2)
  }
  const parity = new Uint8Array(parityLength)
  for (const word of data) {
    const factor = word ^ parity[0]
    parity.copyWithin(0, 1)
    parity[parityLength - 1] = 0
    for (let i = 0; i < parityLength; i++) parity[i] ^= multiply(generator[i], factor)
  }
  return [...data, ...parity]
}

export function qrMatrix(value: string): boolean[][] {
  const words = codewords(value)
  const modules = Array.from({ length: size }, () => new Array<boolean | undefined>(size))
  const set = (x: number, y: number, dark: boolean) => { modules[y][x] = dark }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = Math.max(0, cy - 4); y <= Math.min(size - 1, cy + 4); y++) {
      for (let x = Math.max(0, cx - 4); x <= Math.min(size - 1, cx + 4); x++) {
        const distance = Math.max(Math.abs(x - cx), Math.abs(y - cy))
        set(x, y, distance !== 2 && distance !== 4)
      }
    }
  }
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0)
    set(6, i, i % 2 === 0)
  }
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) set(18 + dx, 18 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }

  // Precomputed BCH format word for error correction level L and mask 0.
  const formatBit = (index: number) => Boolean((0x77c4 >>> index) & 1)
  for (let i = 0; i <= 5; i++) set(8, i, formatBit(i))
  set(8, 7, formatBit(6))
  set(8, 8, formatBit(7))
  set(7, 8, formatBit(8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, formatBit(i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, formatBit(i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, formatBit(i))
  set(8, size - 8, true)

  let bit = 0
  let upwards = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--
    for (let row = 0; row < size; row++) {
      const y = upwards ? size - 1 - row : row
      for (let x = right; x >= right - 1; x--) {
        if (modules[y][x] !== undefined) continue
        const word = words[bit >>> 3] ?? 0
        const dark = Boolean((word >>> (7 - (bit & 7))) & 1)
        set(x, y, dark !== ((x + y) % 2 === 0))
        bit++
      }
    }
    upwards = !upwards
  }
  return modules.map(row => row.map(Boolean))
}

export function qrPath(value: string) {
  return qrMatrix(value).flatMap((row, y) => row.flatMap((dark, x) =>
    dark ? [`M${x + quietZone} ${y + quietZone}h1v1h-1z`] : [])).join('')
}
