import { stretchPcm } from '../audio/clipStretch'
import { analyzeClipPcm } from '../audio/clipAnalysis'

self.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; sampleRate: number; speed?: number }>) => {
  if (data.speed !== undefined) {
    const stretched = stretchPcm(data.samples, data.sampleRate, data.speed)
    self.postMessage(stretched, { transfer: [stretched.buffer] })
    return
  }
  const result = analyzeClipPcm(data.samples, data.sampleRate)
  self.postMessage(result, { transfer: [result.spectrogram.buffer] })
}
