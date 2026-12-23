import { MpmDetector } from './mpm'
import { centsBetween } from './pitchMath'
import { probeSettleSec, type AcousticProbe, type PitchFrame, type ReferenceTone } from './pitchProtocol'

const referenceTolerance = 8
const nearUnisonTolerance = 22
const minRms = 0.0012
const notchQ = 16

export function referenceFrequency(tone: ReferenceTone, at: number) {
  if (tone.glideEnd <= tone.at || at >= tone.glideEnd) return tone.targetHz
  const progress = Math.max(0, (at - tone.at) / (tone.glideEnd - tone.at))
  return tone.referenceHz * (tone.targetHz / tone.referenceHz) ** progress
}

/** Reuses its windows and pitch workspace throughout analysis. */
export class VoiceDiscriminator {
  private readonly filtered: Float32Array
  readonly filteredPitch: Float32Array
  private readonly window: Float32Array
  private readonly probeScale: number
  private readonly detector: MpmDetector
  private readonly residual = { frequency: 0, clarity: 0, rms: 0, peak: 0 }
  private readonly pitchHistory = new Float64Array(16)
  private cursor = 0
  private onset = 0
  private baselineRms = 0
  private baselineRatio = 0
  private referenceId = -1
  private referenceAt = -Infinity

  // Complex amplitudes (cosine, sine) at H1..H4. The mic and render bus
  // share an audio-clock oscillator, which keeps rotating even through a null.
  private readonly micIQ = new Float64Array(8)
  private readonly renderIQ = new Float64Array(8)
  private readonly before = new Float64Array(8)
  private readonly beforeRender = new Float64Array(8)
  private readonly echo = new Float64Array(8)
  private readonly prediction = new Float64Array(8)
  private probe?: AcousticProbe
  private calibrated = false
  private isolated = false
  private readonly isolatedIQ = new Float64Array(8)
  private returning = false
  private lastCheck = -Infinity
  private confirmations = 0

