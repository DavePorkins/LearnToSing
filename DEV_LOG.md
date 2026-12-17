# Learn2Sing — Entwicklungs-Chronik & Entscheidungs-Log (`DEV_LOG.md`)

> Historisches Archiv der Entstehung von **Learn2Sing**: Warum wir welche Schritte gegangen sind, was im echten Praxistest funktioniert hat, was gescheitert ist, und welche technischen Erkenntnisse & offenen Lücken wir dabei entdeckt haben.

---

## Ursprung & Auslöser (15.12.2026)

- **Der Aha-Moment:** Bei gemeinsamen Lockerungs- und Singübungen am Klavier mit einer Freundin erstmals das physikalische **Einrasten (Schwebungs-Lock-In)** zwischen Stimme und Klavierton gespürt — das intensive Gefühl, wenn das „Wabern“ (*Acoustic Beating*) verschwindet und beide Töne verschmelzen.
- **Ausgangslage:** Keine Gesangserfahrung, noch kein sicheres Gehör für „zu hoch / zu tief“, Wohnung/WG-Situation (leises Üben wichtig), Wunsch nach einer eigenen App, die erst das eigene Lernen löst und später als **Open-Source-Baseline (`BuiltWithAI`)** mit anderen geteilt werden kann.
- **Architektur-Vorentscheidung:** Audit des Vorgängerprojekts `SharperSplats` (WebXR/PWA/Meta Quest). Entscheidung: **UI-freie Kern-Engine** (`src/audio`, `src/curriculum`, `src/storage`) + schlanke **Mobile-First PWA** zuerst (gehostet auf **Firebase Hosting**), spätere Erweiterung um WebXR/Passthrough ohne Doppelarbeit.

---

## Phase 0 & 1 — MVP v1 (`46a5820`, `d0de953`, `d0c48af`, `b4efff6` · 16.12.2026)

### Was gebaut wurde
- Vite 7 + React 19 + TypeScript (strict) + Offline-PWA + Service Worker (`sw.template.js` inkl. `↻` Refresh-/Update-Button).
- UI-freie Audio-Engine mit `AudioWorklet` (MPM-Pitch-Detektor), 10s Mic-Check, 3-Klangfarben-Synth, „Resonanz-Finder“ (`Listen → Sing` & `Drone`), scrollbarem Klavier, Timer-Aufwärmen, Aufnahme + „5 s sichern“ in IndexedDB.
- Live-Deployment auf **`https://learn2sing.web.app`** (`learntosing` war global vergeben → `learn2sing` gewählt) + privates GitHub-Repo `DavePorkins/LearnToSing`.

### Was im echten Handy-Test funktioniert hat
- Installation als PWA am Smartphone lief sofort glatt.
- Erstes eigenes Stimm-Erkunden direkt mit dem Live-Tracker: Wohlfühllage `B2/C3`, Umfang ca. `E2` bis `D5/E5` (Kopfstimme runter bis `F3`).

### Was NICHT funktioniert hat (Erkenntnisse)
- **Viel zu kleiner Ausschnitt:** Canvas war hart auf `±3 Halbtöne` geklemmt → man sah seine Stimme kaum.
- **UFO-Test-Flackern & Lücken:** Canvas zeichnete nur bei React-State-Updates (~30 Hz) statt flüssig mit `requestAnimationFrame`; harte Abbrüche bei kurzen Aussetzern.
- **Überladenes UI:** Dunkelgrün/Rosa passte nicht zum Wunsch nach hellen Pastellfarben; doppelte Überschriften, Erklär-Textwände, Seiten-Readout (`Pegel`/`Klarheit`/Cent-Slider), `5 s sichern` und doppelter `Mic-Check` nahmen vertikalen Platz weg.
- **Fehlkonstruierte Trennung von Resonanz-Finder & Klavier:** Der Resonanz-Finder mit `+`/`−`-Knöpfen war umständlich; ein direkt spielbares 1-Oktaven-Klavier unter dem großen Canvas ist viel intuitiver.
- **Trockene Text-Timer beim Aufwärmen:** Reine Countdowns mit „Lass den Kiefer locker“ bringen nichts bei, sondern wirken wie „Just do it“.
- **Lautsprecher-Bleed:** Der gespielte Ton wurde vom Mikrofon aufgenommen und als vermeintlicher Treffer angezeigt.

