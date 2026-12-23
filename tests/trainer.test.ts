import { describe, expect, it } from 'vitest'
import { isNoteInScale, midiToHz } from '../src/audio/pitchMath'
import { defaultTrainerConfig, holdTimes, trainerPlaybackMode, WaitForMeTrainer } from '../src/curriculum/trainer'

function frame(midi: number, ms: number) {
  return { frequency: midiToHz(midi), timestamp: ms / 1000 }
}

describe('Wait-for-Me trainer', () => {
  it('defaults to a sustained target', () => {
    expect(defaultTrainerConfig.sustain).toBe(true)
  })

  it('cycles the selected exact notes in selection order, including notes outside the configured range', () => {
    const config = { ...defaultTrainerConfig, mode: 'custom' as const, holdMs: 100, octaveAware: false }
    expect(new WaitForMeTrainer(config).target).toBeUndefined()
    const trainer = new WaitForMeTrainer({ ...config, customNotes: [84, 36, 84, -1, 128, NaN, 47.5] })
    expect(trainer.target).toBe(84)
    expect(trainer.observe(frame(72, 0))).toBe(false)
    expect(trainer.observe(frame(72, 100))).toBe(false)
    trainer.observe(frame(84, 200))
    expect(trainer.observe(frame(84, 300))).toBe(true)
    expect(trainer.target).toBe(36)
    trainer.skip()
    expect(trainer.target).toBe(84)
  })
  it.each(holdTimes)('advances only after a continuous %i ms hold', holdMs => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs })
    const target = trainer.target!
    for (let ms = 0; ms < 60_000; ms += 20) expect(trainer.observe(frame(target + 3, ms))).toBe(false)
    expect(trainer.target).toBe(target)
    for (let ms = 0; ms < holdMs; ms += 20) expect(trainer.observe(frame(target, 60_000 + ms))).toBe(false)
    expect(trainer.observe(frame(target, 60_000 + holdMs))).toBe(true)
    expect(trainer.target).toBe(target + 1)
    expect(trainer.heldMs).toBe(0)
  })

  it('handles octave equivalents, resets on octave switches and rejects them in exact mode', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    const midi = trainer.target!
    trainer.observe(frame(midi - 24, 0))
    trainer.observe(frame(midi - 24, 100))
    expect(trainer.heldMs).toBeCloseTo(100)
    trainer.observe(frame(midi - 12, 150))
    expect(trainer.heldMs).toBe(0)
    trainer.observe(frame(midi - 12, 270))
    expect(trainer.observe(frame(midi - 12, 350))).toBe(true)

    const exact = new WaitForMeTrainer({ ...defaultTrainerConfig, octaveAware: false, holdMs: 200 })
    for (let ms = 0; ms <= 500; ms += 20) expect(exact.observe(frame(midi - 12, ms))).toBe(false)
    expect(exact.heldMs).toBe(0)
    exact.observe(frame(midi, 600))
    exact.observe(frame(midi, 700))
    expect(exact.observe(frame(midi, 800))).toBe(true)
  })

  it('breaks a hold on silence or dropped frames', () => {
    const trainer = new WaitForMeTrainer(defaultTrainerConfig)
    const midi = trainer.target!
    trainer.observe(frame(midi, 0))
    trainer.observe(frame(midi, 160))
    expect(trainer.heldMs).toBeCloseTo(160)
    trainer.observe(frame(midi, 321))
    expect(trainer.heldMs).toBe(0)
    trainer.observe(frame(midi, 400))
    trainer.observe({ frequency: 0, timestamp: 0.416 })
    expect(trainer.heldMs).toBe(0)
  })

  it('breaks a started hold on a reference frame even if it reports the exact target', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    const midi = trainer.target!
    trainer.observe(frame(midi, 0))
    trainer.observe(frame(midi, 100))
    for (const ms of [200, 300, 400]) {
      expect(trainer.observe({ ...frame(midi, ms), isLikelyReference: true })).toBe(false)
      expect(trainer.heldMs).toBe(0)
    }
    trainer.observe({ ...frame(midi, 500), isLikelyReference: false })
    trainer.observe({ ...frame(midi, 600), isLikelyReference: false })
    expect(trainer.observe({ ...frame(midi, 700), isLikelyReference: false })).toBe(true)
  })

  it('walks by a semitone in either direction and reverses at the comfortable limits', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, minMidi: 40, maxMidi: 43 })
    const notes = Array.from({ length: 8 }, () => {
      const midi = trainer.target
      trainer.skip()
      return midi
    })
    expect(notes).toEqual([41, 42, 43, 42, 41, 40, 41, 42])
  })

  it.each([
    ['wandern', [41, 42, 43, 42, 41]],
    ['spruenge', [41, 40, 43, 40, 43]],
    ['tonleiter', [41, 43, 45, 46, 48]],
    ['custom', [43, 40, 42, 43, 40]],
  ] as const)('retraces targets and replays them with skip in %s mode', (mode, expected) => {
    let draws = 0
    const trainer = new WaitForMeTrainer({
      ...defaultTrainerConfig, mode, minMidi: 40, maxMidi: 43, rootMidi: 41, customNotes: [43, 40, 42],
    }, () => draws++ % 2 === 0 ? 0 : 0.99)
    for (const midi of expected) {
      expect(trainer.target).toBe(midi)
      trainer.skip()
    }
    for (const midi of [...expected].reverse()) {
      trainer.previous()
      expect(trainer.target).toBe(midi)
    }
    const drawsBeforeReplay = draws
    for (const midi of expected.slice(1)) {
      trainer.skip()
      expect(trainer.target).toBe(midi)
    }
    expect(draws).toBe(drawsBeforeReplay)
  })

  it('resets hold when going back, wraps custom selections and bounds leap history at the start', () => {
    const custom = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'custom', customNotes: [50, 67, 55] })
    custom.observe(frame(50, 0))
    custom.observe(frame(50, 100))
    expect(custom.heldMs).toBeCloseTo(100)
    custom.previous()
    expect(custom.target).toBe(55)
    expect(custom.heldMs).toBe(0)
    custom.skip()
    expect(custom.target).toBe(50)

    const leaps = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'spruenge', minMidi: 50, maxMidi: 54 })
    leaps.previous()
    expect(leaps.target).toBe(52)
  })

  it('keeps continuous speaker practice manual and enables simultaneous headphone scoring', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, minMidi: 49, maxMidi: 51, holdMs: 200 })
    expect(trainerPlaybackMode('speaker', false)).toBe('cue')
    expect(trainerPlaybackMode('speaker', true)).toBe('manual')
    expect(trainerPlaybackMode('nlms', false)).toBe('cue')
    expect(trainerPlaybackMode('off', false)).toBe('silent')
    trainer.setPlayback(trainerPlaybackMode('aec', true))
    expect(trainer.canAutoAdvance).toBe(false)
    for (let ms = 0; ms <= 1000; ms += 16) expect(trainer.observe(frame(50, ms))).toBe(false)
    expect(trainer.heldMs).toBe(0)
    trainer.skip()
    expect(trainer.target).toBe(51)
    trainer.previous()
    expect(trainer.target).toBe(50)

    trainer.setPlayback(trainerPlaybackMode('off', true), 1.2)
    expect(trainer.canAutoAdvance).toBe(true)
    expect(trainer.observe(frame(50, 1100))).toBe(false)
    expect(trainer.observe(frame(50, 1200))).toBe(false)
    expect(trainer.observe(frame(50, 1300))).toBe(false)
    expect(trainer.observe(frame(50, 1400))).toBe(true)
  })

  it('breaks a speaker-mode hold if a new reference plays during the scoring window', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    const target = trainer.target!
    trainer.setPlayback('cue', 1.65)
    trainer.observe(frame(target, 1700))
    trainer.observe(frame(target, 1800))
    expect(trainer.heldMs).toBeCloseTo(100)
    expect(trainer.observe({ ...frame(target, 1900), referenceActive: true })).toBe(false)
    expect(trainer.heldMs).toBe(0)
    expect(trainer.observe(frame(target, 2000))).toBe(false)
    expect(trainer.observe(frame(target, 2100))).toBe(false)
    expect(trainer.observe(frame(target, 2200))).toBe(true)
  })

  it('widens leap intervals with successful holds while staying in range', () => {
    let draws = 0
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'spruenge', holdMs: 100 },
      () => draws++ % 2 === 0 ? 0 : 0.999)
    let ms = 0
    const distances: number[] = []
    for (let i = 0; i < 80; i++) {
      const midi = trainer.target!
      trainer.observe(frame(midi, ms))
      expect(trainer.observe(frame(midi, ms + 100))).toBe(true)
      const next = trainer.target!
      expect(next).toBeGreaterThanOrEqual(40)
      expect(next).toBeLessThanOrEqual(76)
      distances.push(Math.abs(next - midi))
      ms += 200
    }
    expect(distances[0]).toBe(3)
    expect(Math.max(...distances)).toBe(12)
  })

  it.each(['major', 'minor', 'pentatonic'] as const)('starts on the root and stays in the %s scale', scale => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'tonleiter', scale, rootMidi: 73, minMidi: 48, maxMidi: 71 })
    expect(trainer.target).toBe(73)
    for (let i = 0; i < 30; i++) {
      const target = trainer.target!
      expect(target).toBeGreaterThanOrEqual(48)
      expect(target).toBeLessThanOrEqual(85)
      expect(isNoteInScale(target, 73, scale)).toBe(true)
      trainer.skip()
      expect(trainer.target).not.toBe(target)
    }
  })

  it('starts on C2 even when the configured range starts on E2', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'tonleiter', rootMidi: 36 })
    expect(trainer.target).toBe(36)
    trainer.skip()
    expect(trainer.target).toBe(38)
  })

  it('starts on B6 when the added scale octave is capped below it', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, mode: 'tonleiter', rootMidi: 95 })
    expect(trainer.target).toBe(95)
    trainer.skip()
    expect(trainer.target).toBe(94)
  })

  it('completes a hold with centered 6 Hz vibrato at ±60 cents', () => {
    const trainer = new WaitForMeTrainer(defaultTrainerConfig)
    const target = trainer.target!
    for (let ms = 0; ms <= 2200; ms += 10) {
      const vibrato = 0.6 * Math.sin(2 * Math.PI * 6 * ms / 1000)
      if (trainer.observe(frame(target + vibrato, ms))) break
    }
    expect(trainer.target).toBe(target + 1)
  })

  it('rejects a sustained note 60 cents sharp', () => {
    const trainer = new WaitForMeTrainer(defaultTrainerConfig)
    const target = trainer.target!
    for (let ms = 0; ms <= defaultTrainerConfig.holdMs + 220; ms += 10) {
      expect(trainer.observe(frame(target + 0.6, ms))).toBe(false)
    }
    expect(trainer.heldMs).toBe(0)
    expect(trainer.target).toBe(target)
  })

  it('uses a forgiving 42-cent tolerance while still rejecting clearly off-pitch notes', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    const target = trainer.target!
    expect(trainer.observe(frame(target + 0.35, 0))).toBe(false)
    expect(trainer.observe(frame(target + 0.35, 100))).toBe(false)
    expect(trainer.observe(frame(target + 0.35, 200))).toBe(true)
    const next = trainer.target!
    expect(trainer.observe(frame(next + 0.60, 300))).toBe(false)
    expect(trainer.heldMs).toBe(0)
  })
})