  constructor(private readonly sampleRate: number, analysisLength: number, pitchLength: number) {
    this.filtered = new Float32Array(analysisLength)
    this.filteredPitch = this.filtered.subarray(analysisLength - pitchLength)
    this.detector = new MpmDetector(sampleRate, { minHz: 64, maxHz: 1450, clarityThreshold: 0.78, minRms })
    this.window = new Float32Array(pitchLength)
    let sum = 0
    for (let i = 0; i < pitchLength; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (pitchLength - 1))
      sum += this.window[i]
    }
    this.probeScale = 2 / (sum * sum)
    this.pitchHistory.fill(NaN)
  }

  reset() {
    this.probe = undefined
    this.isolated = this.calibrated = false
    this.returning = false
    this.confirmations = 0
    this.lastCheck = -Infinity
    this.beforeRender.fill(0)
    this.before.fill(0)
    this.referenceId = -1
    this.referenceAt = -Infinity
    this.cursor = 0
    this.pitchHistory.fill(NaN)
    this.onset = this.baselineRms = this.baselineRatio = 0
  }

  /** Return true when telemetry should use the recovered residual waveform. */
  analyze(samples: Float32Array, pitch: Float32Array, frame: PitchFrame, tone: ReferenceTone,
    referenceHz: number, availableSamples: number, otherTones: readonly ReferenceTone[],
    render?: Float32Array, end = frame.timestamp, command?: AcousticProbe) {
    if (tone.id !== this.referenceId || tone.at !== this.referenceAt) {
      this.reset()
      this.referenceId = tone.id
      this.referenceAt = tone.at
    }
    if (tone.activeSustain && render) {
      // A second app voice would contaminate both the transfer estimate and
      // the cleared window. Wait for its release and the delayed acoustic tail.
      let clean = availableSamples === samples.length
      for (let i = 0; i < otherTones.length; i++) {
        const other = otherTones[i]
        if (other !== tone && other.at <= frame.timestamp && frame.timestamp < other.stopAt + probeSettleSec) clean = false
      }
      if (!clean) {
        this.reset()
        frame.isLikelyReference = true
        frame.voiceEvidence = 'echo'
        return false
      }
      return this.active(samples, pitch, frame, tone, render, end, command)
    }
    const time = frame.timestamp
    const offset = frame.frequency > 0 ? centsBetween(frame.frequency, referenceHz) : Infinity
    const matches = Math.abs(offset) <= referenceTolerance
    const gliding = time - 0.064 < tone.glideEnd && tone.glideEnd > tone.at
    const glideStartHz = referenceFrequency(tone, time - 0.064)
    const glideEndHz = referenceFrequency(tone, time)
    const glideLow = Math.min(glideStartHz, glideEndHz) * 0.995
    const glideHigh = Math.max(glideStartHz, glideEndHz) * 1.005
    const followsGlide = gliding && frame.frequency >= glideLow && frame.frequency <= glideHigh

    const frequency = matches ? frame.frequency : referenceHz
    const fundamental = this.goertzel(pitch, frequency)
    const overtones = this.goertzel(pitch, frequency * 2) + this.goertzel(pitch, frequency * 3)
      + this.goertzel(pitch, frequency * 4)
    const ratio = overtones / Math.max(1e-10, fundamental)
    const spread = this.spread(offset)

    if (matches && !gliding && (!this.baselineRms || time - this.onset <= 0.224)) {
      if (!this.baselineRms) this.onset = time
      this.baselineRms = Math.max(this.baselineRms, frame.rms)
      this.baselineRatio = Math.max(this.baselineRatio, ratio)
    }
    const stepUp = this.baselineRms > 0 && frame.rms > Math.max(this.baselineRms * 1.22, this.baselineRms + minRms)
    const richer = ratio > Math.max(0.018, this.baselineRatio + 0.014, this.baselineRatio * 1.35)
      && overtones > minRms * minRms
    // At unison the notch would remove both fundamentals. Keep the unfiltered
    // pitch whenever the mic signal plausibly contains a voice, even a steady one.
    // A gain change alone can be caused by moving the loudspeaker.
    if (matches && !gliding && (richer || (stepUp && spread >= 1.5))) return false
    // Near unison, require both harmonic evidence and a level above the speaker baseline.
    if (!gliding && Math.abs(offset) <= nearUnisonTolerance && richer
      && frame.rms > Math.max(this.baselineRms * 1.08, minRms * 3)) return false

    // A mixed window can yield a subharmonic or no MPM candidate at all. Look
    // for the reference's energy as well as a direct fundamental match.
    const highPartials = referenceHz < 65 && overtones >= 0.6 * frame.rms * frame.rms
    const hasEcho = fundamental > minRms * minRms && fundamental >= 0.18 * frame.rms * frame.rms
    if (!matches && !followsGlide && !hasEcho && !highPartials) return false

    // Decide whether the original pitch is consistent with the playback before
    // probing for a different note. A missing notch residual is not voice evidence.
    frame.isLikelyReference = matches || followsGlide || frame.frequency <= 0
      || this.matchesReference(frame.frequency, tone, referenceHz, time, otherTones)
    if (followsGlide) return false

    this.notch(samples, availableSamples, referenceHz)
    this.detector.detect(this.filteredPitch, this.residual)
    const residualHz = this.residual.frequency
    if (residualHz > 0 && this.residual.rms >= minRms && this.residual.clarity >= 0.78
      // The notch rings slightly detuned at level steps. Near-unison voice
      // evidence was already checked above on the unfiltered waveform.
      && Math.abs(centsBetween(residualHz, referenceHz)) > nearUnisonTolerance
      && !(gliding && residualHz >= glideLow && residualHz <= glideHigh)
      && !this.matchesReference(residualHz, tone, referenceHz, time, otherTones)) {
      frame.frequency = residualHz
      frame.clarity = this.residual.clarity
      frame.isLikelyReference = false
      return true
    }

    return false
  }

  private demodulate(mic: Float32Array, render: Float32Array, hz: number, end: number) {
    const scale = Math.sqrt(2 * this.probeScale)
    for (let h = 1; h <= 4; h++) {
      const angle = 2 * Math.PI * hz * h
      const stepC = Math.cos(angle / this.sampleRate)
      const stepS = Math.sin(angle / this.sampleRate)
      const start = angle * (end - mic.length / this.sampleRate)
      let c = Math.cos(start), s = Math.sin(start)
      let x = 0, y = 0, u = 0, v = 0
      for (let i = 0; i < mic.length; i++) {
        const a = mic[i] * this.window[i], b = render[i] * this.window[i]
        x += a * c
        y += a * s
        u += b * c
        v += b * s
        const next = c * stepC - s * stepS
        s = s * stepC + c * stepS
        c = next
      }
      const j = 2 * h - 2
      this.micIQ[j] = x * scale
      this.micIQ[j + 1] = y * scale
      this.renderIQ[j] = u * scale
      this.renderIQ[j + 1] = v * scale
    }
  }

  // Model the complex transfer function per partial, not the total mic RMS.
  private fitEcho(subtractVoice: boolean) {
    for (let j = 0; j < 8; j += 2) {
      const u = this.beforeRender[j], v = this.beforeRender[j + 1]
      const power = u * u + v * v
      // Even partials were never muted. Use them as a path-change guard.
      const odd = subtractVoice && j % 4 === 0
      const x = this.before[j] - (odd ? this.isolatedIQ[j] : 0)
      const y = this.before[j + 1] - (odd ? this.isolatedIQ[j + 1] : 0)
      this.echo[j] = power > 1e-8 ? (x * u + y * v) / power : 0
      this.echo[j + 1] = power > 1e-8 ? (y * u - x * v) / power : 0
    }
    this.calibrated = true
  }

  private predict() {
    for (let j = 0; j < 8; j += 2) {
      const x = this.echo[j], y = this.echo[j + 1]
      const u = this.renderIQ[j], v = this.renderIQ[j + 1]
      this.prediction[j] = x * u - y * v
      this.prediction[j + 1] = y * u + x * v
    }
  }

  // Read fractional delays from the worklet's linearized 160 ms ring.
  // Four-point Lagrange interpolation avoids linear interpolation's HF droop.
  private comb(samples: Float32Array, delay: number) {
    const n = Math.floor(delay), t = delay - n
    const a = -t * (1 - t) * (2 - t) / 6
    const b = (1 + t) * (1 - t) * (2 - t) / 2
    const c = (1 + t) * t * (2 - t) / 2
    const d = -(1 + t) * t * (1 - t) / 6
    for (let i = samples.length - this.filteredPitch.length; i < samples.length; i++) {
      const k = i - n
      const delayed = samples[k + 1] * a + samples[k] * b + samples[k - 1] * c + samples[k - 2] * d
      this.filtered[i] = (samples[i] - delayed) * 0.5
    }
  }

  private removeOddEcho(hz: number, end: number) {
    for (let j = 0; j <= 4; j += 4) {
      const angle = 2 * Math.PI * hz * (1 + j / 2)
      const stepC = Math.cos(angle / this.sampleRate), stepS = Math.sin(angle / this.sampleRate)
      const start = angle * (end - this.filteredPitch.length / this.sampleRate)
      let c = Math.cos(start), s = Math.sin(start)
      for (let i = 0; i < this.filteredPitch.length; i++) {
        this.filteredPitch[i] -= this.prediction[j] * c + this.prediction[j + 1] * s
        const next = c * stepC - s * stepS
        s = s * stepC + c * stepS
        c = next
      }
    }
  }

  private distinctPitch(hz: number) {
    this.detector.detect(this.filteredPitch, this.residual)
    const f = this.residual.frequency
    if (!f || this.residual.clarity < 0.82) return false
    const nearest = Math.max(1, Math.round(f / hz))
    // High-order distortion can make MPM report a subharmonic that has no
    // energy in the microphone signal. Require an actual spectral component.
    return Math.abs(centsBetween(f, hz * nearest)) > 90
      && this.goertzel(this.filteredPitch, f) > Math.max(minRms ** 2, this.residual.rms ** 2 * 0.06)
  }

  private accept(frame: PitchFrame) {
    frame.frequency = this.residual.frequency
    frame.clarity = this.residual.clarity
    frame.voiceEvidence = 'verified'
    frame.isLikelyReference = false
    return true
  }

  private analyzeProbe(samples: Float32Array, frame: PitchFrame, probe: AcousticProbe, hz: number,
    digital: number, level: number) {
    const time = frame.timestamp
    const z = this.micIQ, r = this.renderIQ
    frame.voiceEvidence = 'verifying'
    if (time < probe.plateau + probeSettleSec || time >= probe.restore) return false
    const pre = Math.hypot(this.beforeRender[0], this.beforeRender[1])
    if (pre < 0.0001) return false
    this.lastCheck = time
    if (probe.kind === 'phase') {
      // Odd distortion also changes sign. A changing path can mimic a
      // nonzero half-sum, so use it to request an isolated measurement.
      const independent = Math.hypot((this.before[0] + z[0]) / 2, (this.before[1] + z[1]) / 2,
        (this.before[4] + z[4]) / 2, (this.before[5] + z[5]) / 2)
      const inverted = Math.hypot(this.beforeRender[0] + r[0], this.beforeRender[1] + r[1]) < pre * 0.1
      this.calibrated = inverted && independent < Math.max(0.003, level * 0.06)
      if (this.calibrated) this.fitEcho(false)
      this.isolated = false
      return false
    }
    // Never trust a timestamp alone if the renderer did not actually clear H1.
    if (digital > pre * 0.035) {
      this.calibrated = this.isolated = false
      return false
    }
    this.comb(samples, this.sampleRate / (2 * hz))
    this.detector.detect(this.filteredPitch, this.residual)
    const floor = Math.max(0.002, Math.hypot(this.before[0], this.before[1]) * 0.045)
    if (level < floor || !this.residual.frequency || Math.abs(centsBetween(this.residual.frequency, hz)) > 90) {
      this.confirmations = 0
      this.isolated = false
      this.fitEcho(false)
      frame.voiceEvidence = 'echo'
      return false
    }
    if (++this.confirmations < 3) return false
    this.isolatedIQ.set(z)
    this.isolated = true
    frame.probeVerified = true
    return this.accept(frame)
  }

  private active(samples: Float32Array, pitch: Float32Array, frame: PitchFrame, tone: ReferenceTone,
    render: Float32Array, end: number, command?: AcousticProbe) {
    const time = frame.timestamp, hz = tone.targetHz
    frame.voiceEvidence = 'echo'
    frame.isLikelyReference = true
    if (time < tone.glideEnd + probeSettleSec || time >= tone.stopAt || hz < 64 || hz > 1450) return false
    this.demodulate(pitch, render, hz, end)
    const z = this.micIQ, r = this.renderIQ
    const level = Math.hypot(z[0], z[1])
    const digital = Math.hypot(r[0], r[1])
    if (command && command.id === tone.id && command.start >= tone.glideEnd && command !== this.probe) {
      this.probe = command
      this.isolated = false
      this.returning = true
      this.confirmations = 0
    }
    const probe = this.probe
    // Allow 160 ms of acoustic delay, decay, the entire pitch window and T/2.
    if (probe && time < probe.end + probeSettleSec) {
      return this.analyzeProbe(samples, frame, probe, hz, digital, level)
    }

    if (digital < 0.0001) return false
    // If singing began inside the probe, only the returning window contains
    // both signals. Otherwise remove the independently measured voice from A.
    const deltaX = z[0] - this.before[0], deltaY = z[1] - this.before[1]
    if (this.returning && this.isolated && !this.calibrated) {
      const onset = Math.hypot(deltaX - this.isolatedIQ[0], deltaY - this.isolatedIQ[1])
        < Math.hypot(deltaX, deltaY) * 0.4
      this.fitEcho(!onset)
    }
    if (this.calibrated) this.predict()
    const e = this.prediction
    const evenChange = Math.hypot(z[2] - e[2], z[3] - e[3], z[6] - e[6], z[7] - e[7])
    const jump = !this.returning && this.calibrated && (
      Math.abs(digital - Math.hypot(this.beforeRender[0], this.beforeRender[1])) > digital * 0.1
      || (Math.hypot(deltaX, deltaY) > Math.max(0.006, level * 0.14)
        && evenChange > Math.max(0.003, level * 0.05)))
    this.returning = false
    this.before.set(z)
    this.beforeRender.set(r)
    if (jump) this.calibrated = this.isolated = false

    // Four periods reject the entire harmonic stack. At its blind spots
    // (e.g. 3/4 f0 or a lower octave) use the narrower biquad bank.
    this.comb(samples, 4 * this.sampleRate / hz)
    if (this.distinctPitch(hz)) return this.accept(frame)
    this.notch(samples, samples.length, hz, 4)
    if (this.distinctPitch(hz)) return this.accept(frame)

    if (this.calibrated) {
      const difference = Math.hypot(z[0] - e[0], z[1] - e[1])
      const floor = Math.max(0.002, Math.hypot(e[0], e[1]) * 0.06)
      if (difference < floor) {
        this.isolated = false
        if (time - this.lastCheck < 3) return false
      } else if (this.isolated) {
        this.comb(samples, this.sampleRate / (2 * hz))
        this.removeOddEcho(hz, end)
        this.detector.detect(this.filteredPitch, this.residual)
        if (this.residual.frequency && Math.abs(centsBetween(this.residual.frequency, hz)) <= 90) {
          return this.accept(frame)
        }
        frame.voiceEvidence = 'uncertain'
        return false
      }
    }
    // A changed complex residual alone cannot distinguish motion from voice.
    this.calibrated = this.isolated = false
    frame.voiceEvidence = 'candidate'
    return false
  }

  private spread(offset: number) {
    // Missing/off-note frames age out old evidence just like in-range frames.
    this.pitchHistory[this.cursor] = Math.abs(offset) <= 35 ? offset : NaN
    this.cursor = (this.cursor + 1) % this.pitchHistory.length
    let low = Infinity
    let high = -Infinity
    let displaced = 0
    for (let i = 0; i < this.pitchHistory.length; i++) {
      const cents = this.pitchHistory[i]
      if (!Number.isFinite(cents)) continue
      low = Math.min(low, cents)
      high = Math.max(high, cents)
      if (Math.abs(cents) >= 1) displaced++
    }
    // A gain step perturbs MPM only while it crosses the 64 ms window.
    return displaced >= 5 ? high - low : 0
  }

  private matchesReference(hz: number, selected: ReferenceTone, referenceHz: number, time: number,
    tones: readonly ReferenceTone[]) {
    // Residual overtones, including the fourth partial, can outlast the first
    // three harmonics after filtering.
    if (this.isReferencePartial(hz, referenceHz)) return true
    for (let i = 0; i < tones.length; i++) {
      const tone = tones[i]
      if (tone !== selected && tone.at <= time && time < tone.stopAt + 0.064
        && this.isReferencePartial(hz, referenceFrequency(tone, time - 0.032))) return true
    }
    return false
  }

  private isReferencePartial(hz: number, referenceHz: number) {
    const multiple = Math.round(hz / referenceHz)
    return multiple >= 1 && multiple <= 4
      && Math.abs(centsBetween(hz, referenceHz * multiple)) <= referenceTolerance
  }

  private goertzel(samples: Float32Array, frequency: number) {
    if (frequency >= this.sampleRate * 0.5) return 0
    const coefficient = 2 * Math.cos(2 * Math.PI * frequency / this.sampleRate)
    let previous = 0
    let older = 0
    for (let i = 0; i < samples.length; i++) {
      const next = samples[i] * this.window[i] + coefficient * previous - older
      older = previous
      previous = next
    }
    return Math.max(0, previous * previous + older * older - coefficient * previous * older) * this.probeScale
  }

  private notch(samples: Float32Array, availableSamples: number, frequency: number, partials = 3) {
    // Prime the filters on the preceding 96 ms before measuring the 64 ms tail.
    const start = samples.length - availableSamples
    for (let i = start; i < samples.length; i++) this.filtered[i] = samples[i]
    for (let harmonic = 1; harmonic <= partials && harmonic * frequency < this.sampleRate / 2; harmonic++) {
      const angle = 2 * Math.PI * harmonic * frequency / this.sampleRate
      const alpha = Math.sin(angle) / (2 * notchQ)
      const b0 = 1 / (1 + alpha)
      const b1 = -2 * Math.cos(angle) * b0
      const a2 = (1 - alpha) * b0
      let delay1 = 0
      let delay2 = 0
      for (let i = start; i < samples.length; i++) {
        const input = this.filtered[i]
        const output = b0 * input + delay1
        delay1 = b1 * (input - output) + delay2
        delay2 = b0 * input - a2 * output
        this.filtered[i] = output
      }
    }
  }
}
