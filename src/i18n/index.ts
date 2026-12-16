import { formatNoteName } from '../audio/pitchMath'
import type { Notation } from '../audio/pitchMath'

export type Language = 'de' | 'en'

const en = {
  studio: 'Studio', progress: 'Progress', palette: 'Color palette', light: 'Light mode', dark: 'Dark mode',
  palettes: { berry: 'Berry', sky: 'Sky', peach: 'Peach', mint: 'Mint' },
  audioSettings: 'Audio settings', tapMic: 'Tap to start mic', muteMic: 'Mute microphone', unmuteMic: 'Unmute microphone',
  zoom: 'Pitch range', zooms: { auto: 'Auto', full: 'Full', detail: 'Detail' },
  sustain: 'Hold', instruments: { warmPiano: 'Warm Piano', softPad: 'Soft Pad', organ: 'Flute Organ', sine: 'Sine' },
  filters: { nlms: 'Smart reference filter', aec: 'Device AEC', off: 'Off / Raw' },
  referenceFilter: 'Reference filter', recordTime: (time: string) => 'Stop recording · ' + time,
  referenceVolume: 'Reference volume', percent: (n: number) => n + '%',
  today: 'Today', vocalRange: 'Vocal range', voicedTime: 'Time singing', daysPracticed: 'Days practiced',
  heldNotes: 'Steadiest and longest-held notes', history: 'Practice history', noProgress: 'Sing or hum in Studio to start your history.',
  averageError: (cents: string) => 'Average deviation ' + cents + ' ct',
  rangeExplorer: 'Range Explorer', rangeGuide: 'Glide gently from a comfortable low note to a comfortable high note.',
  rangeLow: 'Lowest note', rangeHigh: 'Highest note', headVoice: 'Head voice',
  markRange: 'Save range', markHeadVoice: 'Mark head voice', landmarksSaved: 'Landmark saved.',
  melody: 'Melody Trail', melodyGuide: 'Sing each note as its bar reaches the playhead.',
  patterns: { wave: 'Siren Wave', steps: 'Three-Note Steps', arch: 'Five-Note Arch', leap: 'Octave Leap' },
  pattern: 'Melody pattern', playBase: 'Play starting note', melodyDone: 'Melody complete',
  noRecordings: 'Your recordings from Studio will appear here.',
  app: 'LearnToSing', nav: 'Practice areas', language: 'Language', notation: 'Note notation',
  de: 'DE', en: 'EN', refreshApp: 'Reload app & check for updates', updateReady: 'Update ready — tap to reload', piano: 'Piano',
  journal: 'Recordings', micStarting: 'Connecting…',
  record: 'Record', stop: 'Stop', saving: 'Saving…', pitchTrace: 'Rolling pitch trace', emptyValue: '—', level: 'Input level', cents: (n: number) => signed(n) + ' ct',
  octaveMatch: (offset: number) => signed(offset) + (Math.abs(offset) === 1 ? ' octave · Match!' : ' octaves · Match!'),
  seconds: (n: string) => n + ' s', frequency: (n: string) => n + ' Hz', db: (n: string) => n + ' dBFS',
  gainValue: (n: number) => signed(n) + ' dB',
  octave: 'Starting octave', octaveRange: (first: string, last: string) => first + ' – ' + last,
  timbre: 'Timbre',
  start: 'Start', reset: 'Reset', exportMetadata: 'Export metadata (JSON)',
  recording: 'Recording', download: 'Download', delete: 'Delete',
  deleteConfirm: 'Delete this clip from this browser?', cancel: 'Cancel',
  clipPlayer: (label: string) => 'Play ' + label,
  usedStorage: (used: string, quota: string) => 'Site storage: ' + used + ' of ' + quota,
  clipStorage: (size: string) => 'Audio clips: ' + size,
  storageUnavailable: 'Browser storage estimate unavailable',
  close: 'Close', startCheck: 'Start 10s check', retryCheck: 'Run check again',
  checkNoise: 'Stay quiet', checkHum: 'Hum gently', checkReview: 'Review your levels', checkDone: 'Check complete',
  noise: 'Room noise', humLevel: 'Hum level', actualSettings: 'Reported microphone settings',
  unavailable: 'Unavailable', enabled: 'On', disabled: 'Off', gain: 'Input gain', gate: 'Recording soft gate',
  gateOff: 'Off', autoLevel: 'Gentle auto-leveler',
  channels: 'Channels', sampleRate: 'Sample rate', echoCancellation: 'Echo cancellation',
  noiseSuppression: 'Noise suppression', autoGainControl: 'Automatic gain control', sampleSize: 'Sample size',
  latency: 'Latency', bits: (n: number) => n + ' bit', milliseconds: (n: string) => n + ' ms',
  micInterrupted: 'Microphone paused. Turn it on to continue.',
  micDenied: 'Microphone permission was denied. Allow access in your browser and try again.',
  micMissing: 'No available microphone was found.', micFailed: 'The microphone could not start.',
  audioFailed: 'Reference audio could not start.', recordingFailed: 'The recording could not be saved.',
  storageFailed: 'Browser storage is unavailable or full.', clipSaved: 'Clip saved.', clipLabel: 'Clip label', saveLabel: 'Save label',
}

