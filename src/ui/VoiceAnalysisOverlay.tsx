import { useEffect, useRef, useState } from 'react'
import type { OnsetKind, VibratoStatus, VoiceAnalysisFrame, VowelZone } from '../audio/voiceAnalysis'
import type { Studio } from './useStudio'

export const analysisLayers = ['spectrogram', 'pitchTrace', 'noteGrid', 'color', 'clarity', 'vibrato', 'spectrum', 'vowels', 'synthTrace'] as const
export type AnalysisLayer = (typeof analysisLayers)[number]
export type AnalysisLayersState = Record<AnalysisLayer, boolean>

const storageKey = 'learn2sing.analysisLayers.v2'

export const defaultAnalysisLayers: AnalysisLayersState = {
  spectrogram: true,
  pitchTrace: true,
  noteGrid: true,
  color: false,
  clarity: false,
  vibrato: false,
  spectrum: false,
  vowels: false,
  synthTrace: false,
}

export function loadAnalysisLayers(): AnalysisLayersState {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return { ...defaultAnalysisLayers }
    const parsed = JSON.parse(raw) as Partial<Record<AnalysisLayer, unknown>>
    return {
      spectrogram: parsed.spectrogram === undefined ? true : Boolean(parsed.spectrogram),
      pitchTrace: parsed.pitchTrace === undefined ? true : Boolean(parsed.pitchTrace),
      noteGrid: parsed.noteGrid === undefined ? true : Boolean(parsed.noteGrid),
      color: Boolean(parsed.color),
      clarity: Boolean(parsed.clarity),
      vibrato: Boolean(parsed.vibrato),
      spectrum: Boolean(parsed.spectrum),
      vowels: Boolean(parsed.vowels),
      synthTrace: Boolean(parsed.synthTrace),
    }
  } catch {
    return { ...defaultAnalysisLayers }
  }
}

export function saveAnalysisLayers(state: AnalysisLayersState) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state))
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function hasActiveAnalysisLayer(layers: AnalysisLayersState) {
  return analysisLayers.some(layer => layers[layer])
}

interface HudSnapshot {
  voiced: boolean
  brightness: number
  centroidHz: number
  singerFormantRatio: number
  hnrDb: number
  h1MinusH2Db: number
  vibratoRateHz: number
  vibratoExtentCents: number
  vibratoKind: VibratoStatus
  onsetKind: OnsetKind
  f1Hz: number
  f2Hz: number
  vowelZone: VowelZone
  vowelConfidence: number
  spectrum: number[]
  harmonics: number[]
}

const idleSnapshot: HudSnapshot = {
  voiced: false,
  brightness: 0.5,
  centroidHz: 0,
  singerFormantRatio: 0,
  hnrDb: 0,
  h1MinusH2Db: 0,
  vibratoRateHz: 0,
  vibratoExtentCents: 0,
  vibratoKind: 'none',
  onsetKind: 'none',
  f1Hz: 0,
  f2Hz: 0,
  vowelZone: 'none',
  vowelConfidence: 0,
  spectrum: Array.from({ length: 32 }, () => 0),
  harmonics: Array.from({ length: 8 }, () => 0),
}

const vowelAnchors = [
  { label: 'I', f1: 260, f2: 2250 },
  { label: 'E', f1: 390, f2: 2150 },
  { label: 'A', f1: 640, f2: 1100 },
  { label: 'O', f1: 450, f2: 840 },
  { label: 'U', f1: 310, f2: 750 },
] as const

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// Acoustic vowel space: high F2 on the left, high F1 toward the bottom.
function vowelPoint(f1Hz: number, f2Hz: number) {
  const x = 12 + (1 - clamp((f2Hz - 700) / 1800, 0, 1)) * 96
  const y = 12 + clamp((f1Hz - 220) / 700, 0, 1) * 62
  return { x, y }
}

