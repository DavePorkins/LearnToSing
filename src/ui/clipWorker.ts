import { stretchPcm } from '../audio/clipStretch'
import { analyzeClipPcm, estimateClipKeys } from '../audio/clipAnalysis'
import type { ClipAnalysisResult, ClipKey, ClipNote } from '../audio/clipAnalysis'

export type ClipDisplayAnalysis = Omit<ClipAnalysisResult, 'frames'>
export type ClipWorkerResponse =
  | { type: 'fast'; result: ClipDisplayAnalysis }
  | { type: 'polyphonic'; notes: ClipNote[]; keys: ClipKey[] }
  | { type: 'polyphony-unavailable' }

self.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; sampleRate: number; speed?: number }>) => {
  if (data.speed !== undefined) {
    const stretched = stretchPcm(data.samples, data.sampleRate, data.speed)
    self.postMessage(stretched, { transfer: [stretched.buffer] })
    return
  }
  const { frames, ...result } = analyzeClipPcm(data.samples, data.sampleRate)
  self.postMessage({ type: 'fast', result } satisfies ClipWorkerResponse, { transfer: [result.spectrogram.buffer] })
  void transcribe(data.samples, data.sampleRate, frames, result.notes.length > 0)
}

async function transcribe(samples: Float32Array, sampleRate: number, contour: ClipAnalysisResult['frames'], hasFastNotes: boolean) {
  try {
    const [{ transcribePolyphony }, { default: wasm }, model] = await Promise.all([
      import('../audio/polyphony'),
      import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url&no-inline'),
      fetch(import.meta.env.BASE_URL + 'models/basic-pitch.onnx'),
    ])
    if (!model.ok) throw new Error('Basic Pitch model unavailable')
    const notes = await transcribePolyphony(samples, sampleRate, contour,
      new Uint8Array(await model.arrayBuffer()), new URL(wasm, self.location.href).href)
    if (!notes.length && hasFastNotes) throw new Error('Basic Pitch found no notes')
    self.postMessage({ type: 'polyphonic', notes, keys: estimateClipKeys(notes) } satisfies ClipWorkerResponse)
  } catch {
    self.postMessage({ type: 'polyphony-unavailable' } satisfies ClipWorkerResponse)
  }
}
