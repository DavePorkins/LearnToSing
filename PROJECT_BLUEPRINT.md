# LearnToSing — Project Blueprint & Architecture

> **Living Document** — Letztes Update: 2026-12-16
> Ziel: Eine progressive, evidenzbasierte Gesangs-, Gehörbildungs- und Musik-Lernplattform (Perspektive: *Learn to Music*) für **Mobile PWA**, **Desktop** und perspektivisch **Meta Quest VR/Passthrough (WebXR)**.

---

## 1. Vision & Grundprinzipien

1. **Der „Aha-Moment“ (Resonanz & Schwebungs-Lock-In):** Singen lernen beginnt mit dem spürbaren körperlichen und akustischen Einrasten zweier Frequenzen (Verschwinden der Schwebung / *Acoustic Beating*). Visuelles Biofeedback schließt den fehlenden **Ohr-Gehirn-Muskel-Regelkreis** (*Motor-to-Ear Feedback Loop*).
2. **Stufe-0-Einstieg ohne Leistungsdruck:** Gebaut für echte Anfänger, inklusive psychologischer Hemmschwellen-Reduktion und **wohnungs-/WG-tauglichem Leise-Üben** (SOVT: Summen, Strohhalm-Phonation, Lippenflattern).
3. **Agnostische Kern-Architektur:** Eine gemeinsame TypeScript-Engine (Audio/DSP, Übungs-/Curriculum-Engine, Storage-Layer) bedient mehrere austauschbare Oberflächen:
   - **Primär (Phase 0–3):** Responsive 2D Web-App / installierbare PWA (Mobile-First + Desktop + Quest Browser 2D).
   - **Erweiterung (Phase 4):** Immersive WebXR/Passthrough-Ansicht (leichtgewichtiges Three.js/WebGL2-Spatial-Panel + Hand-Tracking / Tabletop-Klavier) und Meta Quest TWA.
4. **Local-First & Privacy-Friendly:** Kein Login-Zwang zum Start. Aufnahmen, Einstellungen und Fortschritt bleiben lokal im Browser (IndexedDB / OPFS) mit Export/Import; optionaler Cloud-Sync (Firebase Auth + Firestore + Cloud Storage) folgt später.
5. **Ehrliche deterministische Analyse:** Wir messen und visualisieren das, was auf normalen Consumer-/Headset-Mikrofonen physikalisch sauber bestimmbar ist (Pitch, Cents, Oktav-Bezug, Obertöne/Spektrogramm, Vibrato, Stabilität, Haltedauer) — und kommunizieren ehrlich die Grenzen (z. B. echte Nasalance oder Larynx-Mechanismen/EGG).

---

## 2. Tech-Stack & Entscheidungen

| Bereich | Entscheidung | Begründung |
| :--- | :--- | :--- |
| **Build & Sprache** | **Vite 7 + TypeScript (strict)** | Bewährt aus `SharperSplats`, schnelles HMR, saubere static `dist/`-Ausgabe, ideal für AudioWorklet & PWA. |
| **UI-Framework** | **React 19 + modulares CSS (Design-Tokens, `100dvh`, Safe-Area-Insets, ≥44px Touch-Targets)** | Wartbare State- & Tab-Architektur für Curriculum, Timer, Journal und Live-Dock bei kleinem Bundle. |
| **Audio & DSP** | **Web Audio API + `AudioWorklet` + Canvas 2D** | Echtzeit-Pitch-Erkennung (**McLeod Pitch Method / MPM** mit YIN-Benchmark), FFT-Spektrogramm, eigener Synth (Sinus, Oberton-Drone, E-Piano). |
| **Speicher** | **IndexedDB** (+ OPFS bei großen Bibliotheken), `MediaRecorder` (`audio/webm;codecs=opus` mit `audio/mp4` Fallback) | ~0,36–0,48 MB/Min. in Opus; funktioniert offline auf Desktop, Mobile & Quest. |
| **Sprachen & Notation** | **DE / EN umschaltbar**, Notation wählbar: **International (`C D E F G A B`)** (Default) vs. **Deutsch (`C D E F G A H`)** | Ermöglicht gemischte DE/EN-Lerninhalte ohne Notationsverwirrung. |
| **Hosting & VCS** | **Privates GitHub-Repo + Firebase Hosting** | Eigene HTTPS-Origin, frei wählbare URL, perfekter Platz für `/.well-known/assetlinks.json` (Meta Quest TWA) und nahtlose spätere Firestore-/Auth-Erweiterung. |

