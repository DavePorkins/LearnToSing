import { afterEach, describe, expect, it, vi } from 'vitest'
import { scaleNotesInRange } from '../src/audio/pitchMath'
import { defaultTrainerConfig, WaitForMeTrainer } from '../src/curriculum/trainer'
import { ClipRepository, defaultSettings, normalizeBpm } from '../src/storage/db'
import { bpmPresets } from '../src/ui/CanvasControls'
import { keyboardBase, pianoNoteInOctave, revealPianoTarget } from '../src/ui/pianoRange'
import { pianoKeyboardLabel, pianoKeyboardOffset } from '../src/ui/pianoKeyboard'
import { axisLabels, beatPeriod, clampPitchView, clampTimeSpan, defaultTimeSpan, followPitch, fullPitchView, guideHeight,
  pitchRange, studioScale, targetHeight, zoomPitchView } from '../src/ui/pitchView'
import { clipRange } from '../src/ui/ClipCanvas'
import { clipDownloadName } from '../src/ui/Journal'

afterEach(() => vi.unstubAllGlobals())

describe('saved Studio tempo', () => {
  it('starts fresh settings at 200 BPM in raw headphone mode', () => {
    expect(defaultSettings.bpm).toBe(200)
    expect(defaultSettings.mic.referenceFilter).toBe('off')
  })

  it('offers 200 BPM as the highest preset', () => {
    expect(bpmPresets).toEqual([40, 60, 80, 100, 120, 160, 200])
  })

  it.each([
    [undefined, 200], [NaN, 200], [Infinity, 200], ['120', 200],
    [29, 30], [30, 30], [199, 199], [200, 200], [201, 200], [79.7, 80], [120, 120],
  ])('normalizes %s to %d BPM', (value, bpm) => expect(normalizeBpm(value)).toBe(bpm))

  it('loads legacy settings and round-trips the validated tempo through the settings store', async () => {
    let saved: unknown = { language: 'en' }
    const store = {
      get: vi.fn(() => {
        const request = { result: structuredClone(saved), onsuccess: () => {} }
        queueMicrotask(() => request.onsuccess())
        return request
      }),
      put: vi.fn((value: unknown) => { saved = structuredClone(value) }),
    }
    vi.stubGlobal('indexedDB', { open: () => {
      const request = { result: {
        transaction: () => {
          const transaction = { objectStore: () => store, oncomplete: () => {} }
          queueMicrotask(() => transaction.oncomplete())
          return transaction
        },
      }, onsuccess: () => {} }
      queueMicrotask(() => request.onsuccess())
      return request
    } })

    const repository = new ClipRepository()
    expect(await repository.loadSettings()).toMatchObject({ language: 'en', bpm: 200 })
    await repository.saveSettings({ ...defaultSettings, bpm: 120 })
    expect(store.put).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 120 }), 'user')
    expect((await new ClipRepository().loadSettings()).bpm).toBe(120)
    await repository.saveSettings({ ...defaultSettings, bpm: 240 })
    expect((await repository.loadSettings()).bpm).toBe(200)
    saved = { bpm: NaN }
    expect((await repository.loadSettings()).bpm).toBe(200)
  })
})

describe('Studio live scale selection', () => {
  const piano = { rootMidi: 57, kind: 'off' } as const

  it.each([
    ['major', [60, 62, 64, 65, 67, 69, 71, 72]],
    ['minor', [60, 62, 63, 65, 67, 68, 70, 72]],
    ['pentatonic', [60, 62, 64, 67, 69, 72]],
  ] as const)('uses the selected %s and root for the idle grid and exercise targets', (scale, notes) => {
    for (const transpose of [0, 2]) {
      const rootMidi = 60 + transpose
      const config = { ...defaultTrainerConfig, mode: 'tonleiter' as const, scale, rootMidi,
        minMidi: rootMidi, maxMidi: rootMidi + 12 }
      const grid = studioScale(config, piano)
      const highlighted = scaleNotesInRange(config.minMidi, config.maxMidi, grid.rootMidi, grid.kind)
      const trainer = new WaitForMeTrainer(config)
      const targets = notes.map(() => {
        const target = trainer.target
        trainer.skip()
        return target
      })
      expect(highlighted).toEqual(notes.map(note => note + transpose))
      expect(targets).toEqual(highlighted)
    }
  })

  it('keeps the existing piano grid preference available in other modes', () => {
    expect(studioScale(defaultTrainerConfig, piano)).toEqual(piano)
  })
})

