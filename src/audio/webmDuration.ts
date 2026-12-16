const ebmlId = 0x1a45dfa3
const segmentId = 0x18538067
const seekHeadId = 0x114d9b74
const infoId = 0x1549a966
const clusterId = 0x1f43b675
const timestampScaleId = 0x2ad7b1
const durationId = 0x4489

function vintWidth(first: number) {
  return first ? 9 - (32 - Math.clz32(first)) : 0
}

function readElement(bytes: Uint8Array, start: number, limit: number) {
  const idWidth = vintWidth(bytes[start])
  if (!idWidth || idWidth > 4) return
  const sizeAt = start + idWidth
  const sizeWidth = vintWidth(bytes[sizeAt])
  const dataAt = sizeAt + sizeWidth
  if (!sizeWidth || dataAt > limit || dataAt > bytes.length) return

  let id = 0
  for (let i = start; i < sizeAt; i++) id = id * 256 + bytes[i]
  let size = BigInt(bytes[sizeAt] & (0xff >> sizeWidth))
  for (let i = sizeAt + 1; i < dataAt; i++) size = (size << 8n) | BigInt(bytes[i])
  const unknown = size === (1n << BigInt(7 * sizeWidth)) - 1n
  if (!unknown && size > BigInt(limit - dataAt)) return
  return { id, sizeAt, dataAt, end: unknown ? limit : dataAt + Number(size), unknown }
}

function encodeSize(size: number, width: number) {
  let encoded = BigInt(size)
  while (encoded >= (1n << BigInt(7 * width)) - 1n) width++
  encoded |= 1n << BigInt(7 * width)
  const bytes = new Uint8Array(width)
  for (let i = width - 1; i >= 0; i--) {
    bytes[i] = Number(encoded & 0xffn)
    encoded >>= 8n
  }
  return bytes
}

/** Fill the missing duration in a MediaRecorder WebM without rewriting the audio payload. */
export async function patchWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return blob
  // MediaRecorder puts Info near the front. Keep memory use independent of clip length.
  const bytes = new Uint8Array(await blob.slice(0, 65536).arrayBuffer())
  const header = readElement(bytes, 0, blob.size)
  if (header?.id !== ebmlId || header.unknown) return blob
  const segment = readElement(bytes, header.end, blob.size)
  if (segment?.id !== segmentId) return blob

  let info: ReturnType<typeof readElement>
  let indexed = false
  for (let at = segment.dataAt; at < bytes.length;) {
    const child = readElement(bytes, at, segment.end)
    if (!child || child.id === clusterId || child.unknown) break
    if (child.id === seekHeadId) indexed = true
    if (child.id === infoId) info = child
    at = child.end
  }
  if (!info || info.end > bytes.length) return blob

  let scale = 1_000_000
  let duration: ReturnType<typeof readElement>
  let checksum: ReturnType<typeof readElement>
  for (let at = info.dataAt; at < info.end;) {
    const child = readElement(bytes, at, info.end)
    if (!child || child.unknown) return blob
    if (child.id === timestampScaleId) {
      scale = 0
      for (let i = child.dataAt; i < child.end; i++) scale = scale * 256 + bytes[i]
    }
    if (child.id === durationId) duration = child
    if (child.id === 0xbf) checksum = child
    at = child.end
  }
  if (!Number.isSafeInteger(scale) || scale <= 0) return blob

  const fieldWidth = duration ? duration.end - duration.dataAt : 8
  if (fieldWidth !== 4 && fieldWidth !== 8) return blob
  const view = new DataView(bytes.buffer)
  const ticks = durationMs * (1_000_000 / scale)
  if (!Number.isFinite(ticks)) return blob
  if (duration) {
    const existing = fieldWidth === 4 ? view.getFloat32(duration.dataAt) : view.getFloat64(duration.dataAt)
    if (existing > 0 && Number.isFinite(existing)) return blob
  } else if (indexed) {
    // Resizing Info would invalidate the segment-relative offsets in an existing index.
    return blob
  }
  if (checksum) bytes[checksum.sizeAt - 1] = 0xec // Replace the stale CRC with size-preserving Void.

  if (duration) {
    if (fieldWidth === 4) view.setFloat32(duration.dataAt, ticks)
    else view.setFloat64(duration.dataAt, ticks)
    return new Blob([bytes.subarray(0, info.end), blob.slice(info.end)], { type: blob.type })
  }

  const field = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0])
  new DataView(field.buffer).setFloat64(3, ticks)
  const infoSize = encodeSize(info.end - info.dataAt + field.length, info.dataAt - info.sizeAt)
  const growth = field.length + infoSize.length - (info.dataAt - info.sizeAt)
  const segmentSize = segment.unknown ? bytes.subarray(segment.sizeAt, segment.dataAt)
    : encodeSize(segment.end - segment.dataAt + growth, segment.dataAt - segment.sizeAt)
  return new Blob([
    bytes.subarray(0, segment.sizeAt), segmentSize, bytes.subarray(segment.dataAt, info.sizeAt), infoSize,
    bytes.subarray(info.dataAt, info.end), field, blob.slice(info.end),
  ], { type: blob.type })
}