---

## 3. System-Architektur (Kern vs. Oberflächen)

```text
src/
├── audio/                  # Agnostische Audio- & DSP-Engine (UI-frei)
│   ├── audioEngine.ts      # AudioContext-Lifecycle, Mic-Stream, Routing, Interruptions
│   ├── worklets/           # Allocation-freie AudioWorklet-Prozessoren (MPM Pitch, Ringbuffer, später NLMS-AEC)
│   ├── pitchMath.ts        # Hz <-> MIDI <-> Note/Cents, Oktav-Äquivalenz, DE/INT-Notation
│   ├── synth.ts            # Sinus, Warm-Additive-Drone, E-Piano mit sauberen Hüllkurven
│   ├── recorder.ts         # Explizite Clip-Aufnahme, Bookmarks, 5s-PCM-Ringbuffer ("Letzte 5s retten")
│   └── calibration.ts      # 10s-Mikrofon-Check (Zimmerrauschen, Summen, Gain, Soft-Gate)
├── curriculum/             # Didaktik- & Übungs-Engine (UI-frei, datengetrieben)
│   ├── catalog.ts          # Versionierte Übungsdefinitionen (Stufen 0–7, Entspannung, SOVT, Pitch)
│   └── evaluator.ts        # Deterministische Auswertung (Toleranzen, Oktav-Politik, Stabilität)
├── storage/                # Local-First Repository-Interface (austauschbar gegen Firebase Sync)
│   ├── db.ts               # IndexedDB für Clips, Bookmarks, Settings, Progress
│   └── exportImport.ts     # Backup/Restore als JSON/Blob-Archiv
├── i18n/                   # DE / EN Texte & Musik-Notations-Formatierung
└── ui/                     # Responsive 2D PWA Shell (Desktop + Mobile + Quest 2D)
    ├── layout/             # AppShell, Navigation, permanentes Live-Stimm-Dock
    ├── visualizers/        # Canvas-2D Pitch-Roll, Schwebungs-/Resonanz-Meter, Spektrogramm
    ├── components/         # Touch-Klavier, Mic-Check-Modal, Timer, Clip-Player
    └── views/              # Heute/Start, Aufwärmen, Training, Labor/Klavier, Journal
```

---

## 4. Audio-Pipeline, Filter-Fallen & Referenzton-Trennung

### Browser-Mikrofon-Fallen („Tripwires“)
Standardmäßig aktivieren Browser bei `getUserMedia` Sprach-Filter, die beim Singen schaden:
- `echoCancellation: true` → verfärbt Stimme bei gleichzeitigem Klang.
- `noiseSuppression: true` → unterdrückt leises, stabiles Summen als vermeintliches Hintergrundrauschen.
- `autoGainControl: true` → pumpt in Pausen das Raumrauschen extrem hoch und verfälscht Dynamik.