describe('Studio piano range', () => {
  it('maps every key in the two displayed octaves without code collisions', () => {
    const codes = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
      'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU']
    expect(codes.map(code => pianoKeyboardOffset(code, 2))).toEqual(Array.from({ length: 24 }, (_, i) => i))
    expect(pianoKeyboardOffset('Digit2', 1)).toBeUndefined()
    expect(pianoKeyboardOffset('KeyA', 2)).toBeUndefined()
  })

  it('labels physical keys on German and English layouts', () => {
    expect([pianoKeyboardLabel(0, 'de'), pianoKeyboardLabel(21, 'de')]).toEqual(['Y', 'Z'])
    expect([pianoKeyboardLabel(0, 'en'), pianoKeyboardLabel(21, 'en')]).toEqual(['Z', 'Y'])
    expect(pianoKeyboardLabel(13, 'en')).toBe('2')
  })
  it('transposes the selected pitch class through every octave without a held voice', () => {
    expect(Array.from({ length: 7 }, (_, octave) => pianoNoteInOctave(53, octave)))
      .toEqual([17, 29, 41, 53, 65, 77, 89])
    expect(pianoNoteInOctave(60, -1)).toBe(12)
    expect(pianoNoteInOctave(59, 7)).toBe(95)
  })

  it('keeps both octaves inside C0–B6 and reveals targets outside the visible keyboard', () => {
    expect(keyboardBase(6, 2)).toBe(5)
    expect(keyboardBase(6, 1)).toBe(6)
    expect(revealPianoTarget(3, 2, 60)).toBe(3)
    expect(revealPianoTarget(3, 1, 60)).toBe(4)
    expect(revealPianoTarget(3, 2, 95)).toBe(6)
    expect(revealPianoTarget(6, 2, 12)).toBe(0)
  })
})

