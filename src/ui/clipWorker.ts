import { analyzeClipPcm } from '../audio/clipAnalysis'

self.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; sampleRate: number }>) => {
  const result = analyzeClipPcm(data.samples, data.sampleRate)
  self.postMessage(result, { transfer: [result.spectrogram.buffer] })
}