describe('speaker hold evidence', () => {
  it('pauses through probes and short uncertainty without giving credit for either gap', () => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    trainer.setPlayback('hold')
    const verified = (ms: number) => trainer.observe({ ...frame(trainer.target!, ms),
      voiceEvidence: 'verified', referenceActive: true })
    verified(0)
    verified(100)
    for (const ms of [120, 200, 300, 400]) {
      trainer.observe({ timestamp: ms / 1000, frequency: 0, voiceEvidence: 'verifying', isLikelyReference: true })
    }
    expect(verified(450)).toBe(false)
    expect(trainer.heldMs).toBeCloseTo(100)
    verified(530)
    trainer.observe({ timestamp: 0.55, frequency: 0, voiceEvidence: 'uncertain' })
    expect(verified(650)).toBe(false)
    expect(trainer.heldMs).toBeCloseTo(180)
    expect(verified(670)).toBe(true)
  })

  it.each(['candidate', 'echo', 'uncertain', undefined] as const)('rejects stale credit after %s', voiceEvidence => {
    const trainer = new WaitForMeTrainer({ ...defaultTrainerConfig, holdMs: 200 })
    trainer.setPlayback('hold')
    const target = trainer.target!
    for (const ms of [0, 100]) trainer.observe({ ...frame(target, ms), voiceEvidence: 'verified' })
    expect(trainer.observe({ ...frame(target, 200), voiceEvidence, referenceActive: true })).toBe(false)
    expect(trainer.observe({ ...frame(target, 311), voiceEvidence: 'verified' })).toBe(false)
    expect(trainer.heldMs).toBe(0)
  })
})
