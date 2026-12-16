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
