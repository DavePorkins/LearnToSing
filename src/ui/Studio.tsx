import { useEffect, useMemo, useState } from 'react'
import { diatonicChords } from '../audio/chords'
import { ClipStudio } from './ClipStudio'
import type { ClipSession } from './ClipStudio'
import { MicrotonalKeyboard } from './MicrotonalKeyboard'
import { PianoBar } from './PianoBar'
import { PitchCanvas } from './PitchCanvas'
import { studioScale } from './pitchView'
import { Trainer } from './Trainer'
import type { useTrainer } from './Trainer'
import type { SampleTool } from './useLiveSampler'
import type { Studio as StudioState } from './useStudio'

export function Studio({ studio, blocked, visible, trainer, clip, onLive, importStatus, onImport, zenMode = false, onExitZen }: {
  clip?: ClipSession; onLive: () => void
  studio: StudioState; blocked: boolean; visible: boolean
  trainer: ReturnType<typeof useTrainer>
  importStatus?: 'loading' | 'failed'
  onImport: (file: File) => void
  zenMode?: boolean; onExitZen?: () => void
}) {
  const { target, starting } = trainer
  const { t } = studio.copy
  const { mode, customNotes } = trainer.config
  const [octaveRequest, requestOctave] = useState<{ octave: number }>()
  const [pianoOpen, setPianoOpen] = useState(true)
  const [keyboardControlsOpen, setKeyboardControlsOpen] = useState(false)
  const [sampleTool, setSampleTool] = useState<SampleTool | undefined>(undefined)
  const [padPin, setPadPin] = useState(false)
  const [pianoRange, setPianoRange] = useState<{ minMidi: number; maxMidi: number }>({ minMidi: 48, maxMidi: 59 })
  const [detectedMidis, setDetectedMidis] = useState<readonly number[]>([])
  const [chordDegrees, setChordDegrees] = useState<readonly number[]>([])
  const [chordPad, setChordPad] = useState(false)
  const chordMode = trainer.config.scale === 'minor' ? 'minor' : 'major'
  const chordHighlights = useMemo(() => {
    const available = diatonicChords(trainer.config.rootMidi, chordMode)
    return chordDegrees.map(index => available[index])
  }, [trainer.config.rootMidi, chordMode, chordDegrees])
  useEffect(() => {
    if (studio.musicMode && (target !== undefined || starting)) trainer.stop()
  }, [studio.musicMode, target, starting, trainer])
  useEffect(() => {
    if (!zenMode) return
    setPianoOpen(false)
    setKeyboardControlsOpen(false)
    setSampleTool(undefined)
    if (studio.trainerOpen) studio.setTrainerOpen(false)
    if (target !== undefined || starting) trainer.stop()
  }, [zenMode])
  useEffect(() => {
    if (!keyboardControlsOpen) return
    const hide = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setKeyboardControlsOpen(false)
    }
    window.addEventListener('keydown', hide)
    return () => window.removeEventListener('keydown', hide)
  }, [keyboardControlsOpen])

  if (clip) return <ClipStudio key={clip.id} studio={studio} blocked={blocked} session={clip} onLive={onLive} />
  let trainerStatus: string | undefined
  if (zenMode || studio.musicMode) trainerStatus = undefined
  else if (studio.trainerOpen && mode === 'tonleiter' && !trainer.hasNotes) trainerStatus = t.noScaleNotes
  else if (studio.trainerOpen && mode === 'custom' && target === undefined) {
    trainerStatus = customNotes.length ? t.customNoteCount(customNotes.length) : t.pickTrainingNotes
  }
  const rootMidi = studio.referenceMidi ?? studio.settings.targetMidi
  const pianoScale = { rootMidi, kind: studio.settings.pianoScale }
  const scale = studio.trainerOpen && !zenMode ? studioScale(trainer.config, pianoScale) : pianoScale
  const activeTarget = studio.trainerOpen && !zenMode ? target : undefined
  const deckOpen = zenMode ? pianoOpen : (pianoOpen || studio.trainerOpen)
  return <div className={'view studio-view' + (!deckOpen ? ' piano-collapsed' : '') + (zenMode ? ' studio-zen' : '')}>
    <PitchCanvas onOctave={octave => { if (pianoOpen) requestOctave({ octave }) }} studio={studio}
      reference={zenMode || studio.musicMode ? undefined : (activeTarget ?? rootMidi)} scale={scale}
      octaveAware={studio.settings.vocalRange.octaveAware} visible={visible}
      trainer={zenMode || studio.musicMode || !studio.trainerOpen ? undefined : trainer} trainerStatus={trainerStatus}
      onDetectedMidis={setDetectedMidis} importStatus={importStatus} onImport={onImport}
      pianoOpen={pianoOpen} onTogglePiano={() => {
        setPianoOpen(!pianoOpen)
        if (pianoOpen) setKeyboardControlsOpen(false)
      }}
      keyboardControlsOpen={keyboardControlsOpen} onToggleKeyboardControls={() => {
        if (!keyboardControlsOpen && !blocked && (zenMode || studio.settings.tuning === '12-edo')) void studio.getSynth()
        setKeyboardControlsOpen(!keyboardControlsOpen)
      }}
      padBlocked={blocked}
      sampleTool={sampleTool} onSampleToolChange={setSampleTool}
      padPin={padPin} onTogglePadPin={() => setPadPin(value => !value)}
      padChords={chordPad && !zenMode && studio.settings.tuning === '12-edo' && !studio.trainerOpen && chordHighlights.length ? chordHighlights : undefined}
      chordHighlights={zenMode || studio.settings.tuning !== '12-edo' ? undefined : chordHighlights}
      pianoRange={pianoOpen ? pianoRange : undefined}
      zenMode={zenMode} onExitZen={onExitZen} />
    {deckOpen && <div className="studio-deck">
      {!zenMode && studio.trainerOpen && <Trainer studio={studio} trainer={trainer}
        sharedKey={pianoOpen && studio.settings.tuning === '12-edo'} />}
      {pianoOpen && (!zenMode && studio.settings.tuning !== '12-edo'
        ? <MicrotonalKeyboard controlsOpen={keyboardControlsOpen} octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          detectedMidis={visible ? detectedMidis : undefined}
          scaleRoot={studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          onRootChange={trainer.setRoot}
          onRangeChange={setPianoRange}
          custom={studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />
        : <PianoBar controlsOpen={keyboardControlsOpen} octaveRequest={octaveRequest} studio={studio} blocked={blocked || !visible} target={activeTarget}
          chordSet={{ degrees: chordDegrees, setDegrees: setChordDegrees, pad: chordPad, setPad: on => { setChordPad(on); if (on) setSampleTool(undefined) }, available: !zenMode && !studio.trainerOpen }}
          detectedMidis={visible && !zenMode ? detectedMidis : undefined}
          scaleRoot={!zenMode && studio.trainerOpen && mode === 'tonleiter' ? trainer.config.rootMidi : undefined}
          hold={trainer.config.sustain} onToggleHold={trainer.toggleSustain}
          trainerActive={activeTarget !== undefined}
          musicalKey={{ rootMidi: trainer.config.rootMidi,
            mode: chordMode,
            setRoot: trainer.setRoot, setMode: trainer.setScale }}
          onRangeChange={setPianoRange}
          custom={!zenMode && studio.trainerOpen && mode === 'custom' && !starting && target === undefined
            ? { notes: trainer.config.customNotes, toggle: trainer.toggleNote } : undefined} />)}
    </div>}
  </div>
}