describe('pitch canvas axes', () => {
  it('sets timeline density independently and bounds gestures to the available pitch and time history', () => {
    expect(defaultTimeSpan).toBe(3)
    expect([clampTimeSpan(0.1), clampTimeSpan(7.7), clampTimeSpan(200)]).toEqual([1, 7.7, 120])
    expect(clampPitchView(-100, 44)).toEqual({ min: 24, max: 68 })
    expect(clampPitchView(132, 44)).toEqual({ min: 88, max: 132 })
    expect(zoomPitchView(fullPitchView, 0.05, 0)).toEqual({ min: 35.5, max: 38.5 })
    expect(zoomPitchView(fullPitchView, 0.05, 1)).toEqual({ min: 76.5, max: 79.5 })
    expect(zoomPitchView(fullPitchView, 3)).toEqual({ min: 24, max: 132 })
  })
  it('uses the exact beat period at supported tempos', () => {
    expect(beatPeriod(30)).toBe(2000)
    expect(beatPeriod(60)).toBe(1000)
    expect(beatPeriod(123) * 123).toBeCloseTo(60_000)
    expect(beatPeriod(200)).toBe(300)
  })

  it('leaves nearby pitch changes inside the deadband and expands for a wider voice range', () => {
    expect(followPitch(55, 57, 100, 2.5, 650)).toBe(55)
    expect(followPitch(55, 61, 100, 2.5, 650)).toBeGreaterThan(55)
    expect(followPitch(55, 61, 100, 2.5, 650)).toBeLessThan(56)
    expect(pitchRange(55, 55, 54.8, 55.2, true)).toEqual({ min: 50.75, max: 59.25 })
    expect(pitchRange(55, 55, 43, 62, false)).toEqual({ min: 41, max: 69 })
  })

  it('fits the actual clip range with three semitones of padding and an 18-semitone minimum', () => {
    const range = (...notes: number[]) => clipRange(notes.map(midi => ({
      id: midi, midi, track: 'lead', startSec: 0, endSec: 1, confidence: 1,
    })))
    expect(range()).toEqual({ low: 36, high: 84 })
    expect(range(52, 76)).toEqual({ low: 49, high: 79 })
    expect(range(72)).toEqual({ low: 63, high: 81 })
    expect(range(24)).toEqual({ low: 24, high: 42 })
    expect(range(96)).toEqual({ low: 78, high: 96 })
  })

  it.each([7, 8.1, 10, 11.9])('clears B4 and B3 below the target and guide at %s px', step => {
    const labels = axisLabels(48, 84, step, { rootMidi: 60, kind: 'major' }, 72, true)
    expect(labels.some(label => label.midi === 72)).toBe(false)
    expect(labels.find(label => label.midi === 60)?.guided).toBe(true)
    for (const [midi, height] of [[71, targetHeight(step)], [59, guideHeight(step)]]) {
      const neighbour = labels.find(label => label.midi === midi)!
      expect(step + neighbour.offsetY - 4).toBeGreaterThan(height / 2)
      expect(neighbour.offsetY).toBeLessThan(step / 2)
    }
    expect(targetHeight(step)).toBe(Math.max(10, Math.min(13, step + 2)))
  })

  it('reserves the edge for a clamped target and drops labels too close to fit', () => {
    const labels = axisLabels(48, 72, 5, { rootMidi: 60, kind: 'major' }, 76, true)
    expect(labels.some(label => label.midi >= 71)).toBe(false)
  })

  it('shows all 7 C-Major notes including E and B at phone full-zoom density, and omits F in C-Pentatonic', () => {
    const step = 8.1 // Typical 390x844 phone Full-zoom semitone height
    const majorC3ToC4 = axisLabels(48, 60, step, { rootMidi: 48, kind: 'major' }, 48, true).map(l => l.midi)
    // Primary C3 (48) is drawn by drawTarget; all remaining scale notes D3..C4 must be present!
    expect(majorC3ToC4).toEqual([60, 59, 57, 55, 53, 52, 50])

    const pentatonicC3ToC4 = axisLabels(48, 60, step, { rootMidi: 48, kind: 'pentatonic' }, 48, true).map(l => l.midi)
    // C-Pentatonic: C, D, E, G, A (NO F=53 and NO B=59!)
    expect(pentatonicC3ToC4).toEqual([60, 57, 55, 52, 50])

    const gentleStepsC3ToC4 = axisLabels(48, 60, step, { rootMidi: 48, kind: 'off' }, 48, true).map(l => l.midi)
    // Gentle Steps (no scale): all natural white keys D, E, F, G, A, B, C4 cleanly visible
    expect(gentleStepsC3ToC4).toEqual([60, 59, 57, 55, 53, 52, 50])
  })

  it('omits octave markers and guide labels outside the selected scale', () => {
    const dMajor = { rootMidi: 62, kind: 'major' } as const
    const labels = axisLabels(48, 84, 15, dMajor, 72, true)
    expect(labels.every(label => label.inScale)).toBe(true)
    expect(labels.some(label => label.isC)).toBe(false)
    expect(labels.some(label => label.midi === 73)).toBe(true)
  })

  it('builds a clean download filename from the clip title and local timestamp', () => {
    const at = new Date(2026, 11, 23, 1, 52).getTime()
    expect(clipDownloadName('Bach: Präludium / C-Dur', at, 'audio/webm;codecs=opus'))
      .toBe('Bach_Präludium_C-Dur_2026-12-23_01-52.webm')
    expect(clipDownloadName('   ', at, 'audio/wav')).toBe('learn-to-sing_2026-12-23_01-52.wav')
  })
})
