# Learn2Sing — Agenten-Spezifikation für Welle v2.2 & v2.3

> Diese Spezifikation zerlegt die offenen Erkenntnisse aus dem Praxistest (16.12.2026) in **3 eigenständige, sauber abgegrenzte Arbeitspakete**, die gezielt an **Codex C1** (bevorzugt, da größeres Restkontingent) oder **Codex C2** vergeben werden können.
> Jedes Paket muss `AGENTS.md` einhalten (`src/audio/`, `src/curriculum/`, `src/storage/` strikt ohne React/DOM; `npm run typecheck`, `npm test`, `npm run build` grün).

---

## Arbeitspaket WP-1 — Audio-, NLMS- & Tracking-Präzision *(Höchste Priorität)*

**Ziel:** Den entdeckten Kopfhörer-Phantom-Ton-Bug (`nlms.ts`) und Oktav-Sprünge beheben, ehrliche `Routine`-Statistiken garantieren, Handy-Komfort (Wake Lock, Auto-Reconnect, Gerätewahl) ergänzen und Synth-Knacksen beseitigen.

### Konkrete Aufgaben
1. **NLMS-Phantom-Ton-Bug & Filter-Default fixen (`src/audio/nlms.ts`, `src/audio/worklets/pitchWorklet.ts`, `src/storage/db.ts`):**
   - **Root Cause beheben:** `ReferenceCanceller` darf niemals mehr Energie subtrahieren als im Mikrofon vorhanden ist (`|prediction|` strikt begrenzen; `bestGain` realistisch auf `[-1.1, 1.1]` statt `[-4, 4]` klemmen; Korrelation nur bei echtem Echo-Einsatz / nicht-periodischem Transient oder nur wenn `micPower` tatsächlich signifikant über Grundrauschen liegt und mit Referenz-Onset zeitlich korreliert).
   - **Neuer klarer Audio-Routing-Default:** In `defaultMicOptions` **`referenceFilter: 'off'`** als sauberen Standard für Kopfhörer/präzises Roh-Tracking anbieten ODER eine klare 1-Tipp-Wahl **Kopfhörer (`off`) | Handy-Lautsprecher (`aec`) | Experimentell (`nlms`)** — damit Kopfhörer-Nutzer niemals unter Phantom-Tönen leiden!
   - **Unit-Test ergänzen (`tests/nlms.test.ts`):**
     - *Kopfhörer-Test (Zero-Echo + Gesang auf selbem Ton G3):* Wenn `mic` nur Stimme auf `G3` enthält (kein verzögertes Echo), darf `ReferenceCanceller` weder die Stimme auslöschen noch beim Aus-/Einschalten Oktav-Sprünge erzeugen!
     - *Stille + Referenzton (`mic = 0`, `ref = G3`):* Ausgang bleibt strikt `0` (kein Phantom-Ton!).
2. **Ehrliche `Routine`-Statistiken (`src/storage/progress.ts`, `src/ui/useStudio.ts`):**
   - **Range-Spike-Schutz:** `minMidi` und `maxMidi` erst nach einer stabilen Haltedauer von mindestens **250 ms** auf diesem Halbton in den Tages-Umfang aufnehmen (verhindert einzelne Ausreißer wie `F6`).
   - **Kein Synth-Bleed in Stats:** Solange der eigene Synth aktiv spielt und kein expliziter Kopfhörer-Modus (`referenceFilter === 'off'`) aktiv ist, Frames innerhalb `±35 Cents` um den gespielten Referenzton nicht als eigene „gehaltene Note“ gutschreiben.
3. **Knackfreier Synth & Oktav-Mitnahme (`src/audio/synth.ts`, `src/ui/PianoBar.tsx`):**
   - Attack-/Release-Hüllkurven minimal weicher machen (`>= 20 ms`, keine Sprünge auf Gain-Parametern), um kurzes Knistern/Knacksen auf Android-Handys zu vermeiden.
   - Wenn eine Klaviertaste gehalten/sustained ist (z. B. `G3`) und der Nutzer auf eine andere Oktave (`2 / 3 / 4 / 5`) tippt, die Taste **gehalten lassen** und sauber auf dieselbe Note in der neuen Oktave (`G2` / `G4`) umschalten!