type Copy = typeof en

const de: Copy = {
  studio: 'Studio', progress: 'Verlauf', palette: 'Farbpalette', light: 'Heller Modus', dark: 'Dunkler Modus',
  palettes: { berry: 'Berry', sky: 'Sky', peach: 'Peach', mint: 'Mint' },
  audioSettings: 'Audio-Einstellungen', tapMic: 'Tippen zum Starten', muteMic: 'Mikrofon stummschalten', unmuteMic: 'Mikrofon einschalten',
  zoom: 'Tonhöhenbereich', zooms: { auto: 'Auto', full: 'Voll', detail: 'Detail' },
  sustain: 'Halten', instruments: { warmPiano: 'Warmes Klavier', softPad: 'Weiches Pad', organ: 'Flötenorgel', sine: 'Sinus' },
  filters: { nlms: 'Smarter Referenzfilter', aec: 'Geräte-AEC', off: 'Aus / Rohsignal' },
  referenceFilter: 'Referenzfilter', recordTime: time => 'Aufnahme stoppen · ' + time,
  referenceVolume: 'Referenzlautstärke', percent: n => n + ' %',
  today: 'Heute', vocalRange: 'Stimmumfang', voicedTime: 'Gesangszeit', daysPracticed: 'Übungstage',
  heldNotes: 'Stabilste und längste Töne', history: 'Übungsverlauf', noProgress: 'Singe oder summe im Studio, um deinen Verlauf zu starten.',
  averageError: cents => 'Mittlere Abweichung ' + cents + ' ct',
  rangeExplorer: 'Stimmumfang-Lauf', rangeGuide: 'Gleite sanft von einem bequemen tiefen zu einem bequemen hohen Ton.',
  rangeLow: 'Tiefster Ton', rangeHigh: 'Höchster Ton', headVoice: 'Kopfstimme',
  markRange: 'Umfang speichern', markHeadVoice: 'Kopfstimme markieren', landmarksSaved: 'Markierung gespeichert.',
  melody: 'Melodie-Spur', melodyGuide: 'Singe den Ton, sobald sein Balken die Spiellinie erreicht.',
  patterns: { wave: 'Sirenen-Welle', steps: '3-Ton-Treppe', arch: '5-Ton-Bogen', leap: 'Oktav-Sprung' },
  pattern: 'Melodiemuster', playBase: 'Startton abspielen', melodyDone: 'Melodie beendet',
  noRecordings: 'Deine Aufnahmen aus dem Studio erscheinen hier.',
  app: 'LearnToSing', nav: 'Übungsbereiche', language: 'Sprache', notation: 'Notenschreibweise',
  de: 'DE', en: 'EN', refreshApp: 'App neu laden & auf Updates prüfen', updateReady: 'Neue Version verfügbar — tippen zum Aktualisieren', piano: 'Klavier',
  journal: 'Aufnahmen', micStarting: 'Verbinde …',
  record: 'Aufnehmen', stop: 'Stopp', saving: 'Speichere …', pitchTrace: 'Rollender Tonhöhenverlauf', emptyValue: '—', level: 'Eingangspegel', cents: (n) => signed(n) + ' ct',
  octaveMatch: (offset) => signed(offset) + (Math.abs(offset) === 1 ? ' Oktave · Treffer!' : ' Oktaven · Treffer!'),
  seconds: (n) => n + ' s', frequency: (n) => n + ' Hz', db: (n) => n + ' dBFS',
  gainValue: (n) => signed(n) + ' dB',
  octave: 'Startoktave', octaveRange: (first, last) => first + ' – ' + last,
  timbre: 'Klangfarbe',
  start: 'Starten', reset: 'Zurücksetzen', exportMetadata: 'Metadaten exportieren (JSON)',
  recording: 'Aufnahme', download: 'Herunterladen', delete: 'Löschen',
  deleteConfirm: 'Diesen Clip aus dem Browser löschen?', cancel: 'Abbrechen',
  clipPlayer: (label) => label + ' abspielen',
  usedStorage: (used, quota) => 'Websitespeicher: ' + used + ' von ' + quota,
  clipStorage: (size) => 'Audioclips: ' + size,
  storageUnavailable: 'Der Browser liefert keine Speicherschätzung',
  close: 'Schließen', startCheck: '10-Sekunden-Check starten', retryCheck: 'Check wiederholen',
  checkNoise: 'Still bleiben', checkHum: 'Sanft summen', checkReview: 'Pegel prüfen', checkDone: 'Check beendet',
  noise: 'Raumrauschen', humLevel: 'Summpegel', actualSettings: 'Vom Mikrofon gemeldete Einstellungen',
  unavailable: 'Nicht verfügbar', enabled: 'An', disabled: 'Aus', gain: 'Eingangsverstärkung', gate: 'Soft-Gate für Aufnahmen',
  gateOff: 'Aus', autoLevel: 'Sanfter automatischer Pegel',
  channels: 'Kanäle', sampleRate: 'Abtastrate', echoCancellation: 'Echounterdrückung',
  noiseSuppression: 'Rauschunterdrückung', autoGainControl: 'Automatische Verstärkung', sampleSize: 'Bittiefe',
  latency: 'Latenz', bits: (n) => n + ' Bit', milliseconds: (n) => n + ' ms',
  micInterrupted: 'Mikrofon pausiert. Schalte es wieder ein, um fortzufahren.',
  micDenied: 'Der Browser hat den Mikrofonzugriff verweigert. Erlaube den Zugriff und versuche es erneut.',
  micMissing: 'Kein verfügbares Mikrofon gefunden.', micFailed: 'Das Mikrofon konnte nicht gestartet werden.',
  audioFailed: 'Der Referenzton konnte nicht gestartet werden.', recordingFailed: 'Die Aufnahme konnte nicht gespeichert werden.',
  storageFailed: 'Der Browserspeicher ist nicht verfügbar oder voll.', clipSaved: 'Clip gespeichert.', clipLabel: 'Clip-Name', saveLabel: 'Name speichern',
}

