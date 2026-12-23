import { isNoteInScale } from '../audio/pitchMath'
import type { ScaleKind } from '../audio/pitchMath'
import type { TrainerConfig } from '../curriculum/trainer'

const naturalNotes = new Set([0, 2, 4, 5, 7, 9, 11])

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
    if (isGuide(midi)) guideMidis.push(midi)
    else if (midi % 12 === 0) octaveMidis.push(midi)
  }

  const labels: AxisLabel[] = []
  // An off-screen target is drawn at the nearest edge of the axis.
  const target = reference === undefined ? undefined : Math.max(firstNote, Math.min(lastNote, reference))
  let lastY = -Infinity
  for (let midi = lastNote; midi >= firstNote; midi--) {
    if (midi === target) continue
    const guided = isGuide(midi)
    const isC = midi % 12 === 0
    const inScale = scale.kind !== 'off' && isNoteInScale(midi, scale.rootMidi, scale.kind)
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
    const y = (lastNote - midi) * step + offsetY

    if (!guided) {
      if (guideMidis.some(anchor => Math.abs((lastNote - anchor) * step - y) < minGap)) continue
      if (!isC && (y - lastY < minGap || octaveMidis.some(anchor => Math.abs((lastNote - anchor) * step - y) < minGap))) continue
      if (scale.kind !== 'off') {
        // When a scale is active, never draw non-scale notes (e.g. no F in C-Pentatonic).
        if (!inScale && !isC) continue
      } else if (!isC) {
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

export function pitchWindowMs(period: number) {
  return Math.max(3400, Math.min(5400, period * 5))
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
