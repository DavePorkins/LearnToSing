import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { formatMicrotonalNote, microtonalOctaveKeys, nearestTuningStep, tuningStepsInRange } from '../audio/microtonal'
import { midiToHz } from '../audio/pitchMath'
import { timbres } from '../audio/synth'
import type { ReferenceSynth } from '../audio/synth'
import { maxPianoOctave, minPianoOctave, pianoNoteInOctave, revealPianoTarget } from './pianoRange'
import type { Studio } from './useStudio'

export interface MicrotonalKeyboardProps {
  studio: Studio
  blocked: boolean
  offline?: boolean
  target?: number
  scaleRoot?: number
  hold: boolean
  onToggleHold: () => void
  trainerActive: boolean
  onRootChange?: (midi: number) => void
  onRangeChange?: (range: { minMidi: number; maxMidi: number }) => void
  custom?: { notes: readonly number[]; toggle: (midi: number) => void }
  octaveRequest?: { octave: number }
  detectedMidis?: readonly number[]
  ribbonReference?: '12-edo' | '24-edo'
}

interface PlayedNote {
  id: string
  midi: number
  pointerId?: number
  latched: boolean
  released: boolean
  reference?: ReferenceSynth
}

const octaves = Array.from({ length: maxPianoOctave - minPianoOctave + 1 }, (_, index) => minPianoOctave + index)