---

## Redesign v2 (`c2cdc70` · 16.12.2026)

### Was geändert wurde
- **4 kuratierte Pastell-Paletten** (*Berry*, *Sky*, *Peach*, *Mint*) jeweils in Light & Dark (`src/ui/themes.ts`).
- Radikal aufgeräumte 1-Zeilen-Kopfzeile, 3 Tabs (`Studio`, `Verlauf`, `Aufnahmen`), kein Seiten-Readout, kein `5 s sichern`.
- Großes 60/120-Hz-`requestAnimationFrame`-Canvas mit dynamischem Umfang (`Auto` / `Voll` / `Detail`) & Noten-Achse rechts.
- 1-Oktaven-Mobile-Klavier (`C–B/H`) ohne horizontales Scrollen & ohne Text-Selektion + 4 Klangfarben.
- Erster Versuch eines **Dual-Input Delay-Aligned NLMS Referenz-Filters** (`src/audio/nlms.ts`) + passives Tages-Tracking (`src/storage/progress.ts`) + Range-Lauf & Guitar-Hero-Melodiespur.

### Was im Handy-Test funktioniert hat
- Alle 4 Pastell-Paletten (besonders *Berry* in Light & Dark) und das entschlackte Studio-Layout waren ein riesiger Sprung nach vorn.
- Flüssiges 60/120-Hz-Scrolling und dynamischer Umfang fühlten sich direkt viel besser an.

### Was NICHT funktioniert hat (Bugs & Erkenntnisse)
- **Starke Pitch-Spikes (`A2 → A4`):** `minRms: 0.0001` war zu empfindlich für Stuhlknarzen/Sprechen; fehlender Mehrfach-Oktav-Spike-Schutz.
- **IndexedDB-Upgrade-Blockade:** Wechsel von DB v1 → v2 ohne `onblocked`-Schutz blockierte sowohl `Verlauf` als auch `Aufnahmen` (`0 Byte`).
- **Guitar-Hero-Melodiespur zu schnell für Anfänger:** Töne liefen einfach vorbei; ein Anfänger braucht einen geduldigen **„Wartet-auf-mich“-Modus**, der erst weitergeht, wenn man den Ton gefunden hat!
- **Verwirrender „Stimmumfang-Lauf“ & doppeltes Canvas:** Extra-Canvas in Tab 2 warf einen aus dem Studio raus.
- **Synth auf Handy-Lautsprechern viel zu leise** (besonders Sinus & Warmes Piano).
- **Kleine UI-Mängel:** `Bb2` statt `B♭2`, zufällig wirkende `C/E/G/A`-Labels in `Voll`, altes dunkles App-Icon, Steuerrad-artiges `⚙`-Symbol.

---

## Studio-Zentrierung & Bugfix-Release v2.1 (`8184977` · 16.12.2026)

### Was geändert wurde
- Rebranding auf **`Learn2Sing`** + pastelliges Icon, Spektrum-Farbkreis, richtiges Zahnrad-SVG, echte `♯`/`♭`-Symbole.
- **Studio bleibt immer der Kern:** Ein persistentes Canvas oben, unten 1-Tipp-Wechsel zwischen **`Klavier`** (mit neuem **Tonleiter-Overlay** `Dur/Moll/Pentatonik`) und **`Trainer`** (geduldiger **Wait-for-Me-Trainer** mit weichem Glide oder Sprung).
- **Lauter, ausgeglichener Synth** mit Master-Kompressor-Limiter & Glides.
- **Spike-Protector** (`minRms: 0.0012`, 4-Frame-Bestätigung), reparierte IndexedDB (`onblocked`-Recovery) & globale rote Aufnahme-Stopp-Anzeige.
- Tab `Routine`: **Aufwärm-Checkliste mit Aufklapp-Erklärungen** + funktionierender Tages-Verlauf.

