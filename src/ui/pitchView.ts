import { isNoteInScale } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { TrainerConfig } from '../curriculum/trainer'

const naturalNotes = new Set([0, 2, 4, 5, 7, 9, 11])

export const pitchMinMidi = 24
export const pitchMaxMidi = 132
export const fullPitchView = { min: pitchMinMidi, max: pitchMaxMidi }
export const minTimeSpan = 1
export const maxTimeSpan = 120
export const defaultTimeSpan = 3

export type ZoomMode = 'auto' | 'full' | 'manual'
export type PitchView = { min: number; max: number }

export function clampPitchView(min: number, span: number): PitchView {
  const width = Math.min(pitchMaxMidi - pitchMinMidi, span)
  const low = Math.max(pitchMinMidi, Math.min(pitchMaxMidi - width, min))
  return { min: low, max: low + width }
}

export function zoomPitchView(range: PitchView, factor: number, anchor = 0.5): PitchView {
  const span = range.max - range.min
  const width = Math.max(3, Math.min(pitchMaxMidi - pitchMinMidi, span * factor))
  return clampPitchView(range.min + anchor * (span - width), width)
}

export function clampTimeSpan(seconds: number) {
  return Math.max(minTimeSpan, Math.min(maxTimeSpan, seconds))
}

export interface AxisLabel {
  midi: number
  offsetY: number
  guided: boolean
  inScale: boolean
  isC: boolean
}

export function targetHeight(step: number) {
  return step < 12 ? Math.max(10, Math.min(13, step + 2)) : 18
}

export function guideHeight(step: number) {
  return step < 12 ? Math.max(9, Math.min(12, step + 1)) : 16
}

export function axisLabels(firstNote: number, lastNote: number, step: number,
  scale: { rootMidi: number; kind: ScaleKind }, reference: number | undefined, octaveAware: boolean): AxisLabel[] {
  const compact = step < 12
  const minGap = step >= 7 && compact ? Math.max(7, step * 0.92) : compact ? 11 : 13.5
  const isGuide = (midi: number) => reference !== undefined
    && (midi === reference || (octaveAware && (midi - reference) % 12 === 0))
  const guideMidis: number[] = []
  const octaveMidis: number[] = []
  for (let midi = lastNote; midi >= firstNote; midi--) {
    if (scale.kind !== 'off' && !isNoteInScale(midi, scale.rootMidi, scale.kind)) continue
    if (isGuide(midi)) guideMidis.push(midi)
    else if (midi % 12 === 0) octaveMidis.push(midi)
  }

  const labels: AxisLabel[] = []
  // An off-screen target is drawn at the nearest edge of the axis.
  const targetOnAxis = reference !== undefined
    && (scale.kind === 'off' || isNoteInScale(reference, scale.rootMidi, scale.kind))
  const target = targetOnAxis ? Math.max(firstNote, Math.min(lastNote, reference)) : undefined
  let lastY = -Infinity
  for (let midi = lastNote; midi >= firstNote; midi--) {
    if (midi === target) continue
    const guided = isGuide(midi)
    const isC = midi % 12 === 0
    const inScale = scale.kind !== 'off' && isNoteInScale(midi, scale.rootMidi, scale.kind)
    if (scale.kind !== 'off' && !inScale) continue
    // Keep the grid exact. Nudge the neighbouring text just outside the pill
    // at phone densities, dropping it only when that would cross half a row.
    const halfLabel = guided ? guideHeight(step) / 2 : compact ? 4 : inScale ? 7 : 5
    let offsetY = 0
    if (target !== undefined) {
      const gap = Math.abs(midi - target) * step
      const extra = targetHeight(step) / 2 + halfLabel + 0.5 - gap
      if (extra > step / 2) continue
      if (extra > 0) offsetY = Math.sign(target - midi) * extra
    }
    if (compact && !guided && !offsetY) {
      const guide = guideMidis.find(anchor => anchor !== reference && Math.abs(anchor - midi) === 1)
      if (guide !== undefined) offsetY = Math.sign(guide - midi) * Math.max(0, guideHeight(step) / 2 + halfLabel + 0.5 - step)
    }
    if (!guided && !isC && !offsetY) {
      const oct = octaveMidis.find(anchor => Math.abs(anchor - midi) === 1)
      if (oct !== undefined) {
        const octHalf = Math.max(6.5, Math.min(8.5, guideHeight(step) / 2))
        const extra = octHalf + halfLabel + 1.0 - step
        if (extra > step * 0.45) continue
        if (extra > 0) offsetY = Math.sign(oct - midi) * extra
      }
    }
    const y = (lastNote - midi) * step + offsetY

    if (!guided) {
      if (guideMidis.some(anchor => Math.abs((lastNote - anchor) * step - y) < minGap)) continue
      const octGap = Math.max(minGap, 10.5)
      if (!isC && (y - lastY < minGap || octaveMidis.some(anchor => Math.abs((lastNote - anchor) * step - y) < octGap))) continue
      if (scale.kind === 'off' && !isC) {
        if (step < 7) continue
        if (!naturalNotes.has((midi + 120) % 12) && step < 20) continue
      }
    }
    labels.push({ midi, guided, inScale, isC, offsetY })
    lastY = y
  }
  return labels
}

export function studioScale(config: Pick<TrainerConfig, 'mode' | 'rootMidi' | 'scale'>,
  piano: { rootMidi: number; kind: ScaleKind }) {
  return config.mode === 'tonleiter' ? { rootMidi: config.rootMidi, kind: config.scale } : piano
}

export function beatPeriod(bpm: number) {
  return 60_000 / bpm
}

export function pitchRange(center: number, anchor: number, low: number, high: number, steady: boolean) {
  const radius = Math.max(steady ? 4.25 : 6.75,
    Math.min(20, center - low + 2),
    Math.min(20, high - center + 2),
    Math.min(12, Math.abs(anchor - center) + 2))
  return { min: center - radius, max: center + radius }
}

export function followPitch(center: number, pitch: number, elapsed: number, deadband: number, damping: number) {
  const delta = pitch - center
  const movement = Math.max(0, Math.abs(delta) - deadband)
  return center + Math.sign(delta) * movement * (1 - Math.exp(-elapsed / damping))
}