export function MicrotonalKeyboard({
  octaveRequest, studio, blocked, offline = false, target, scaleRoot, hold, onToggleHold, trainerActive,
  onRootChange, onRangeChange, custom, detectedMidis, ribbonReference = '24-edo',
}: MicrotonalKeyboardProps) {
  const { copy, settings } = studio
  const { t } = copy
  const { tuning, tuningRootMidi, notation } = settings
  const ribbon = tuning === 'ribbon'
  const selected = studio.referenceMidi ?? settings.targetMidi
  const [octave, setOctave] = useState(() => revealPianoTarget(3, 1, target ?? selected))
  const [sounding, setSounding] = useState<number[]>([])
  const [ribbonPitch, setRibbonPitch] = useState<number>()
  const prefix = useId()
  const serial = useRef(0)
  const notes = useRef(new Map<string, PlayedNote>())
  const lo = pianoNoteInOctave(12, octave)
  const hi = lo + 12
  useEffect(() => {
    onRangeChange?.({ minMidi: lo, maxMidi: hi })
  }, [onRangeChange, lo, hi])
  const clampPitch = (midi: number) => Math.max(lo, Math.min(hi, midi))
  const cursorPitch = clampPitch(ribbonPitch ?? lo)
  const shownPitch = sounding.at(-1) ?? cursorPitch
  const keys = useMemo(() => ribbon ? [] : microtonalOctaveKeys(tuning, octave, tuningRootMidi),
    [ribbon, tuning, octave, tuningRootMidi])
  const ticks = useMemo(() => ribbon ? tuningStepsInRange(ribbonReference, lo, hi) : [], [ribbon, ribbonReference, lo, hi])
  const nearest = (midi: number) => nearestTuningStep(midi, tuning, tuningRootMidi)?.step.midi
  const detected = new Set(ribbon ? [] : detectedMidis?.map(nearest))
  const targetStep = target === undefined || ribbon ? undefined : nearest(target)
  const selectedStep = ribbon ? undefined : nearest(selected)
  const customSteps = new Set(ribbon ? [] : custom?.notes.map(nearest))
  const playing = new Set(ribbon ? [] : sounding.map(nearest))

  function showSounding() {
    setSounding(Array.from(notes.current.values()).filter(note => !note.released).map(note => note.midi))
  }

  function remove(note: PlayedNote) {
    note.reference?.noteOff(note.midi, note.id)
    notes.current.delete(note.id)
  }

  const releaseAll = useEffectEvent(() => {
    for (const note of notes.current.values()) remove(note)
    showSounding()
  })

  useEffect(() => {
    const blur = () => releaseAll()
    const hide = () => { if (document.hidden) releaseAll() }
    window.addEventListener('blur', blur)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('blur', blur)
      document.removeEventListener('visibilitychange', hide)
      releaseAll()
    }
  }, [])

  useEffect(() => { releaseAll() }, [blocked, tuning, tuningRootMidi])
  useEffect(() => {
    if (target !== undefined) setOctave(current => revealPianoTarget(current, 1, target))
  }, [target])

  const releaseLatch = useEffectEvent(() => {
    for (const note of notes.current.values()) if (note.latched) remove(note)
    showSounding()
  })
  useEffect(() => { if (!hold || trainerActive) releaseLatch() }, [hold, trainerActive])

  const selectFromRail = useEffectEvent(changeOctave)
  useEffect(() => {
    if (octaveRequest) selectFromRail(octaveRequest.octave)
  }, [octaveRequest])

  function changeOctave(value: number) {
    if (value === octave) return
    const delta = (value - octave) * 12
    for (const note of notes.current.values()) {
      note.midi += delta
      note.reference?.updateVoicePitch(note.id, note.midi)
    }
    showSounding()
    setRibbonPitch(pitch => pitch === undefined ? undefined : pitch + delta)
    setOctave(value)
    studio.setReference(pianoNoteInOctave(selected, value))
    onRootChange?.(pianoNoteInOctave(Math.round(scaleRoot ?? selected), value))
  }

  function commitPitch(midi: number) {
    studio.setReference(midi)
    // The existing trainer defines scales and custom exercises in integer MIDI.
    const trainerPitch = Math.round(midi)
    onRootChange?.(trainerPitch)
    custom?.toggle(trainerPitch)
  }

  function startMic() {
  }

  async function sound(note: PlayedNote) {
    const reference = await studio.getSynth()
    if (notes.current.get(note.id) !== note || note.reference) return
    if (!reference) {
      if (note.pointerId === undefined) {
        remove(note)
        showSounding()
      }
      return
    }
    if (note.released) {
      reference.playNote(note.midi, 0.26)
      remove(note)
      return
    }
    note.reference = reference
    reference.noteOn(note.midi, note.id, true)
  }

  function play(midi: number, pointerId?: number) {
    const latched = hold && !trainerActive
    const held = Array.from(notes.current.values()).find(note => note.latched)
    if (held) {
      held.latched = false
      if (held.pointerId === undefined) {
        remove(held)
        if (held.midi === midi && (!ribbon || pointerId === undefined)) {
          showSounding()
          return false
        }
      }
    }
    if (!ribbon || pointerId === undefined) commitPitch(midi)
    else studio.setReference(midi)
    const id = prefix + '-micro-' + ++serial.current
    const note: PlayedNote = { id, midi, pointerId, latched, released: !latched && pointerId === undefined }
    notes.current.set(id, note)
    showSounding()
    void sound(note)
    return true
  }

  function pointerNote(pointerId: number) {
    return Array.from(notes.current.values()).find(note => note.pointerId === pointerId)
  }

  function pitchAtPointer(event: ReactPointerEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    return clampPitch(lo + 12 * (event.clientX - bounds.left) / Math.max(1, bounds.width))
  }

  function beginPointer(event: ReactPointerEvent<HTMLButtonElement>, midi: number) {
    if (blocked || event.button !== 0) return
    if (event.pointerType !== 'touch') startMic()
    if (play(midi, event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveRibbon(event: ReactPointerEvent<HTMLButtonElement>) {
    const note = pointerNote(event.pointerId)
    if (!note || blocked) return
    note.midi = pitchAtPointer(event)
    note.reference?.updateVoicePitch(note.id, note.midi)
    showSounding()
  }

  function endPointer(event: ReactPointerEvent<HTMLButtonElement>, canceled = false) {
    const note = pointerNote(event.pointerId)
    if (!note) return
    note.pointerId = undefined
    if (canceled) {
      remove(note)
    } else {
      if (event.pointerType === 'touch') startMic()
      if (ribbon) {
        note.midi = pitchAtPointer(event)
        note.reference?.updateVoicePitch(note.id, note.midi)
        setRibbonPitch(note.midi)
        commitPitch(note.midi)
      }
      if (!note.latched) {
        note.released = true
        if (note.reference) remove(note)
      }
      // Touch release can unlock a suspended AudioContext on the first gesture.
      if (!note.reference) void sound(note)
    }
    showSounding()
  }

  const position = (midi: number) => ({ left: (midi - lo) / (hi - lo) * 100 + '%' })
  const pitchCents = Math.round((shownPitch - Math.round(shownPitch)) * 100)
  const ribbonReadout = ribbon
    ? copy.note(shownPitch) + ' · ' + t.cents(pitchCents) + ' · ' + t.frequency(copy.number(midiToHz(shownPitch), 1)) : ''

  return <section className="piano-bar microtonal-bar" aria-label={ribbon ? t.tunings.ribbon : t.microtonalKeyboard}>
    <div className="piano-controls">
      <div className="octave-island segmented-control microtonal-octave" role="group" aria-label={t.octave}>
        <button type="button" aria-label={t.lowerOctave}
          disabled={blocked || octave === minPianoOctave} onClick={() => changeOctave(octave - 1)}><span aria-hidden="true">‹</span></button>
        <select className="current-octave" aria-label={t.octave} value={octave} disabled={blocked}
          onChange={event => changeOctave(Number(event.currentTarget.value))}>
          {octaves.map(value => <option key={value} value={value}>{copy.note(pianoNoteInOctave(12, value))}</option>)}
        </select>
        <button type="button" aria-label={t.higherOctave}
          disabled={blocked || octave === maxPianoOctave} onClick={() => changeOctave(octave + 1)}><span aria-hidden="true">›</span></button>
      </div>
      <button type="button" className="studio-pill hold-button" aria-label={t.holdNote} aria-pressed={hold}
        disabled={blocked} onClick={onToggleHold}>{t.holdShort}</button>
      <div className="studio-select timbre-select">
        <select aria-label={t.timbre} value={settings.timbre} disabled={blocked}
          onChange={event => {
            studio.updateSettings({ timbre: event.currentTarget.value as typeof settings.timbre })
            event.currentTarget.blur()
          }}>
          {timbres.map(value => <option value={value} key={value}>{t.instruments[value]}</option>)}
        </select>
      </div>
      <button type="button" className="studio-pill speaker-pill" aria-pressed={settings.referenceMuted} disabled={blocked}
        aria-label={settings.referenceMuted ? t.unmuteReference : t.muteReference}
        title={settings.referenceMuted ? t.unmuteReference : t.muteReference}
        onClick={() => studio.updateSettings({ referenceMuted: !settings.referenceMuted })}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          {settings.referenceMuted ? <path d="m16 9 5 6m0-6-5 6" />
            : <path d="M16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10" />}
        </svg>
      </button>
    </div>
    {ribbon ? <><span className="sr-only" id={prefix + '-hint'}>{t.ribbonHint}</span>
      <button className="pitch-ribbon microtonal-surface" type="button" disabled={blocked}
      aria-label={t.tunings.ribbon + ' · ' + ribbonReadout} aria-describedby={prefix + '-hint'} title={t.ribbonHint}
      onPointerDown={event => beginPointer(event, pitchAtPointer(event))}
      onPointerMove={moveRibbon} onPointerUp={endPointer}
      onPointerCancel={event => endPointer(event, true)} onLostPointerCapture={event => endPointer(event, true)}
      onClick={event => { if (event.detail === 0) { startMic(); play(cursorPitch) } }}
      onKeyDown={event => {
        const step = event.shiftKey ? 0.5 : 0.1
        const change = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[event.key]
        if (change === undefined) return
        event.preventDefault()
        setRibbonPitch(clampPitch(cursorPitch + change))
      }}>
      <span className="ribbon-readout">{ribbonReadout}</span>
      <span className="ribbon-ticks" aria-hidden="true">
        {ticks.map(tick => <span key={tick.midi} style={position(tick.midi)} data-quarter={tick.isQuarter} />)}
        {detectedMidis?.filter(midi => midi >= lo && midi <= hi).map((midi, index) =>
          <span className="ribbon-detected" style={position(midi)} key={index} />)}
        {sounding.map((midi, index) => <span className="ribbon-finger" style={position(midi)} key={index} />)}
      </span>
      <span className="ribbon-range" aria-hidden="true"><span>{copy.note(lo)}</span><span>{copy.note(hi)}</span></span>
    </button></> : <div className="microtonal-surface microtonal-scroll">
      <div className="microtonal-keys">
        {keys.map((key, index) => {
          const midi = key.midi
          const active = playing.has(midi)
          const label = tuning === '24-edo' ? formatMicrotonalNote(midi, tuning, notation) : copy.note(midi)
          const cents = Math.round(key.centOffset ?? 0)
          const name = cents ? label + ' ' + t.cents(cents) : label
          return <button type="button" className="microtonal-key" key={index} disabled={blocked}
            style={tuning === '24-edo' ? { gridRow: key.isQuarter ? 1 : 2, gridColumn: Math.floor(index / 2) + 1 } : undefined}
            data-quarter={key.isQuarter} data-root={key.isRoot} data-selected={midi === selectedStep}
            data-target={midi === targetStep} data-detected={detected.has(midi)} data-playing={active}
            aria-pressed={custom ? customSteps.has(midi) : active}
            aria-label={midi === targetStep ? t.targetNote + ' · ' + name : name}
            onPointerDown={event => beginPointer(event, midi)}
            onPointerUp={endPointer} onPointerCancel={event => endPointer(event, true)}
            onLostPointerCapture={event => endPointer(event, true)}
            onClick={event => { if (event.detail === 0) { startMic(); play(midi) } }}>
            <span>{label}</span>{cents !== 0 && <small>{t.cents(cents)}</small>}
          </button>
        })}
      </div>
    </div>}
  </section>
}