### Durchbrüche im echten Handy-Test (16.12.2026 abends)
- **Gesangs-Meilenstein:** Erstmaliges spürbares Wechseln zwischen **Bruststimme (M1)** und **Kopfstimme (M2) auf demselben Ton**!
- **Resonanz-Erlebnis sogar mit In-Ear-Kopfhörern:** Extrem deutliches physisches „Schlottern“ (Schwebung) neben dem Ton und spürbares Einrasten auf dem Ton.
- **`Routine`-Tracking funktioniert jetzt:** 9:21 Min. aktive Gesangszeit sauber erfasst.

### Neu entdeckte Bugs & offene Lücken (Eingang für v2.2!)
1. **KRITISCHER DSP-FUND — Warum sogar In-Ear-Kopfhörer den eigenen `G3`-Ton anzeigten & 2-Oktav-Sprünge entstanden:**
   - Code-Analyse von [src/audio/nlms.ts](file:///C:/Users/Splat/Documents/LearnToSing/src/audio/nlms.ts) zeigte: Bei periodischen Tönen (`G3`) korreliert die eigene Stimme stark mit dem Referenz-Synth. `ReferenceCanceller` hält die Stimme fälschlich für Lautsprecher-Echo, setzt `weights[12]` bis `±4.0` und **subtrahiert eine starke Kopie von `ref` ins saubere Kopfhörer-Mikrofon** → erzeugt einen Phantom-`G3` und löscht beim Wiedereinschalten den Grundton aus (2-Oktav-Sprung!).
   - Zusätzlich schaltet Android bei aktivem Mikrofon Bluetooth-Kopfhörer ins **HFP-Telefonprofil** (8–16 kHz Mono), und ANC/Bone-Conduction-Mikros in In-Ears nehmen teils tiefe Eigen-Frequenzen auf.
2. **Statistiken noch verunreinigt:** Gespielte Synth-Töne und einzelne Kurz-Spikes (wie `F6`) rutschen noch in `Routine` (`minMidi`/`maxMidi` & Haltetöne).
3. **Aufnahme-Button springt weg:** Start-Button unten verschwand und tauchte oben als `Aufnahme beenden` auf; zusätzlich wirkten die Popup-Banner (`Clip gespeichert`, `Mikrofon gemutet`) hässlich.
4. **Vertikaler Platz & Scrollen:** Seite lässt sich am Handy noch leicht scrollen; Piano/Trainer-Deck braucht noch weniger Höhe für maximales Canvas; Oktavwechsel löst gedrückte Taste; Trainer spielt Zielton nur kurz statt optional als Dauerton.
5. **Visualisierung & Ästhetik:** Transparente Zwischensegmente wirken unruhig → Wunsch nach **Laserpointer-Ästhetik** mit weichem Glätten, nur noch `Auto` (tieferes Smart-Zoom beim Annähern) & `Voll` (ohne `Detail`), einstellbarer Scroll-Geschwindigkeit, wolkigem Full-Bleed-Icon ohne Android-Rand, wolkiger Theme-Vorschau (kein CD-Look) & dynamischem In-App-Logo.
6. **Komfort am Handy:** Screen Wake Lock (Bildschirm bleibt an), Auto-Reconnect des Mikrofons nach Multitasking, `Auto / Hell / Dunkel`-Modus, Geräte-Auswahl (Mikrofon/Lautsprecher).
7. **Persönliche Vision & Offenheit:** Manifest 1:1 festgehalten in [MANIFESTO_NOTES.md](file:///C:/Users/Splat/Documents/LearnToSing/MANIFESTO_NOTES.md) — `BuiltWithAI`-Badge, Open-Source-Einladung, Privacy-/Prompt-Injection-Hinweis, sicherer **Agent-Handoff-Export**, Gesangs-Glossar und späterer **WASM-Voice-Analysis-Moonshot** (`SwiftF0`, Vocal Fry M0, HNR, Spectral Tilt, Formanten).

---

## Laser-Canvas, NLMS-Fix & Handy-Komfort v2.2 (`83b3911` · 16.12.2026)

- **Audio & Tracking (Codex C2):** Kopfhörer-Phantom-Ton-Bug in `nlms.ts` gefixt (Default `off`), allocation-freie Live-Timbre-Metriken (`brightness`, `vocalFry`, `stability`), `shiftHeldOctave`, Geräte-Enumeration (`listAudioDevices` / `setSinkId`), 250-ms-Mindesthaltedauer für `minMidi`/`maxMidi` & Synth-Bleed-Ausschluss aus `Routine`-Stats.
- **Studio-UI (Codex C1):** Timbre-reaktiver Laser-Trace, `Auto`/`Voll`-Zoom, Null-Scroll-Studio (62–86 % Canvas-Höhe), fester Record-Toggle, Screen Wake Lock, Auto-Reconnect, wolkige Full-Bleed-Icons, `Auto/Hell/Dunkel` & Live-Debug-Hook (`window.__learn2singDebug`).
- **Live-Browser-Test & Funde:** Gemeinsamer Preview-Browser zeigte klobige 1-Oktaven-Tasten am PC, zu grelles Logo im Dark-Mode, blaues Android-Tap-Highlight, unspulbare 4,6-MB-Aufnahmen, zappeliges Auto-Zoom & fehlendes Klavier im Trainer-Modus.

---

## Aufnahmen-Fix, BPM, Klavier+Trainer vereint & 2-Oktaven-Desktop v2.3 (16.12.2026)

- **Audio & Aufnahmen (Codex C2):** 48 kbps Mono-Opus + WebM-Duration-Header-Patch (`281 KB` statt `4,6 MB` für 46 s + spulbar!), knackfreie `>= 25 ms`-Rampen von **C0 bis B6**, strengere nachhaltige **M0-Vocal-Fry**-Erkennung (keine Sprech-Artefakte mehr).
- **Studio-UI (Codex C1):** `-webkit-tap-highlight-color: transparent`, echte **30–200 BPM-Taktung**, ruhigeres Auto-Zoom + Off-Screen-Zielpfeile (`▲`/`▼`) am Rand, klare **`M0 · Fry`**-Anzeige, **Klavier bleibt im Trainer sichtbar** (Zielnote leuchtet auf der Tastatur + Halte-Fortschritt füllt sich direkt im Canvas), Oktaven **`0–6`** (mit Oktavwechsel auch ohne `Halten`), **2 Oktaven auf Tablet & Desktop (`≥ 720 px`)**, Quick-Mikrofon-Popover direkt am Mikro-Icon & harmonisierte Pastell-Icons.

---

## Stimme-vs.-Synth-Trennung, Ovale UI, QR-Teilen & Open-Source-Reife v2.4 (17.12.2026)

- **Audio-Kern (Codex C2):** Voice-vs.-Synth-Diskriminator (`PitchFrame.isLikelyReference`) verhindert Selbstbewertung im Trainer und falsche Canvas-Linien; paralleler Referenz-Notch isoliert eine leisere Stimme unter dem Lautsprecherton; bestätigtes `M0 · Fry` schaltet MPM sauber auf `0` statt wilder Sprünge; abrupte >14-Halbton-Sprünge verlangen 6 Bestätigungsframes.
- **Studio, Trainer, Teilen & Offenheit (Codex C1):** 1-Tipp-Umschalter `Kopfhörer | Lautsprecher` im Mikro-Popover; schlanke ovale Pill-Buttons; direkte Oktav-Leiste `1–6`, `Hold Note`, Klangfarbe direkt im Studio und 24 kollisionsfreie PC-Tastaturkürzel für beide sichtbaren Oktaven; flüssig lesbares BPM-Grid bis 200 BPM; Trainer standardmäßig mit `Sustain` AN (ohne Replay-Button) + `Eigene Auswahl`-Modus; `DE / EN`-Schrägstrich-Toggle (`B/H` nach `⚙`); Klick auf `Learn2Sing` öffnet lokalen **SVG-QR-Code & Teilen-Dialog**; neues **`i`-Info-Modal** (Manifest, `BuiltWithAI`, Datenschutz & Prompt-Injection-Hinweis, Gesangs-Glossar & rein numerischer **Agent-Handoff-JSON-Export**); sanfteres Pastell-Icon sowie Open-Source-`README.md` & MIT-`LICENSE`.

---

## 1-Zeilen-Studio, D3-Fix, Lautsprecher-Cue & Accountability v2.5 (17.12.2026)

- **Audio & Trainer-Engine (Codex C2):** Ein gemeinsamer Synth-Hold-Kanal zwischen Klavier & Trainer mit 55-ms-Crossfade (behebt die harte D3-Doppelstimmen-Vibration); `playCue()` für sauberes 1,2-s-Referenz-Cue + 450 ms Stille im Lautsprecher-Modus (keine Selbstlösung, kein Stimme-Abschneiden); manuelle Navigation bei Lautsprecher-Dauerton; `previous()` & `skip()` für Trainer-Navigation.
- **Visueller & Layout-Feinschliff (Codex C1):** Auf 390-px-Handys passen alle Klavier-Regler in **eine einzige Zeile** (kompakte Oktav-Insel `‹ 3 ›` mit Quick-Jump-Popover, einheitliches `Hold Note` ohne doppeltes `Dauerton`, kurze Namen `Piano / Pad / Orgel / Sinus`, Lautsprecher + Slider); einheitliche ovale Pillen inkl. Mikrofon-Button; randloses `DE / EN` & ausgeglichene Kopfzeilen-Icons; `200 BPM` direkt als Preset & per Eingabe; inline Tonleiter-Auswahl (`C-Dur` etc.) + `‹`/`›` im Trainer; **148 px** hohe Handy-Klaviertasten bei 0 % Scrollen; Info-Dialog bereinigt um ungelesene Fremdlinks + ehrliche Accountability-Aussage (`DavePorkins`).

---

## Vereintes Studio, `‹ C3 ›`-Kapsel, 200 BPM & Bass-/Höhen-Balance v2.6 (17.12.2026)

- **Vereintes Studio (Codex C1):** Kein `Klavier/Trainer`-Split mehr — nur noch **`Studio` · `Routine` · `Aufnahmen`** mit dauerhaft sichtbarer Trainings-Leiste. Direkte **`Dur | Moll | Pent`**-Buttons aktualisieren Pitch-Grid & Trainer live ab dem zuletzt gespielten Grundton.
- **Kapsel, Audio & Info:** Schmalere **`‹ C3 ›`**-Oktav-Kapsel (`98 px` optisch bei 44-px-Touch-Zielen + `0–6`-Schnellwahl); Standard-Takt **`200 BPM`**; knackfreies Volume-Ramping (`setTargetAtTime`) sowie verstärkte Bass-Obertöne und gezähmte Höhen über alle 4 Instrumente; ehrlicher Kopfhörer-/Lautsprecher-Hinweis im Mikro-Popover; bereinigtes Info-Modal (ohne Tip-Jar, ohne Handle-Nennung) und präziser Pentatonik-Eintrag im Glossar.

---

## Abschluss-Feinschliff & Open-Source-Veröffentlichung v2.6.1 (17.12.2026)

- **Feinschliff:** Großzügigere Einsteiger-Toleranz im Trainer (`±42 Cents` statt `±25 Cents`), inline Umfangs-Wahl (`min – max`) im *Sprünge*-Modus, zentrierte Trainer- & Klavier-Steuerleisten, `Hold` → `Halten` im Deutschen korrigiert, und **1-Tipp-PWA-Update** (`pwaUpdate.ts` wartet sauber auf den installierenden Service Worker + proaktiver Update-Check bei App-Rückkehr).
- **Open-Source-Launch:** Repository `https://github.com/DavePorkins/LearnToSing` mit `README.md` & MIT-`LICENSE` öffentlich geschaltet (persönliches `MANIFESTO_NOTES.md` bleibt lokal in `.gitignore`).
