import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ReferenceSynth } from '../audio/synth'
import type { Studio } from './useStudio'

const white = [0, 2, 4, 5, 7, 9, 11]
const black = [{ offset: 1, position: 1 }, { offset: 3, position: 2 }, { offset: 6, position: 4 },
  { offset: 8, position: 5 }, { offset: 10, position: 6 }]
const keyboard = ['A', 'W', 'S', 'E', 'D', 'F', 'T', 'G', 'Y', 'H', 'U', 'J']
const octaves = [2, 3, 4, 5]

interface KeyPress {
  midi: number
  reference?: ReferenceSynth
  ended: boolean
  cancel: boolean
}

export function PianoBar({ studio, blocked }: { studio: Studio; blocked: boolean }) {
  const { copy, settings } = studio
  const { t } = copy
  const [octave, setOctave] = useState(3)
  const [hold, setHold] = useState(false)
  const [held, setHeld] = useState<number>()
  const [pressed, setPressed] = useState<number[]>([])
  const heldRef = useRef<{ midi: number; reference?: ReferenceSynth } | undefined>(undefined)
  const keys = useRef(new Map<string, KeyPress>())
  const deferredTouches = useRef(new Set<number>())
  const firstMidi = (octave + 1) * 12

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
    if (!octaves.includes(value) || value === octave) return
    const delta = (value - octave) * 12
    const carried: { midi: number; reference?: ReferenceSynth }[] = Array.from(keys.current.values()).filter(key => !key.ended)
    if (heldRef.current) carried.push(heldRef.current)
    for (const reference of new Set(carried.map(key => key.reference))) reference?.shiftHeldOctave(delta)
    const active = carried.find(key => key.midi === studio.referenceMidi) ?? carried.at(-1)
    if (active) studio.setReference(active.midi + delta)
    for (const key of carried) key.midi += delta
    setHeld(heldRef.current?.midi)
    setPressed(Array.from(keys.current.values()).filter(key => !key.ended).map(key => key.midi))
    setOctave(value)
  }

  async function press(midi: number, id: string, discrete = false) {
    if (blocked || keys.current.has(id)) return
    if (studio.mic === 'off' || studio.mic === 'interrupted') void studio.beginMic()
    studio.setReference(midi)
    if (hold) {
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
    const index = keyboard.indexOf(event.code.replace(/^Key/, ''))
    if (index < 0) return
    event.preventDefault()
    void press(firstMidi + index, event.code)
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

  function key(offset: number, className: string, position: number) {
    const midi = firstMidi + offset
    const label = copy.note(midi)
    return <button type="button" className={'piano-key ' + className} key={offset}
      style={{ '--key-position': position } as CSSProperties}
      aria-label={label} aria-keyshortcuts={keyboard[offset]} aria-pressed={pressed.includes(midi) || held === midi}
      onPointerDown={event => {
        if (event.button !== 0) return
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
      onClick={event => { if (event.detail === 0) void press(midi, 'activation-' + midi, true) }}>
      <span>{label}</span><kbd aria-hidden="true">{keyboard[offset]}</kbd>
    </button>
  }

  return <section className="piano-bar" aria-label={t.piano}>
    <div className="piano-controls">
      <div className="pills octave-pills" role="group" aria-label={t.octave}>
        {octaves.map(value => <button type="button" key={value} aria-pressed={value === octave}
          title={copy.note((value + 1) * 12)} onClick={() => changeOctave(value)}>{value}</button>)}
      </div>
      <button type="button" className="hold-button" aria-pressed={hold} onClick={() => {
        releaseKeys()
        setHold(value => !value)
      }}>{t.sustain}</button>
      <div className={'piano-volume' + (settings.referenceMuted ? ' is-muted' : '')}>
        <button type="button" className="icon-button" aria-pressed={settings.referenceMuted}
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
    <div className="keyboard">
      {white.map((offset, index) => key(offset, 'white-key', index))}
      {black.map(({ offset, position }) => key(offset, 'black-key', position))}
    </div>
  </section>
}