export function VoiceAnalysisOverlay({ studio, layers, visible }: {
  studio: Studio
  layers: AnalysisLayersState
  visible: boolean
}) {
  const { copy, engine } = studio
  const { t } = copy
  const active = visible && !studio.musicMode && studio.mic === 'on'
    && (layers.color || layers.clarity || layers.vibrato || layers.spectrum || layers.vowels)
  const [snapshot, setSnapshot] = useState<HudSnapshot>(idleSnapshot)
  const lastPublish = useRef(0)
  const lastVoiced = useRef(0)
  const lastFormant = useRef(0)
  const lastOnset = useRef<OnsetKind>('none')

  useEffect(() => {
    if (!active) {
      setSnapshot(idleSnapshot)
      lastOnset.current = 'none'
      lastFormant.current = 0
      lastVoiced.current = lastPublish.current = 0
      return
    }
    const handle = (frame: VoiceAnalysisFrame) => {
      const now = performance.now()
      if (frame.onsetKind !== 'none') lastOnset.current = frame.onsetKind
      if (frame.voiced) lastVoiced.current = now
      const hasRawFormants = frame.voiced && frame.f1Hz > 0 && frame.f2Hz > 0
      if (hasRawFormants) lastFormant.current = now
      if (now - lastPublish.current < 75) return
      lastPublish.current = now
      const freshVoice = frame.voiced || now - lastVoiced.current < 1600
      if (!freshVoice) {
        setSnapshot(current => current.voiced ? { ...current, voiced: false, onsetKind: lastOnset.current } : current)
        return
      }
      if (!frame.voiced) {
        setSnapshot(current => ({ ...current, voiced: false }))
        return
      }
      const holdFormants = now - lastFormant.current < 450
      setSnapshot(current => ({
        voiced: true,
        brightness: current.voiced ? current.brightness * 0.65 + frame.brightness * 0.35 : frame.brightness,
        centroidHz: current.voiced && current.centroidHz > 0 ? current.centroidHz * 0.65 + frame.centroidHz * 0.35 : frame.centroidHz,
        singerFormantRatio: current.voiced ? current.singerFormantRatio * 0.6 + frame.singerFormantRatio * 0.4 : frame.singerFormantRatio,
        hnrDb: current.voiced && current.hnrDb > 0 ? current.hnrDb * 0.65 + frame.hnrDb * 0.35 : frame.hnrDb,
        h1MinusH2Db: Number.isFinite(frame.h1MinusH2Db)
          ? (current.voiced && Number.isFinite(current.h1MinusH2Db) ? current.h1MinusH2Db * 0.65 + frame.h1MinusH2Db * 0.35 : frame.h1MinusH2Db)
          : current.h1MinusH2Db,
        vibratoRateHz: frame.vibratoRateHz,
        vibratoExtentCents: frame.vibratoExtentCents,
        vibratoKind: frame.vibratoKind,
        onsetKind: lastOnset.current,
        f1Hz: hasRawFormants ? (current.f1Hz > 0 && holdFormants ? current.f1Hz * 0.6 + frame.f1Hz * 0.4 : frame.f1Hz) : (holdFormants ? current.f1Hz : 0),
        f2Hz: hasRawFormants ? (current.f2Hz > 0 && holdFormants ? current.f2Hz * 0.6 + frame.f2Hz * 0.4 : frame.f2Hz) : (holdFormants ? current.f2Hz : 0),
        vowelZone: hasRawFormants ? frame.vowelZone : (holdFormants ? current.vowelZone : 'none'),
        vowelConfidence: hasRawFormants ? frame.vowelConfidence : (holdFormants ? current.vowelConfidence : 0),
        spectrum: Array.from(frame.spectrumBands),
        harmonics: Array.from(frame.harmonics),
      }))
    }
    return engine.onAnalysis(handle)
  }, [active, engine])

  if (!active) return null

  const showTopStrip = layers.color || layers.clarity || layers.vibrato
  const showBottomDeck = layers.spectrum || layers.vowels
  const hasVoice = snapshot.voiced
  const hasReading = snapshot.centroidHz > 0
  const clarityWord = !hasReading ? t.emptyValue
    : snapshot.hnrDb >= 19 ? t.analysisClear
      : snapshot.hnrDb >= 12 ? t.analysisBalanced : t.analysisAiry
  const toneWord = !hasReading || !Number.isFinite(snapshot.h1MinusH2Db) ? t.emptyValue
    : snapshot.h1MinusH2Db <= 1.5 ? t.analysisToneCore
      : snapshot.h1MinusH2Db >= 7.5 ? t.analysisToneLight : t.analysisBalanced
  const hasFormants = hasVoice && snapshot.f1Hz > 0 && snapshot.f2Hz > 0
  const confidentVowel = hasFormants && snapshot.vowelZone !== 'none' && snapshot.vowelZone !== 'neutral' && snapshot.vowelConfidence >= 0.25
  const liveVowel = hasFormants ? vowelPoint(snapshot.f1Hz, snapshot.f2Hz) : undefined

  return <div className="analysis-overlay" aria-hidden="true">
    {showTopStrip && <div className="analysis-strip">
      {layers.color && <div className={'analysis-chip color-chip' + (hasVoice ? '' : ' is-idle')}>
        <span>{t.analysisDark}</span>
        <span className="brightness-track">
          <span className="brightness-dot" style={{ left: `${Math.round(clamp(snapshot.brightness, 0, 1) * 100)}%` }} />
        </span>
        <span>{t.analysisBright}</span>
        <output>{hasReading ? `${Math.round(snapshot.centroidHz)} Hz` : t.emptyValue}</output>
        {hasVoice && snapshot.singerFormantRatio >= 0.14 && <strong className="analysis-ring">{t.analysisRing}</strong>}
      </div>}

      {layers.clarity && <div className={'analysis-chip clarity-chip' + (hasVoice ? '' : ' is-idle')}>
        <span>{clarityWord}</span>
        <output>{hasReading ? `${copy.number(snapshot.hnrDb, 0)} dB` : t.emptyValue}</output>
        <span className="chip-sep">·</span>
        <span>{t.analysisToneLabel}: {toneWord}</span>
        {snapshot.onsetKind !== 'none' && <>
          <span className="chip-sep">·</span>
          <span>{t.analysisOnsetKind[snapshot.onsetKind]}</span>
        </>}
      </div>}

      {layers.vibrato && <div className={'analysis-chip vibrato-chip' + (hasVoice ? '' : ' is-idle')}>
        <span>{hasVoice ? t.analysisVibratoKind[snapshot.vibratoKind] : t.analysisLayers.vibrato}</span>
        {hasVoice && snapshot.vibratoKind !== 'none' && <output>
          {copy.number(snapshot.vibratoRateHz, 1)} Hz · ±{Math.round(snapshot.vibratoExtentCents)} ct
        </output>}
      </div>}
    </div>}

    {showBottomDeck && <div className="analysis-dock">
      {layers.vowels && <div className={'analysis-card vowel-card' + (hasFormants ? '' : ' is-idle')}>
        <div className="analysis-card-title">
          <span>{t.analysisVowelsTitle}</span>
          <output>{confidentVowel ? snapshot.vowelZone.toUpperCase() : t.emptyValue}</output>
        </div>
        <svg viewBox="0 0 120 84" className="vowel-svg">
          <polygon points="22,17 97,20 79,68" className="vowel-triangle" />
          {vowelAnchors.map(anchor => {
            const point = vowelPoint(anchor.f1, anchor.f2)
            return <g key={anchor.label} transform={`translate(${point.x},${point.y})`}>
              <circle r="2" className="vowel-anchor-dot" />
              <text y="-4" textAnchor="middle" className="vowel-anchor-label">{anchor.label}</text>
            </g>
          })}
          {liveVowel && <g transform={`translate(${liveVowel.x},${liveVowel.y})`}>
            <circle r="6" className="vowel-live-halo" />
            <circle r="3.2" className="vowel-live-dot" />
          </g>}
        </svg>
      </div>}

      {layers.spectrum && <div className={'analysis-card spectrum-card' + (hasVoice ? '' : ' is-idle')}>
        <div className="analysis-card-title">
          <span>{t.analysisOvertonesTitle}</span>
          {hasVoice && snapshot.singerFormantRatio >= 0.14 && <strong className="analysis-ring">{t.analysisRing}</strong>}
        </div>
        <div className="spectrum-layout">
          <div className="spectrum-bars">
            {snapshot.spectrum.map((value, index) => <span key={index} className="spectrum-bar"
              style={{ height: `${Math.max(4, Math.round(clamp(value, 0, 1) * 100))}%` }} />)}
          </div>
          <div className="harmonic-bars">
            {snapshot.harmonics.map((value, index) => <div key={index} className="harmonic-col">
              <span className="harmonic-bar" style={{ height: `${Math.max(5, Math.round(clamp(value, 0, 1) * 100))}%` }} />
              <small>{index + 1}</small>
            </div>)}
          </div>
        </div>
      </div>}
    </div>}
  </div>
}
