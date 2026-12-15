import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ReferenceSynth, Timbre } from '../audio/synth'
import type { Studio } from './useStudio'

const white = [0, 2, 4, 5, 7, 9, 11]
const black = [1, 3, 6, 8, 10]
const keyRows = [
  ['Z', 'S', 'X', 'D', 'C', 'V', 'G', 'B', 'H', 'N', 'J', 'M'],
  ['Q', '2', 'W', '3', 'E', 'R', '5', 'T', '6', 'Y', '7', 'U'],
]
const timbres: Timbre[] = ['sine', 'drone', 'epiano']

interface KeyPress {
  midi: number
  reference?: ReferenceSynth
  ended: boolean
  cancel: boolean
}

export function Piano({ studio, blocked }: { studio: Studio; blocked: boolean }) {
  const { copy, settings } = studio
  const { t } = copy
  const [octave, setOctave] = useState(3)
  const [hold, setHold] = useState(false)
  const [held, setHeld] = useState<number>()
  const [pressed, setPressed] = useState<number[]>([])
  const heldRef = useRef<{ midi: number; reference: ReferenceSynth } | undefined>(undefined)
  const holdGeneration = useRef(0)
  const keys = useRef(new Map<string, KeyPress>())
  const firstMidi = (octave + 1) * 12
  const octaves = octave === 6 ? 1 : 2
  const keyboard = keyRows.slice(0, octaves).flat()

  function finish(id: string, cancel = false) {
    const key = keys.current.get(id)
    if (!key) return
    key.ended = true
    key.cancel = cancel
    key.reference?.noteOff(key.midi, id)
    keys.current.delete(id)
    setPressed(Array.from(keys.current.values(), value => value.midi))
  }

  function stopHeld() {
    ++holdGeneration.current
    heldRef.current?.reference.stopDrone()
    heldRef.current = undefined
    setHeld(undefined)
  }

  function releaseKeys() {
    for (const id of keys.current.keys()) finish(id, true)
    stopHeld()
  }

  async function press(midi: number, id: string, discrete = false) {
    if (blocked || keys.current.has(id)) return
    if (hold) {
      const wasHeld = heldRef.current?.midi === midi
      stopHeld()
      if (wasHeld) return
      const generation = holdGeneration.current
      const reference = await studio.getSynth()
      if (!reference || generation !== holdGeneration.current) return
      reference.startDrone(midi, settings.timbre)
      heldRef.current = { midi, reference }
      setHeld(midi)
      return
    }

    const key: KeyPress = { midi, ended: false, cancel: false }
    keys.current.set(id, key)
    setPressed(Array.from(keys.current.values(), value => value.midi))
    const reference = await studio.getSynth()
    if (!reference || key.cancel) {
      if (keys.current.get(id) === key) finish(id, true)
      return
    }
    if (discrete || key.ended) {
      reference.playNote(midi, 0.26)
      if (keys.current.get(id) === key) finish(id)
    } else {
      key.reference = reference
      reference.noteOn(midi, id)
    }
  }

  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (blocked || event.altKey || event.ctrlKey || event.metaKey || event.repeat
      || (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]'))) return
    const code = event.code.replace(/^(Key|Digit)/, '')
    const index = keyboard.indexOf(code)
    if (index < 0) return
    event.preventDefault()
    void press(firstMidi + index, event.code)
  })
  const keyUp = useEffectEvent((event: KeyboardEvent) => finish(event.code))
  const blur = useEffectEvent(() => releaseKeys())

  useEffect(() => {
    const down = (event: KeyboardEvent) => keyDown(event)
    const up = (event: KeyboardEvent) => keyUp(event)
    const release = () => blur()
    const hide = () => { if (document.hidden) blur() }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', hide)
      blur()
    }
  }, [])

  useEffect(() => {
    if (blocked) blur()
  }, [blocked])

  function key(offset: number, className: string, position: number) {
    const midi = firstMidi + offset
    const label = copy.note(midi)
    return <button type="button" className={'piano-key ' + className} key={midi}
      style={{ '--key-position': position } as CSSProperties}
      aria-label={label} aria-pressed={pressed.includes(midi) || held === midi}
      onPointerDown={event => {
        if (event.button !== 0) return
        const pointer = event.pointerId
        event.currentTarget.setPointerCapture(pointer)
        void press(midi, 'pointer-' + pointer)
      }}
      onPointerUp={event => finish('pointer-' + event.pointerId)}
      onPointerCancel={event => finish('pointer-' + event.pointerId, true)}
      onLostPointerCapture={event => finish('pointer-' + event.pointerId, true)}
      onClick={event => { if (event.detail === 0) void press(midi, 'activation-' + midi, true) }}>
      <span>{label}</span><kbd aria-hidden="true">{keyboard[offset]}</kbd>
    </button>
  }

  return <section className="view" aria-labelledby="piano-title">
    <h1 id="piano-title">{t.piano}</h1>
    <p className="view-intro">{t.pianoHelp}</p>
    <section className="panel piano-panel" aria-label={t.piano}>
      <div className="piano-settings">
        <label>{t.octave}<select value={octave} onChange={event => {
          releaseKeys()
          setOctave(Number(event.currentTarget.value))
        }}>{[2, 3, 4, 5, 6].map(value =>
          <option value={value} key={value}>{copy.note((value + 1) * 12)}</option>
        )}</select></label>
        <label>{t.timbre}<select value={settings.timbre} onChange={event => {
          const timbre = timbres.find(value => value === event.currentTarget.value)
          if (timbre) {
            studio.updateSettings({ timbre })
            if (heldRef.current) heldRef.current.reference.startDrone(heldRef.current.midi, timbre)
          }
        }}>{timbres.map(value => <option value={value} key={value}>{value === 'drone' ? t.warmDrone : t[value]}</option>)}</select></label>
        <label className="range-label"><span>{t.referenceVolume}<output>{t.percent(Math.round(settings.referenceVolume * 100))}</output></span>
          <input type="range" min={0} max={100} value={Math.round(settings.referenceVolume * 100)}
            onChange={event => studio.updateSettings({ referenceVolume: Number(event.currentTarget.value) / 100 })} />
        </label>
      </div>
      <label className="toggle"><input type="checkbox" checked={hold} onChange={event => {
        releaseKeys()
        setHold(event.currentTarget.checked)
      }} /><span>{t.hold}</span></label>
      {hold && <p className="secondary small">{t.holdHelp}</p>}
      <div className="piano-range">{t.octaveRange(copy.note(firstMidi), copy.note(firstMidi + octaves * 12 - 1))}</div>
      <div className="keyboard-scroll">
        <div className="keyboard" style={{ '--key-count': octaves * white.length } as CSSProperties}>
          {Array.from({ length: octaves }, (_, i) => white.map((offset, index) =>
            key(i * 12 + offset, 'white-key', i * white.length + index)))}
          {Array.from({ length: octaves }, (_, i) => black.map(offset =>
            key(i * 12 + offset, 'black-key', i * white.length + white.filter(value => value < offset).length)))}
        </div>
      </div>
    </section>
  </section>
}