4. **Handy-Alltagstauglichkeit (`src/audio/audioEngine.ts`, `src/ui/useStudio.ts`, `src/ui/MicCheck.tsx`):**
   - **Screen Wake Lock:** `navigator.wakeLock?.request('screen')` aktiv halten, solange die App im Vordergrund genutzt wird, und nach `visibilitychange` automatisch neu anfordern.
   - **Mikrofon Auto-Reconnect:** Wenn der Nutzer aus dem Multitasking zurückkehrt (`!document.hidden`) und das Mikrofon vorher aktiv war, automatisch wieder verbinden (ohne neues „Tippen zum Starten“, sofern der Browser es erlaubt — sonst dezenter Fallback).
   - **Mikrofon- & (best-effort) Lautsprecher-Auswahl:** In `⚙` Audio-Einstellungen `enumerateDevices()` nach Berechtigung anzeigen (`deviceId` an `getUserMedia` übergeben; `setSinkId` nur anzeigen, wenn vom Browser unterstützt), damit man leicht zwischen Handy-Mikrofon und Bluetooth-Headset wechseln kann.

---

## Arbeitspaket WP-2 — Studio Laser-Canvas, Null-Scroll-UI & Wolkiges Pastell-Design

**Ziel:** Maximale vertikale Höhe für das Pitch-Canvas auf jedem Handy (0 % Scrollen), ruhige „Laserpointer“-Ästhetik, kompakteres Studio-Deck, Trainer-Dauerton und ein sauberes Android-App-Icon ohne Rand.

### Konkrete Aufgaben
1. **Laser-Pointer Pitch-Canvas & Smarter Auto-Zoom (`src/ui/PitchCanvas.tsx`):**
   - **`Detail`-Button entfernen:** Nur noch **`Auto`** und **`Voll`**.
   - **Intelligentes `Auto`-Zoom:** Zoomt sanft und tief rein (ca. 10–14 Halbtöne Fenster), sobald ein Ton gehalten oder ein Zielton angesteuert wird; zoomt kurz sanft auf, wenn ein neuer Zielton außerhalb liegt, und zeigt mehr Zwischen-Notenmarkierungen (auch ohne ständiges Wiederholen der Oktavzahl auf jeder Linie — z. B. `C3`, `D`, `E`, `F`, `G`, `A`, `B`, `C4`).
   - **Laser-Ästhetik statt blasser Transparenz:** Leuchtender Laserpointer-Punkt an der Spitze + geschmeidiger, deckender Farbverlauf-Trail mit leichtem Glätten der Pitch-Animation (keine harten Abstürze nach unten, kein nervöses Flimmern beim Reden).
   - **Scroll-Geschwindigkeit:** Kleiner kompakter Umschalter im Canvas (`0.5×` / `1×` / `1.5×` bzw. Langsam/Normal/Schnell).
2. **Null-Scroll-Layout & Kompaktes Studio-Deck (`src/ui/styles.css`, `src/ui/Studio.tsx`, `src/ui/PianoBar.tsx`, `src/ui/Trainer.tsx`):**
   - Studio-View passt **strikt ohne vertikales Scrollen in `100dvh`** (auch mit mobiler Browser-URL-Leiste) — maximiert die vertikale Höhe des Canvas (wichtig für `Voll`-Ansicht!).
   - **Aufnahme-Button bleibt an einem festen Platz:** Kein Wegspringen mehr in die Kopfzeile — ein einziger runder Record/Stopp-Toggle-Button bleibt konstant an seiner Position im Canvas (zeigt kompakt die Zeit neben sich, solange aufgenommen wird).
   - **Keine hässlichen Pop-Up-Banner mehr:** `Clip gespeichert`- und `Mikrofon gemutet`-Toast-Banner entfernen; stattdessen dezentes, kurzes visuelles Feedback direkt am Button/Icon (z. B. kurzes Häkchen/Aufleuchten).
   - **Kompakteres Piano- & Trainer-Deck:**
     - Kleiner, schlanker Umschalter `Klavier | Trainer`, eng aneinanderliegende Oktav-Tasten (`2 3 4 5` als ein kompaktes Segment statt 4 einzelner Kreise), **Lautsprecher-Icon mit One-Tap-Mute** (deutlich sichtbar durchgestrichen/abgedimmt, wenn gemutet) direkt am Volume-Slider.
     - **Trainer aufräumen:** Optionaler **Dauerton / Sustain**-Toggle im Trainer (damit der Zielton durchgehend klingen kann, während man ihn sucht!). Umfangs-Grenzen (`Tiefster / Höchster Ton`) & Oktav-Regel aus dem Trainer-Deck in die globalen `⚙`-Einstellungen verschieben, damit der Trainer super flach und ruhig bleibt.