**Strategie:**
1. Standardmäßig alle drei auf `false` anfordern, tatsächliche Track-Settings via `track.getSettings()` auslesen und dem Nutzer transparent anzeigen.
2. **Eigener Input-Chain:** Manueller Gain (`-12` bis `+24 dB`), Soft-Gate (Pitch-Erkennung liegt **vor** dem Gate, sodass leises Summen trotzdem gemessen wird!), optionaler behutsamer Auto-Leveler (regelt nur bei klar erkannter Stimme langsam nach, max. `+12 dB`, fällt in Stille zurück) + sanfter Peak-Limiter.
3. **Referenzton-Trennung & Playback-Modi:**
   - **Listen → Sing (Standard für Bluetooth & Lautsprecher):** Erst spielt der Referenzton, nach dem Abklingen startet das Scoring — verhindert zuverlässig, dass die App ihren eigenen Lautsprecher bewertet.
   - **Resonanz-Drone-Modus:** Leiser, obertonreicher Dauerton zum gleichzeitigen Mitsummen und Spüren der Schwebung.
   - **Experimenteller Speaker-AEC-Toggle:** Erlaubt gezieltes Testen von OS-/Hardware-AEC (z. B. auf Handy oder Meta Quest) im Vergleich zum Rohsignal.
   - **Zukünftige DSP-Stufe (Dual-Input NLMS / Referenz-Subtraktion):** Da unsere App das Referenzsignal `r(t)` selbst erzeugt, kann ein Dual-Input-`AudioWorklet` (Input 0: Mikrofon, Input 1: eigener Synth-Ausgang) per adaptivem NLMS-Filter (Inspiriert von `enjoys-in/VoxFront` / `arduino-audio-tools` MDF-AEC) den eigenen Lautsprecheranteil subtrahieren. *Physikalischer Hinweis:* Bei exaktem Einklang (selbe Frequenz) muss die Adaption während Stimmaktivität (Double-Talk-Detector) einfrieren, damit die Stimme nicht mitausgelöscht wird — für Klavierbegleitung & Oktav-Drones ist NLMS dagegen extrem wirkungsvoll.

---

## 5. Übernahme-Matrix aus `SharperSplats`

Audit-Quelle: `C:\Users\Splat\Documents\SharperSplats`

- **Übernehmen (Adopt):** Vite-Static-Build-Struktur, PWA-Manifest (`any maskable` Icons, Apple Touch Icon), versionierter Service Worker mit sauberem Update-Flow, Mobile-Layout-Patterns (`100dvh`, Safe-Area-Insets, ≥44px Touch-Flächen), Click-gesteuerter WebXR-Einstieg.
- **Vereinfachen/Anpassen (Adapt):** 2D-DOM + Canvas 2D statt schwerem Three.js/WebGPU-Splat-Stack; für VR später ein einzelnes leichtes Three.js/WebGL2-Canvas-Panel (`mr-panel`-Muster) + optional Passthrough (`immersive-ar`); IndexedDB-Speicher; Meta-Store-TWA erst nach physischem Quest-Mikrofon-/Audio-Test neu signieren.
- **Weglassen (Skip):** Gaussian-Splat-Renderer, Spark Radix, Python/PyTorch (`ml-sharp`), Companion-Server, Tiefenschätzung, Panorama-Baking, Voxel-Editor, Windows-Launcher.

---

## 6. Phasenplan

- **Phase 0 — Projekt-Setup & Grundgerüst:** Vite + TS + React, PWA-Manifest & Icons, Service Worker, Firebase-Hosting-Config, Git-Repo.
- **Phase 1 — Der erste Magie-Loop (MVP):** Mic-Check & Gain, Mini-Klavier + Sinus/Warm-Drone, Live-Pitch-Stream (AudioWorklet MPM) im permanenten Dock, Oktav-äquivalentes Matching, Resonanz-/Schwebungs-Finder, Listen→Sing-Modus, Aufnahme + „Letzte 5s retten“ + lokales Abspielen (IndexedDB), DE/EN + B/H-Toggle.
- **Phase 2 — Didaktik-Katalog (Stufen 0–3) & Analyse-Labor:** Psychologischer Check-in & Wohnungs-Modus, geführte Muskel-Entspannungs- & SOVT-Routinen mit Timer, Oberton-Spektrogramm, Clip-Bookmarks, Vibrato-/Stabilitäts-Metriken, erste interaktive Musiktheorie-Karten.
- **Phase 3 — Gehörbildung, Register & Sing-Along:** Relative Pitch & Pre-Phonatory Tuning, Intervall-Trainer, Register-/Jodel- & Nasalitäts-Experimente, Public-Domain-Sing-Along (MusicXML/MIDI + Transposition), ggf. YouTube-Karaoke-Overlay.
- **Phase 4 — Immersives VR (WebXR/Passthrough) & Cloud-Sync:** Spatial Panel + WebXR Hand-Tracking / Tabletop-Klavier-Experiment auf Meta Quest, Meta TWA-Packaging, Firebase Auth + Firestore + Cloud Storage Sync.
