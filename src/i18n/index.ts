import { formatNoteName, formatPitchClass } from '../audio/pitchMath'
import type { Notation, ScaleKind } from '../audio/pitchMath'

export type Language = 'de' | 'en'

const en = {
  studio: 'Studio', progress: 'Routine', palette: 'Color palette', light: 'Light mode', dark: 'Dark mode',
  palettes: { berry: 'Berry', sky: 'Sky', peach: 'Peach', mint: 'Mint' },
  audioSettings: 'Audio settings', tapMic: 'Tap to start mic', muteMic: 'Mute microphone', unmuteMic: 'Unmute microphone',
  zoom: 'Pitch range', zooms: { auto: 'Auto', full: 'Full', detail: 'Detail' },
  sustain: 'Hold', instruments: { warmPiano: 'Warm Piano', softPad: 'Soft Pad', organ: 'Flute Organ', sine: 'Sine' },
  filters: { nlms: 'Smart reference filter', aec: 'Device AEC', off: 'Off / Raw' },
  referenceFilter: 'Reference filter', recordTime: (time: string) => 'Stop recording · ' + time,
  referenceVolume: 'Reference volume', percent: (n: number) => n + '%',
  today: 'Today’s progress', vocalRange: 'Vocal range', voicedTime: 'Time singing', daysPracticed: 'Days practiced',
  heldNotes: 'Steadiest and longest-held notes', history: 'Practice history',
  averageError: (cents: string) => 'Average deviation ' + cents + ' ct',
  rangeLow: 'Lowest note', rangeHigh: 'Highest note', headVoice: 'Head voice',
  noRecordings: 'Your recordings from Studio will appear here.',
  app: 'Learn2Sing', nav: 'Practice areas', language: 'Language', notation: 'Note notation',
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
  audioFailed: 'Reference audio could not start.', recordingFailed: 'No usable audio was captured. Try recording again.',
  storageFailed: 'Browser storage is unavailable or full.', clipSaved: 'Clip saved.', clipLabel: 'Clip label', saveLabel: 'Save label',
  trainer: 'Trainer', studioMode: 'Studio mode', exercise: 'Exercise', volume: 'Volume', scale: 'Scale',
  scales: { off: 'Off', major: 'Major', minor: 'Minor', pentatonic: 'Pentatonic' } satisfies Record<ScaleKind, string>,
  scaleOption: (root: string, scale: string) => 'Scale · ' + (root ? root + ' ' : '') + scale,
  trainerModes: { wandern: 'Gentle Steps', spruenge: 'Free Leaps', tonleiter: 'Scales' },
  replay: 'Replay target', skip: 'Skip note', targetNote: 'Target note', listen: 'Listen…',
  holdProgress: 'Target hold progress', holdTime: 'Hold time', pitchMatch: 'Pitch matching',
  octaveAware: 'Any octave', exactPitch: 'Exact octave', rootNote: 'Root note', trainerOptions: 'Trainer options',
  transition: 'Transition', smoothTransition: 'Smooth glide', directTransition: 'Direct jump',
  trackedRange: 'Use latest tracked range', noScaleNotes: 'Choose a range that includes a note from this scale.',
  warmup: 'Warm-up checklist', resetWarmup: 'Reset checklist',
  warmupItems: [
    { title: 'Release your shoulders', guide: 'Stand with soft knees and let your arms hang. Roll your shoulders gently, then let them settle. Feel the weight in your feet and room around your neck so your upper body can move freely.' },
    { title: 'Breathe into your side ribs', guide: 'Rest your hands on your lower ribs. Breathe in gently and feel the ribs widen under your hands while your shoulders stay easy. Let the air out on a soft “s” to practice a steady release.' },
    { title: 'Soften your jaw and face', guide: 'Massage your cheeks near the jaw joints, then let your jaw hang slightly open. Feel space between your teeth and softness around your lips so they can move freely as you sing.' },
    { title: 'Release your tongue and throat', guide: 'Start a small yawn and let it become a gentle sigh. Let the tip of your tongue rest behind your lower teeth. Feel space in your mouth and an easy release as the sigh falls.' },
    { title: 'Hum a very quiet NG', guide: 'Make the “ng” sound at the end of “sing” on an easy pitch. Keep your jaw loose and notice any light buzzing near your nose. The soft onset helps you ease into a voiced sound.' },
  ],
}

type Copy = typeof en