3. **Pastell-Icon, Wolkige Theme-Vorschau & Auto-Helligkeit (`public/icon.*`, `src/ui/themes.ts`, `src/ui/App.tsx`):**
   - **Android `maskable` App-Icon ohne Cutout-Rand:** Weicher, pastellig-wolkiger Vollflächen-Farbverlauf bis ganz an die Bildkante (`0 px` Rand, kein eigener abgerundeter Kasten im PNG!), Symbol sauber in der inneren 60-%-Safe-Zone.
   - **Dynamisches In-App-Logo:** Das Logo oben links neben `Learn2Sing` als Inline-SVG mit CSS-Variablen, das live die Farben der gewählten Palette (`Berry/Sky/Peach/Mint` + `Light/Dark`) annimmt!
   - **Wolkige Theme-Vorschau:** Den harten CD-artigen `conic-gradient`-Kreis durch weiche überlappende `radial-gradient`-Pastellwolken ersetzen, die die echten Theme-Farben harmonisch repräsentieren.
   - **3-Stufen-Helligkeit (`Auto | Hell | Dunkel`):** Folgt im `Auto`-Modus dem System-Theme / der Tageszeit (`prefers-color-scheme` + Uhrzeit-Fallback).

---

## Arbeitspaket WP-3 — Offenheit, Glossar & Agent-Handoff *(Welle B / v2.3)*

**Ziel:** Learn2Sing teilbar, lehrreich und transparent machen (gemäß `MANIFESTO_NOTES.md`).

### Konkrete Aufgaben
1. **Info- & Manifest-Dialog (`i`-Icon in der Kopfzeile):**
   - Bescheidenes Open-Source-Manifest („Baseline zum Forken & mit dem eigenen KI-Agenten weiterbauen“), transparentes **`BuiltWithAI`**-Badge, klares **Privacy-First-Versprechen** („Deine Stimme verlässt niemals dein Gerät“), kurzer **Prompt-Injection-/Sicherheitshinweis** und optionaler **Tip-Jar**-Link-Slot.
2. **Sicherer „Agent-Handoff“-Export:**
   - Ein-Klick-Export eines **rein numerischen, strikt schema-validierten JSON-Profils** (Übungsminuten, Tages-Umfang, stabilste Noten — **keine Freitextfelder**, dadurch immun gegen Prompt-Injection!) inkl. kurzem Kopier-Text, den jeder Nutzer seinem eigenen KI-Assistenten geben kann.
3. **Eingebautes Gesangs-Glossar (Wörterbuch):**
   - Kompaktes, such-/aufklappbares Nachschlagewerk (z. B. im `Routine`- oder `i`-Bereich) für die wichtigsten Fachbegriffe: *Vocal Fry (M0)*, *Bruststimme (M1)*, *Kopfstimme (M2)*, *Pfeifregister (M3)*, *Mix / Passaggio*, *Schwebung (Beating)*, *Oktave*, *Cents*, *Tonleiter (Dur/Moll/Pentatonik)*, *SOVT*, *Obertöne*.
4. **Routine-Statistik erweitern:**
   - Zählen, an wie vielen Tagen die Aufwärm-Checkliste abgeschlossen wurde.

---

## Zukunfts-Forschung: Voice-Analysis-Moonshot (`v3+` — WASM / ONNX)

> Was lässt sich rein per Software aus einem Smartphone-Mikrofon maximal extrahieren, ohne Server-Anbindung?
- **Neurales Echtzeit-Pitch-Tracking (`SwiftF0` via `onnxruntime-web` / WASM):** < 100k Parameter, extrem robust gegen Raumgeräusche, Stuhlknarzen, schwache Grundtöne und Oktavfehler.
- **Vocal Fry (M0) Erkennung:** Zeitbereichs-Analyse auf unregelmäßige tief-frequente Glottis-Pulse (20–70 Hz), statt MPM unter 64 Hz abstürzen zu lassen.
- **Klangfarben- & Stimmqualitäts-Diagnostik (lokal in WASM/FFT):**
  - **HNR (Harmonics-to-Noise Ratio):** Misst Klangklarheit vs. Hauchigkeit/Heiserkeit.
  - **Spectral Tilt:** Misst warm/dunkel vs. hell/scharf/gedrückt (hilfreicher indirekter Indikator für Registerfarbe & Stimm-Anstrengung).
  - **Formanten (F1, F2, F3):** Zeigt Vokal-Formung und Resonanzraum-Anpassung live im Spektrum.
- **Bekannte Android-Grenzen:** Bei Bluetooth-Headsets mit aktivem Mikrofon erzwingt Android systemweit das Mono-HFP-Profil (8–16 kHz); `setSinkId` ist auf Android Chrome nur eingeschränkt/best-effort verfügbar.