function signed(value: number) {
  return value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0'
}

export function locale(language: Language, notation: Notation) {
  const intl = language === 'de' ? 'de-DE' : 'en-US'
  return {
    t: language === 'de' ? de : en,
    note: (midi: number) => formatNoteName(midi, notation),
    number: (value: number, precision = 0) => new Intl.NumberFormat(intl, { maximumFractionDigits: precision }).format(value),
    date: (value: number) => new Intl.DateTimeFormat(intl, { dateStyle: 'medium', timeStyle: 'short' }).format(value),
    day: (value: string) => new Intl.DateTimeFormat(intl, { dateStyle: 'medium' }).format(new Date(value + 'T12:00:00')),
    size: (bytes: number) => {
      const unit = bytes >= 1024 ** 3 ? 'gigabyte' : bytes >= 1024 ** 2 ? 'megabyte' : bytes >= 1024 ? 'kilobyte' : 'byte'
      const divisor = { gigabyte: 1024 ** 3, megabyte: 1024 ** 2, kilobyte: 1024, byte: 1 }[unit]
      return new Intl.NumberFormat(intl, { style: 'unit', unit, maximumFractionDigits: 1 }).format(bytes / divisor)
    },
    clock: (value: number) => Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0'),
  }
}

export type Locale = ReturnType<typeof locale>
