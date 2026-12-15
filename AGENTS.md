# AGENTS.md — Arbeitsregeln für LearnToSing

Dieses Dokument richtet sich an alle KI-Agenten (Antigravity, Codex C2/C1 usw.), die an **LearnToSing** arbeiten.

## 1. Projektkontext & Pflichtlektüre
Lies vor größeren Änderungen kurz die lebenden Referenzdokumente:
- `PROJECT_BLUEPRINT.md` — Architektur, Tech-Stack, Audio-Pipeline, Phasenplan
- `CURRICULUM.md` — Evidenzbasierte Gesangspädagogik (Stufen 0–7)
- `FEATURE_CATALOG.md` — Lebendiger Katalog aller Features, Ideen, Status & Stolpersteine

Aktualisiere bei abgeschlossenen Features oder neu entdeckten Erkenntnissen/Tripwires den Status in `FEATURE_CATALOG.md`.

## 2. Architektur-Grenzen (Strikt einhalten)
- **Engine UI-frei halten:** Code unter `src/audio/`, `src/curriculum/` und `src/storage/` darf **keine React- oder DOM-Abhängigkeiten** importieren (Ausnahme: Web Audio / IndexedDB / MediaRecorder Standard-APIs). So bleibt die spätere WebXR-/VR-Shell sauber anbindbar.
- **Mobile-First & Touch-fähig:** Layout nutzt `100dvh`, respektiert Safe-Area-Insets (`env(safe-area-inset-*)`), und alle interaktiven Bedienelemente haben mindestens `44×44 px` Touch-Fläche.
- **Zweisprachigkeit & Notation:** Alle sichtbaren UI-Strings laufen über `src/i18n/` (`de` / `en`). Alle angezeigten Notennamen laufen über die zentrale Formatierfunktion (`international` = `B`, `german` = `H`).

## 3. Audio- & DSP-Sicherheitsregeln
- `getUserMedia` standardmäßig mit `{ audio: { channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }` anfordern — außer der Nutzer aktiviert explizit den experimentellen Speaker-AEC-Modus.
- `AudioContext` niemals automatisch beim Laden starten — immer erst auf explizite User-Geste.
- Live-Mikrofon-Monitoring bleibt standardmäßig **stummgeschaltet** (kein Feedback-Pfeifen!).
- `AudioWorkletProcessor.process()` muss **allokationsfrei** im Dauerbetrieb laufen (vorgegebene `Float32Array`-Ringbuffer wiederverwenden).
- Bei Oktav-äquivalentem Scoring immer klar die **tatsächlich gesungene Note + Oktave** anzeigen und zusätzlich kennzeichnen, wenn eine Oktave tiefer/höher getroffen wurde.
- Ehrlichkeit in der Analyse: Keine Schein-Genauigkeit bei Nasalität oder Brust-/Kopfstimme vorgaukeln.

## 4. Qualität, Tests & Deployment
- TypeScript `strict: true`, keine unterdrückten Typfehler.
- Vor Abschluss eines Tasks immer ausführen:
  - `npm run typecheck` (oder `tsc --noEmit`)
  - `npm test` (Unit-Tests mindestens für Pitch-Mathematik, MPM-Detektor auf synthetischen Sinus-/Oberton-Signalen, Oktav-Matching & Notations-Formatierung)
  - `npm run build`
- Keine unnötigen Schwergewichts-Dependencies. Alles muss als rein statisches `dist/`-Bundle auf **Firebase Hosting** lauffähig sein.