const de: Copy = {
  studio: 'Studio', progress: 'Routine', palette: 'Farbpalette', light: 'Heller Modus', dark: 'Dunkler Modus',
  palettes: { berry: 'Berry', sky: 'Sky', peach: 'Peach', mint: 'Mint' },
  audioSettings: 'Audio-Einstellungen', tapMic: 'Tippen zum Starten', muteMic: 'Mikrofon stummschalten', unmuteMic: 'Mikrofon einschalten',
  zoom: 'Tonhöhenbereich', zooms: { auto: 'Auto', full: 'Voll', detail: 'Detail' },
  sustain: 'Halten', instruments: { warmPiano: 'Warmes Klavier', softPad: 'Weiches Pad', organ: 'Flötenorgel', sine: 'Sinus' },
  filters: { nlms: 'Smarter Referenzfilter', aec: 'Geräte-AEC', off: 'Aus / Rohsignal' },
  referenceFilter: 'Referenzfilter', recordTime: time => 'Aufnahme stoppen · ' + time,
  referenceVolume: 'Referenzlautstärke', percent: n => n + ' %',
  today: 'Dein Tagesverlauf', vocalRange: 'Stimmumfang', voicedTime: 'Gesangszeit', daysPracticed: 'Übungstage',
  heldNotes: 'Stabilste und längste Töne', history: 'Übungsverlauf',
  averageError: cents => 'Mittlere Abweichung ' + cents + ' ct',
  rangeLow: 'Tiefster Ton', rangeHigh: 'Höchster Ton', headVoice: 'Kopfstimme',
  noRecordings: 'Deine Aufnahmen aus dem Studio erscheinen hier.',
  app: 'Learn2Sing', nav: 'Übungsbereiche', language: 'Sprache', notation: 'Notenschreibweise',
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
  audioFailed: 'Der Referenzton konnte nicht gestartet werden.', recordingFailed: 'Es wurde kein nutzbares Audio aufgenommen. Versuche es erneut.',
  storageFailed: 'Der Browserspeicher ist nicht verfügbar oder voll.', clipSaved: 'Clip gespeichert.', clipLabel: 'Clip-Name', saveLabel: 'Name speichern',
  trainer: 'Trainer', studioMode: 'Studio-Modus', exercise: 'Übung', volume: 'Lautstärke', scale: 'Skala',
  scales: { off: 'Aus', major: 'Dur', minor: 'Moll', pentatonic: 'Pentatonik' },
  scaleOption: (root, scale) => 'Skala · ' + (root ? root + ' ' : '') + scale,
  trainerModes: { wandern: 'Sanftes Wandern', spruenge: 'Freie Sprünge', tonleiter: 'Tonleiter' },
  replay: 'Zielton wiederholen', skip: 'Ton überspringen', targetNote: 'Zielton', listen: 'Hör zu …',
  holdProgress: 'Haltedauer des Zieltons', holdTime: 'Haltedauer', pitchMatch: 'Tonvergleich',
  octaveAware: 'Jede Oktave', exactPitch: 'Exakte Oktave', rootNote: 'Grundton', trainerOptions: 'Trainer-Einstellungen',
  transition: 'Übergang', smoothTransition: 'Weicher Übergang', directTransition: 'Direkter Sprung',
  trackedRange: 'Zuletzt erfassten Stimmumfang nutzen', noScaleNotes: 'Wähle einen Bereich mit mindestens einem Ton dieser Skala.',
  warmup: 'Aufwärm-Checkliste', resetWarmup: 'Checkliste zurücksetzen',
  warmupItems: [
    { title: 'Haltung & Schultern lösen', guide: 'Stell dich mit lockeren Knien hin und lass die Arme hängen. Kreise sanft mit den Schultern und lass sie sinken. Spür dein Gewicht auf den Füßen und die Weite am Nacken, damit der Oberkörper beweglich bleibt.' },
    { title: 'Flanken-Atmung (ohne Schulterheben)', guide: 'Leg die Hände an die unteren Rippen und atme sanft ein. Spür, wie sich die Rippen seitlich weiten, während die Schultern locker bleiben. Atme auf einem leisen „s“ aus, um einen gleichmäßigen Luftstrom zu üben.' },
    { title: 'Kiefer & Gesicht weich machen', guide: 'Massiere die Wangen am Kiefergelenk und lass den Kiefer etwas aufgehen. Spür den Raum zwischen den Zähnen und die lockeren Lippen, damit sich Kiefer und Lippen beim Singen frei bewegen können.' },
    { title: 'Zunge & Rachen öffnen (Gähn-Seufzer)', guide: 'Deute ein kleines Gähnen an und lass daraus einen sanften Seufzer werden. Die Zungenspitze ruht hinter den unteren Schneidezähnen. Spür den Raum im Mund und wie der Ton leicht nach unten gleitet.' },
    { title: 'Flüsterleises NG-Summen (Resonanz wecken)', guide: 'Summe das „ng“ aus „singen“ auf bequemer Tonhöhe. Lass den Kiefer locker und achte auf ein leichtes Kribbeln um die Nase. Der sanfte Stimmeinsatz hilft dir, locker in den Klang zu finden.' },
  ],
}

function signed(value: number) {
  return value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0'
}

export function locale(language: Language, notation: Notation) {
  const intl = language === 'de' ? 'de-DE' : 'en-US'
  return {
    t: language === 'de' ? de : en,
    note: (midi: number) => formatNoteName(midi, notation),
    pitchClass: (midi: number) => formatPitchClass(midi, notation),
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
