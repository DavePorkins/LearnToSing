import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { timbres } from '../audio/synth'
import type { ReferenceSynth } from '../audio/synth'
import { pianoKeyboardLabel, pianoKeyboardOffset } from './pianoKeyboard'
import { keyboardBase, maxPianoOctave, minPianoOctave, pianoNoteInOctave, pianoOctave, revealPianoTarget } from './pianoRange'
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

export function PianoBar({ studio, blocked, target, custom, hold, onToggleHold, trainerActive, onRootChange }: {
  studio: Studio; blocked: boolean; target?: number
  hold: boolean; onToggleHold: () => void; trainerActive: boolean; onRootChange?: (midi: number) => void
  custom?: { notes: readonly number[]; toggle: (midi: number) => void }
}) {
  const { copy, settings } = studio
  const { t } = copy
  const [octave, setOctave] = useState(3)
  const [octaveCount, setOctaveCount] = useState(() => window.matchMedia('(min-width: 720px)').matches ? 2 : 1)
  const [octavesOpen, setOctavesOpen] = useState(false)
  const octavePicker = useRef<HTMLDivElement>(null)
  const octaveToggle = useRef<HTMLButtonElement>(null)
  const octaveId = useId()
  const [held, setHeld] = useState<number>()
  const [pressed, setPressed] = useState<number[]>([])
  const heldRef = useRef<{ midi: number; reference?: ReferenceSynth } | undefined>(undefined)
  const keys = useRef(new Map<string, KeyPress>())
  const deferredTouches = useRef(new Set<number>())
  const selected = studio.referenceMidi ?? settings.targetMidi
  const firstMidi = pianoNoteInOctave(12, keyboardBase(octave, octaveCount))
  const selectingNotes = custom !== undefined

  useEffect(() => {
    const media = window.matchMedia('(min-width: 720px)')
    const resize = () => setOctaveCount(media.matches ? 2 : 1)
    media.addEventListener('change', resize)
    resize()
    return () => media.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    if (target !== undefined) setOctave(current => revealPianoTarget(current, octaveCount, target))
  }, [target, octaveCount])

  useEffect(() => {
    if (!selectingNotes && target === undefined) setOctave(current => revealPianoTarget(current, octaveCount, selected))
  }, [target, octaveCount, selected, selectingNotes])

  useEffect(() => {
    if (!octavesOpen || blocked || octaveCount !== 1) return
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
  }, [octavesOpen, blocked, octaveCount])

  useEffect(() => { if (blocked || octaveCount !== 1) setOctavesOpen(false) }, [blocked, octaveCount])

  function finish(id: string, cancel = false) {
    const key = keys.current.get(id)
    if (!key) return
    key.ended = true
    key.cancel ||= cancel
    key.reference?.noteOff(key.midi, id)
    if (key.reference || cancel) keys.current.delete(id)
    setPressed(Array.from(keys.current.values()).filter(value => !value.ended).map(value => value.midi))
  }

  function stopHeld() {
    heldRef.current?.reference?.stopDrone()
    heldRef.current = undefined
    setHeld(undefined)
  }

  function releaseKeys() {
    deferredTouches.current.clear()
    for (const id of keys.current.keys()) finish(id, true)
    stopHeld()
  }

  function changeOctave(value: number) {
    if (value < minPianoOctave || value > maxPianoOctave || value === octave) return
    if (selectingNotes) {
      setOctave(value)
      return
    }
    const nextNote = pianoNoteInOctave(selected, value)
    const delta = nextNote - selected
    const fits = (midi: number) => {
      const shifted = pianoOctave(midi + delta)
      return shifted >= minPianoOctave && shifted <= maxPianoOctave
    }
    for (const [id, key] of keys.current) {
      if (!key.ended && !fits(key.midi)) finish(id, true)
    }
    const carried = Array.from(keys.current.values()).filter(key => !key.ended)
    const drone = heldRef.current
    if (drone && !fits(drone.midi)) stopHeld()
    const references = new Set(carried.map(key => key.reference))
    references.add(heldRef.current?.reference)
    for (const reference of references) reference?.shiftHeldOctave(delta)
    for (const key of carried) key.midi += delta
    if (heldRef.current) heldRef.current.midi += delta
    studio.setReference(nextNote)
    setHeld(heldRef.current?.midi)
    setPressed(Array.from(keys.current.values()).filter(key => !key.ended).map(key => key.midi))
    setOctave(value)
  }

  async function press(midi: number, id: string, discrete = false) {
    if (blocked || keys.current.has(id)) return
    if (studio.mic === 'off' || studio.mic === 'interrupted') void studio.beginMic()
    studio.setReference(midi)
    onRootChange?.(midi)
    if (hold && (!trainerActive || onRootChange)) {
      const wasHeld = heldRef.current?.midi === midi
      stopHeld()
      if (wasHeld) return
      const key: NonNullable<typeof heldRef.current> = { midi }
      heldRef.current = key
      setHeld(midi)
      const reference = await studio.getSynth()
      if (key !== heldRef.current) return
      if (!reference) {
        stopHeld()
        return
      }
      key.reference = reference
      reference.startDrone(key.midi)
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
      reference.playNote(key.midi, 0.26)
      if (keys.current.get(id) === key) finish(id, true)
    } else {
      key.reference = reference
      reference.noteOn(key.midi, id)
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
    const midi = firstMidi + offset
    if (custom) custom.toggle(midi)
    else void press(midi, event.code)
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

  useEffect(() => { if (blocked || selectingNotes) release() }, [blocked, selectingNotes])
  const releaseHeld = useEffectEvent(stopHeld)
  useEffect(() => { if (trainerActive) releaseHeld() }, [trainerActive])

  function key(offset: number, className: string, position: number) {
    const midi = firstMidi + offset
    const targetKey = midi === target
    const label = targetKey ? t.targetNote + ' · ' + copy.note(midi) : copy.note(midi)
    const shortcut = pianoKeyboardLabel(offset, settings.language)
    const active = pressed.includes(midi) || held === midi
    return <button type="button" className={'piano-key ' + className} key={offset}
      style={{ '--key-position': position } as CSSProperties}
      aria-label={label} aria-keyshortcuts={shortcut} aria-pressed={custom ? custom.notes.includes(midi) : active}
      data-selected={!custom && midi === selected} data-target={targetKey} data-playing={active}
      onPointerDown={event => {
        if (custom || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        // On touch, the first trusted activation arrives on release.
        if (event.pointerType === 'touch' && (studio.mic === 'off' || studio.mic === 'interrupted')) {
          deferredTouches.current.add(event.pointerId)
        } else {
          void press(midi, 'pointer-' + event.pointerId)
        }
      }}
      onPointerUp={event => {
        const id = 'pointer-' + event.pointerId
        if (deferredTouches.current.delete(event.pointerId)) {
          void press(midi, id, true)
        } else {
          finish(id)
        }
      }}
      onPointerCancel={event => {
        deferredTouches.current.delete(event.pointerId)
        finish('pointer-' + event.pointerId, true)
      }}
      onLostPointerCapture={event => {
        deferredTouches.current.delete(event.pointerId)
        const id = 'pointer-' + event.pointerId
        if (!keys.current.get(id)?.ended) finish(id, true)
      }}
      onClick={event => {
        if (blocked) return
        if (custom) custom.toggle(midi)
        else if (event.detail === 0) void press(midi, 'activation-' + midi, true)
      }}>
      <span>{copy.note(midi)}</span>{shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
    </button>
  }

  function octaveButtons(jump: boolean) {
    return octaves.map(value => <button key={value} type="button" aria-pressed={octave === value}
      aria-label={t.pianoOctave(value)} onClick={() => {
        changeOctave(value)
        if (jump) {
          setOctavesOpen(false)
          octaveToggle.current?.focus()
        }
      }}>{value}</button>)
  }

  return <section className="piano-bar" aria-label={t.piano}>
    <div className="piano-controls">
      {octaveCount === 1
        ? <div className="octave-picker" ref={octavePicker}>
          <div className="octave-island" role="group" aria-label={t.octave}>
            <button type="button" className="step-pill" aria-label={t.lowerOctave}
              disabled={octave === minPianoOctave} onClick={() => changeOctave(octave - 1)}><span aria-hidden="true">‹</span></button>
            <button type="button" className="current-octave" ref={octaveToggle} aria-label={t.pianoOctave(octave)}
              aria-expanded={octavesOpen} aria-controls={octavesOpen ? octaveId : undefined}
              onClick={() => setOctavesOpen(value => !value)}>{octave}</button>
            <button type="button" className="step-pill" aria-label={t.higherOctave}
              disabled={octave === maxPianoOctave} onClick={() => changeOctave(octave + 1)}><span aria-hidden="true">›</span></button>
          </div>
          {octavesOpen && <div className="octave-popover" id={octaveId} role="group" aria-label={t.octave}>
            {octaveButtons(true)}
          </div>}
        </div>
        : <div className="octave-island" role="group" aria-label={t.octave}>{octaveButtons(false)}</div>}
      <button type="button" className="studio-pill hold-button" aria-label={t.holdNote} aria-pressed={hold} onClick={() => {
        releaseKeys()
        onToggleHold()
      }}><span className="hold-full">{t.holdNote}</span><span className="hold-short">{t.holdShort}</span></button>
      <div className="studio-select timbre-select">
        <select aria-label={t.timbre} title={t.timbre} value={settings.timbre}
          onChange={event => studio.updateSettings({ timbre: event.currentTarget.value as typeof settings.timbre })}>
          {timbres.map(value => <option value={value} key={value}>{t.instruments[value]}</option>)}
        </select>
      </div>
      <div className={'piano-volume' + (settings.referenceMuted ? ' is-muted' : '')}>
        <button type="button" className="studio-pill speaker-pill" aria-pressed={settings.referenceMuted}
          aria-label={settings.referenceMuted ? t.unmuteReference : t.muteReference}
          title={settings.referenceMuted ? t.unmuteReference : t.muteReference}
          onClick={() => studio.updateSettings({ referenceMuted: !settings.referenceMuted })}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3z" />
            {settings.referenceMuted ? <path d="m3 3 18 18" />
              : <path d="M16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10" />}
          </svg>
        </button>
        <input type="range" min={0} max={100} aria-label={t.referenceVolume}
          value={Math.round(settings.referenceVolume * 100)}
          aria-valuetext={t.percent(Math.round(settings.referenceVolume * 100))}
          onChange={event => studio.updateSettings({ referenceVolume: Number(event.currentTarget.value) / 100 })} />
      </div>
    </div>
    <div className="keyboard" style={{ '--white-keys': octaveCount * white.length } as CSSProperties}>
      {Array.from({ length: octaveCount }, (_, index) =>
        white.map((offset, position) => key(index * 12 + offset, 'white-key', index * 7 + position)))}
      {Array.from({ length: octaveCount }, (_, index) =>
        black.map(({ offset, position }) => key(index * 12 + offset, 'black-key', index * 7 + position)))}
    </div>
  </section>
}
