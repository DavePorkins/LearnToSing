import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { diatonicChords, formatChordLabel } from '../audio/chords'
import type { DiatonicChord, KeyMode } from '../audio/chords'
import { timbres } from '../audio/synth'
import type { ReferenceSynth, Timbre } from '../audio/synth'
import { pianoKeyboardLabel, pianoKeyboardOffset } from './pianoKeyboard'
import { keyboardBase, maxPianoOctave, minPianoOctave, pianoNoteInOctave, pianoOctave, revealPianoTarget } from './pianoRange'
import { TimbreIcon } from './TimbreIcon'
import type { Studio } from './useStudio'

const white = [0, 2, 4, 5, 7, 9, 11]
const black = [{ offset: 1, position: 1 }, { offset: 3, position: 2 }, { offset: 6, position: 4 },
  { offset: 8, position: 5 }, { offset: 10, position: 6 }]
const octaves = Array.from({ length: maxPianoOctave - minPianoOctave + 1 }, (_, index) => minPianoOctave + index)

interface KeyPress {
  midi: number
  reference?: ReferenceSynth
  ended: boolean
  cancel: boolean
}

export function PianoBar({
  octaveRequest, studio, blocked, offline = false, target, scaleRoot, custom, hold, onToggleHold, trainerActive, onRootChange, onChordHighlights, onRangeChange, onSelectSoundBrush, detectedMidis,
}: {
  studio: Studio; blocked: boolean; offline?: boolean; target?: number; scaleRoot?: number
  hold: boolean; onToggleHold: () => void; trainerActive: boolean; onRootChange?: (midi: number) => void
  onChordHighlights?: (chords: readonly DiatonicChord[]) => void
  onRangeChange?: (range: { minMidi: number; maxMidi: number }) => void
  onSelectSoundBrush?: (timbre: Timbre) => void
  custom?: { notes: readonly number[]; toggle: (midi: number) => void }
  octaveRequest?: { octave: number }
  detectedMidis?: readonly number[]
}) {
  const { copy, settings } = studio
  const { t } = copy
  const [octave, setOctave] = useState(3)
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 720px)').matches)
  const octaveCount = wide || settings.twoOctaves ? 2 : 1
  const [octavesOpen, setOctavesOpen] = useState(false)
  const octavePicker = useRef<HTMLDivElement>(null)
  const octaveToggle = useRef<HTMLButtonElement>(null)
  const octaveId = useId()
  const [heldMidis, setHeldMidis] = useState<number[]>([])
  const [pressed, setPressed] = useState<number[]>([])
  const [chordsOpen, setChordsOpen] = useState(false)
  const [chordRootPc, setChordRootPc] = useState(0)
  const [chordMode, setChordMode] = useState<KeyMode>('major')
  const [activeChordIdx, setActiveChordIdx] = useState<number[]>([])
  const heldRef = useRef(new Map<number, { id: string; midi: number; reference?: ReferenceSynth }>())
  const chordRequest = useRef(0)
  const keys = useRef(new Map<string, KeyPress>())
  const holdSwipes = useRef(new Map<number, { lastMidi: number; lastAt: Map<number, number> }>())
  const deferredTouches = useRef(new Set<number>())
  const selected = studio.referenceMidi ?? settings.targetMidi
  const baseOctave = keyboardBase(octave, octaveCount)
  const firstMidi = pianoNoteInOctave(12, baseOctave)
  const lastMidi = firstMidi + octaveCount * 12 - 1
  useEffect(() => {
    onRangeChange?.({ minMidi: firstMidi, maxMidi: lastMidi })
  }, [onRangeChange, firstMidi, lastMidi])
  const octaveNote = octaveCount === 2
    ? copy.note(pianoNoteInOctave(12, baseOctave)) + '–' + (baseOctave + 1)
    : copy.note(pianoNoteInOctave(12, octave))
  const theoryChords = useMemo(() => diatonicChords(60 + chordRootPc, chordMode), [chordRootPc, chordMode])
  const visibleHighlights = useMemo(
    () => chordsOpen ? activeChordIdx.map(index => theoryChords[index]).filter((c): c is DiatonicChord => Boolean(c)) : [],
    [chordsOpen, activeChordIdx, theoryChords],
  )
  useEffect(() => {
    onChordHighlights?.(visibleHighlights)
  }, [onChordHighlights, visibleHighlights])
  useEffect(() => () => onChordHighlights?.([]), [onChordHighlights])

  useEffect(() => {
    const media = window.matchMedia('(min-width: 720px)')
    const resize = () => setWide(media.matches)
    media.addEventListener('change', resize)
    resize()
    return () => media.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    if (target !== undefined) setOctave(current => revealPianoTarget(current, octaveCount, target))
  }, [target, octaveCount])

  useEffect(() => {
    if (target === undefined) setOctave(current => revealPianoTarget(current, octaveCount, selected))
  }, [target, octaveCount, selected])

  useEffect(() => {
    if (!octavesOpen || blocked) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !octavePicker.current?.contains(event.target)) setOctavesOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOctavesOpen(false)
        octaveToggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [octavesOpen, blocked])

  useEffect(() => { if (blocked) setOctavesOpen(false) }, [blocked])

  function rebalancePressed() {
    const activePressed = Array.from(keys.current.entries()).filter(([, value]) => !value.ended)
    const activeHeld = Array.from(heldRef.current.values())
    const total = activePressed.length + activeHeld.length
    const level = 1 / Math.sqrt(Math.max(1, total))
    for (const [id, key] of activePressed) key.reference?.updateVoiceLevel(id, level)
    for (const entry of activeHeld) entry.reference?.updateVoiceLevel(entry.id, level)
  }

  function finish(id: string, cancel = false) {
    const key = keys.current.get(id)
    if (!key) return
    key.ended = true
    key.cancel ||= cancel
    key.reference?.noteOff(key.midi, id)
    if (key.reference || cancel) keys.current.delete(id)
    rebalancePressed()
    setPressed(Array.from(keys.current.values()).filter(value => !value.ended).map(value => value.midi))
  }

  function stopHeld(midi?: number) {
    if (midi !== undefined) {
      const entry = heldRef.current.get(midi)
      if (!entry) return
      entry.reference?.noteOff(entry.midi, entry.id)
      heldRef.current.delete(midi)
      rebalancePressed()
      setHeldMidis(Array.from(heldRef.current.values(), item => item.midi))
      return
    }
    chordRequest.current++
    for (const entry of heldRef.current.values()) entry.reference?.noteOff(entry.midi, entry.id)
    heldRef.current.clear()
    rebalancePressed()
    setHeldMidis([])
  }

  function releaseKeys() {
    deferredTouches.current.clear()
    holdSwipes.current.clear()
    for (const id of keys.current.keys()) finish(id, true)
    stopHeld()
    setActiveChordIdx([])
  }

  const selectFromRail = useEffectEvent(changeOctave)
  useEffect(() => {
    if (octaveRequest) selectFromRail(octaveRequest.octave)
  }, [octaveRequest])

  function changeOctave(value: number) {
    if (value < minPianoOctave || value > maxPianoOctave || value === octave) return
    const nextReference = pianoNoteInOctave(selected, value)
    const nextNote = scaleRoot === undefined ? nextReference : pianoNoteInOctave(scaleRoot, value)
    const delta = nextReference - selected
    const fits = (midi: number) => {
      const shifted = pianoOctave(midi + delta)
      return shifted >= minPianoOctave && shifted <= maxPianoOctave
    }
    for (const [id, key] of keys.current) {
      if (!key.ended && !fits(key.midi)) finish(id, true)
    }
    for (const [id, entry] of Array.from(heldRef.current.entries())) {
      if (!fits(entry.midi)) stopHeld(id)
    }
    const carried = Array.from(keys.current.values()).filter(key => !key.ended)
    const carriedHeld = Array.from(heldRef.current.values())
    const references = new Set([...carried.map(key => key.reference), ...carriedHeld.map(entry => entry.reference)])
    for (const reference of references) reference?.shiftHeldOctave(delta)
    for (const key of carried) key.midi += delta
    // Re-key heldRef by the new shifted MIDI so toggling chords or keys after an octave switch always finds & stops them!
    heldRef.current.clear()
    for (const entry of carriedHeld) {
      entry.midi += delta
      heldRef.current.set(entry.midi, entry)
    }
    studio.setReference(nextReference)
    onRootChange?.(nextNote)
    setHeldMidis(Array.from(heldRef.current.values(), entry => entry.midi))
    setPressed(Array.from(keys.current.values()).filter(key => !key.ended).map(key => key.midi))
    setOctave(value)
  }

  async function press(midi: number, id: string, discrete = false) {
    if (blocked || keys.current.has(id)) return
    studio.setReference(midi)
    onRootChange?.(midi)
    custom?.toggle(midi)
    if (hold && !trainerActive) {
      if (heldRef.current.has(midi)) {
        stopHeld(midi)
        return
      }
      const key = { id: 'hold-' + midi + '-' + performance.now(), midi } as { id: string; midi: number; reference?: ReferenceSynth }
      heldRef.current.set(midi, key)
      setHeldMidis(Array.from(heldRef.current.values(), item => item.midi))
      const reference = await studio.getSynth()
      if (heldRef.current.get(midi) !== key) return
      if (!reference) {
        stopHeld(midi)
        return
      }
      key.reference = reference
      const total = Array.from(keys.current.values()).filter(value => !value.ended).length + heldRef.current.size
      reference.noteOn(key.midi, key.id, true, 1 / Math.sqrt(Math.max(1, total)))
      rebalancePressed()
      return
    }

    const key: KeyPress = { midi, ended: discrete, cancel: false }
    keys.current.set(id, key)
    setPressed(Array.from(keys.current.values(), value => value.midi))
    const reference = await studio.getSynth()
    if (!reference || key.cancel) {
      if (keys.current.get(id) === key) finish(id, true)
      return
    }
    if (discrete || key.ended) {
      const tapSec = settings.timbre === 'warmPiano' ? 2.9 : settings.timbre === 'softPad' ? 1.8 : settings.timbre === 'organ' ? 1.2 : 0.8
      reference.playNote(key.midi, tapSec)
      if (keys.current.get(id) === key) finish(id, true)
    } else {
      key.reference = reference
      const activeCount = Array.from(keys.current.values()).filter(value => !value.ended).length + heldRef.current.size
      reference.noteOn(key.midi, id, true, 1 / Math.sqrt(Math.max(1, activeCount)))
      rebalancePressed()
    }
  }

  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (blocked || event.altKey || event.ctrlKey || event.metaKey || event.repeat
      || (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]'))) return
    if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
      event.preventDefault()
      changeOctave(octave + (event.code === 'BracketRight' ? 1 : -1))
      return
    }
    const offset = pianoKeyboardOffset(event.code, octaveCount)
    if (offset === undefined) return
    event.preventDefault()
    void press(firstMidi + offset, event.code)
  })
  const keyUp = useEffectEvent((event: KeyboardEvent) => finish(event.code))
  const release = useEffectEvent(() => releaseKeys())

  useEffect(() => {
    const down = (event: KeyboardEvent) => keyDown(event)
    const up = (event: KeyboardEvent) => keyUp(event)
    const blur = () => release()
    const hide = () => { if (document.hidden) release() }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
      document.removeEventListener('visibilitychange', hide)
      release()
    }
  }, [])

  useEffect(() => { if (blocked) release() }, [blocked])
  const releaseHeld = useEffectEvent(stopHeld)
  useEffect(() => { if (trainerActive || !hold) releaseHeld() }, [trainerActive, hold])

  async function toggleHeldKey(midi: number) {
    studio.setReference(midi)
    onRootChange?.(midi)
    if (heldRef.current.has(midi)) {
      stopHeld(midi)
      return
    }
    const entry = { id: 'hold-' + midi + '-' + performance.now(), midi } as { id: string; midi: number; reference?: ReferenceSynth }
    heldRef.current.set(midi, entry)
    setHeldMidis(Array.from(heldRef.current.values(), item => item.midi))
    const reference = await studio.getSynth()
    if (heldRef.current.get(midi) !== entry) return
    if (!reference) {
      stopHeld(midi)
      return
    }
    entry.reference = reference
    const total = Array.from(keys.current.values()).filter(value => !value.ended).length + heldRef.current.size
    reference.noteOn(entry.midi, entry.id, true, 1 / Math.sqrt(Math.max(1, total)))
    rebalancePressed()
  }

  function slideKey(pointerId: number, clientX: number, clientY: number) {
    if (blocked || custom) return
    const hit = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-midi]')
    const nextMidi = hit?.dataset.midi !== undefined ? Number(hit.dataset.midi) : NaN

    // Hold + Swipe: gliding across the keyboard flexibly toggles each crossed key ON or OFF!
    if (hold && !trainerActive) {
      const swipe = holdSwipes.current.get(pointerId)
      if (!swipe || !Number.isFinite(nextMidi) || nextMidi === swipe.lastMidi) return
      const now = performance.now()
      const prevAt = swipe.lastAt.get(nextMidi) ?? -Infinity
      swipe.lastMidi = nextMidi
      if (now - prevAt < 140) return
      if (deferredTouches.current.delete(pointerId)) {
        // First touch started while mic was off — toggle the starting key too when swiping!
        const firstMidi = swipe.lastAt.keys().next().value
        if (firstMidi !== undefined) void toggleHeldKey(firstMidi)
      }
      swipe.lastAt.set(nextMidi, now)
      void toggleHeldKey(nextMidi)
      return
    }

    const id = 'pointer-' + pointerId
    const key = keys.current.get(id)
    if (!key || key.ended || key.cancel || !hit || !Number.isFinite(nextMidi)) return

    if (nextMidi === key.midi) return
    key.midi = nextMidi
    key.reference?.updateVoicePitch(id, nextMidi)
    studio.setReference(nextMidi)
    onRootChange?.(nextMidi)
    setPressed(Array.from(keys.current.values()).filter(value => !value.ended).map(value => value.midi))
  }

  async function playChords(indices: readonly number[], chords: readonly DiatonicChord[], latch: boolean) {
    const midis = new Set(indices.flatMap(index => {
      const chord = chords[index]
      return chord.pitchClasses.map(pc => firstMidi + pc + (pc < chord.rootPc ? 12 : 0))
    }))
    const request = ++chordRequest.current
    if (latch) {
      for (const midi of heldRef.current.keys()) {
        if (!midis.has(midi)) stopHeld(midi)
      }
    }
    if (!midis.size) return
    const reference = await studio.getSynth()
    if (!reference || request !== chordRequest.current) return
    const level = 0.9 / Math.sqrt(midis.size)
    const duration = settings.timbre === 'warmPiano' ? 2.4 : settings.timbre === 'softPad' ? 2.1 : 1.5
    for (const midi of midis) {
      if (!latch) reference.playNote(midi, duration, undefined, undefined, level)
      else if (!heldRef.current.has(midi)) {
        const id = 'chord-' + midi + '-' + request
        heldRef.current.set(midi, { id, midi, reference })
        reference.noteOn(midi, id, true, level)
      }
    }
    if (latch) {
      setHeldMidis(Array.from(heldRef.current.keys()))
      rebalancePressed()
    }
  }

  function key(offset: number, className: string, position: number) {
    const midi = firstMidi + offset
    const targetKey = midi === target
    const label = targetKey ? t.targetNote + ' · ' + copy.note(midi) : copy.note(midi)
    const shortcut = pianoKeyboardLabel(offset, settings.language)
    const active = pressed.includes(midi) || heldMidis.includes(midi)
    const notePc = ((midi % 12) + 12) % 12
    const chordDots = chordsOpen
      ? activeChordIdx
        .map(index => theoryChords[index])
        .filter(chord => chord && chord.pitchClasses.includes(notePc))
      : []
    return <button type="button" className={'piano-key ' + className} key={offset}
      style={{ '--key-position': position } as CSSProperties}
      aria-label={label} aria-keyshortcuts={shortcut} aria-pressed={custom ? custom.notes.includes(midi) : active}
      data-midi={midi}
      data-selected={!custom && midi === selected} data-target={targetKey} data-playing={active}
      data-detected={detectedMidis?.includes(midi) || undefined}
      onPointerDown={event => {
        if (event.button !== 0) return
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* synthetic or ended pointer */ }
        if (hold && !trainerActive && !custom) {
          holdSwipes.current.set(event.pointerId, { lastMidi: midi, lastAt: new Map([[midi, performance.now()]]) })
        }
        // On touch, the first trusted activation arrives on release.
        if (!offline && event.pointerType === 'touch' && (studio.mic === 'off' || studio.mic === 'interrupted')) {
          deferredTouches.current.add(event.pointerId)
        } else {
          void press(midi, 'pointer-' + event.pointerId)
        }
      }}
      onPointerMove={event => slideKey(event.pointerId, event.clientX, event.clientY)}
      onPointerUp={event => {
        holdSwipes.current.delete(event.pointerId)
        const id = 'pointer-' + event.pointerId
        if (deferredTouches.current.delete(event.pointerId)) {
          void press(midi, id, true)
        } else {
          finish(id)
        }
      }}
      onPointerCancel={event => {
        holdSwipes.current.delete(event.pointerId)
        deferredTouches.current.delete(event.pointerId)
        finish('pointer-' + event.pointerId, true)
      }}
      onLostPointerCapture={event => {
        holdSwipes.current.delete(event.pointerId)
        deferredTouches.current.delete(event.pointerId)
        const id = 'pointer-' + event.pointerId
        if (!keys.current.get(id)?.ended) finish(id, true)
      }}
      onClick={event => {
        if (blocked) return
        if (event.detail === 0) void press(midi, 'activation-' + midi, true)
      }}
      onContextMenu={event => event.preventDefault()}>
      {chordDots.length > 0 && <span className="chord-dots" aria-hidden="true">
        {chordDots.map(chord => <span key={chord.roman} className="chord-dot"
          data-slot={chord.colorSlot} data-root={chord.rootPc === notePc || undefined} />)}
      </span>}
      <span>{copy.note(midi)}</span>{shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
    </button>
  }

  function octaveButtons() {
    return octaves.map(value => <button key={value} type="button" aria-pressed={octave === value}
      aria-label={t.pianoOctave(value)} onClick={() => {
        changeOctave(value)
        setOctavesOpen(false)
        octaveToggle.current?.focus()
      }}>{value}</button>)
  }

  return <section className="piano-bar" aria-label={t.piano}>
    <div className="piano-controls">
      <div className="octave-picker" ref={octavePicker}>
        <div className="octave-island segmented-control" role="group" aria-label={t.octave}>
          <button type="button" className="step-pill" aria-label={t.lowerOctave}
            disabled={octave === minPianoOctave} onClick={() => changeOctave(octave - 1)}><span aria-hidden="true">‹</span></button>
          <button type="button" className="current-octave" ref={octaveToggle}
            aria-label={octaveNote + ' · ' + t.pianoOctave(octave)}
            aria-expanded={octavesOpen} aria-controls={octavesOpen ? octaveId : undefined}
            onClick={() => setOctavesOpen(value => !value)}>{octaveNote}</button>
          <button type="button" className="step-pill" aria-label={t.higherOctave}
            disabled={octave === maxPianoOctave} onClick={() => changeOctave(octave + 1)}><span aria-hidden="true">›</span></button>
        </div>
        {octavesOpen && <div className="octave-popover" id={octaveId} role="group" aria-label={t.octave}>
          {octaveButtons()}
          {!wide && <button type="button" className="octave-span-toggle" aria-pressed={settings.twoOctaves}
            onClick={() => studio.updateSettings({ twoOctaves: !settings.twoOctaves })}>{t.twoOctavesShort}</button>}
        </div>}
      </div>
      <button type="button" className="studio-pill hold-button" aria-label={t.holdNote} aria-pressed={hold} onClick={() => {
        releaseKeys()
        onToggleHold()
      }}>{t.holdShort}</button>
      <button type="button" className="studio-pill chords-toggle" aria-pressed={chordsOpen}
        onClick={() => {
          releaseKeys()
          setChordsOpen(!chordsOpen)
        }}>{t.chords}</button>
      <div className="studio-select timbre-compact">
        <select aria-label={t.timbre} value={settings.timbre} onChange={event => {
          const value = event.currentTarget.value as Timbre
          studio.updateSettings({ timbre: value })
          onSelectSoundBrush?.(value)
        }}>
          {timbres.map(value => <option key={value} value={value}>{t.instruments[value]}</option>)}
        </select>
      </div>
      <div className="timbre-island segmented-control" role="group" aria-label={t.timbre}>
        {timbres.map(value => <button key={value} type="button"
          aria-pressed={settings.timbre === value}
          aria-label={t.instruments[value]}
          title={t.instruments[value]}
          onClick={() => {
            studio.updateSettings({ timbre: value })
            onSelectSoundBrush?.(value)
          }}>
          <TimbreIcon timbre={value} size={17} />
        </button>)}
      </div>
    </div>
    {chordsOpen && <div className="chord-strip" role="group" aria-label={t.chords}>
      <div className="studio-select chord-key-select">
        <select aria-label={t.chordKey} value={chordRootPc + (chordMode === 'minor' ? 12 : 0)}
          onChange={event => {
            const value = Number(event.currentTarget.value)
            const root = value % 12
            const mode = value >= 12 ? 'minor' : 'major'
            setChordRootPc(root)
            setChordMode(mode)
            releaseKeys()
          }}>
          {(['major', 'minor'] as const).map((mode, group) =>
            <optgroup key={mode} label={t.scales[mode]}>
              {Array.from({ length: 12 }, (_, pc) =>
                <option key={pc} value={pc + group * 12}>{copy.pitchClass(60 + pc)}{t.keySeparator}{t.scales[mode]}</option>)}
            </optgroup>)}
        </select>
      </div>
      {theoryChords.map((chord, index) => {
        const on = activeChordIdx.includes(index)
        return <button key={chord.roman} type="button" className="studio-pill chord-pill"
          data-slot={chord.colorSlot} aria-pressed={hold && !trainerActive ? on : undefined}
          data-highlighted={on || undefined} disabled={blocked}
          onClick={() => {
            const latch = hold && !trainerActive
            const next = !latch ? [index] : on ? activeChordIdx.filter(i => i !== index) : [...activeChordIdx, index]
            setActiveChordIdx(next)
            void playChords(next, theoryChords, latch)
          }}>
          <span className="chord-dot" data-slot={chord.colorSlot} aria-hidden="true" />
          <span>{formatChordLabel(chord, settings.notation, settings.language)}</span>
        </button>
      })}
    </div>}
    <div className="keyboard" data-octaves={octaveCount} onContextMenu={event => event.preventDefault()}
      style={{ '--white-keys': octaveCount * white.length } as CSSProperties}>
      {Array.from({ length: octaveCount }, (_, index) =>
        white.map((offset, position) => key(index * 12 + offset, 'white-key', index * 7 + position)))}
      {Array.from({ length: octaveCount }, (_, index) =>
        black.map(({ offset, position }) => key(index * 12 + offset, 'black-key', index * 7 + position)))}
    </div>
  </section>
}
