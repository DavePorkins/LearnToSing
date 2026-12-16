# LearnToSing — Living Feature & Ideas Catalog

> **Lebendiger Katalog** für Ideen, Features, Forschungsfragen und Ausbaustufen.
> Nutzer und zukünftige KI-Agenten sollen hier neue Wünsche, Erkenntnisse, technische Fallen und Status-Updates direkt ergänzen.
>
> **Status-Legende:** `planned` | `in-progress` | `done` | `experiment` | `backlog`

---

## 1. Kern-Audio & Live-Visualizer (MVP / Phase 1)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `AUD-01` | **Permanenter Live-Pitch-Stream (Dock)** | 1 | `done` | Dauerhaft mitlaufendes Mikrofon-Listening ohne Dauer-Speicherung. Rollende Pitch-Kurve mit Notenname, Oktave, Cent-Anzeige und Ziel-Korridor am unteren Rand. |
| `AUD-02` | **AudioWorklet MPM Pitch-Engine** | 1 | `done` | Allocation-freie McLeod Pitch Method (MPM) im `AudioWorklet`, 10–20 ms Hop, Oktavfehler-Schutz, klare Behandlung von Stille/schwachem Summen. |
| `AUD-03` | **10s Mikrofon-Check & Custom Gain/Gate** | 1 | `done` | `echoCancellation/noiseSuppression/autoGainControl: false` als Standard + Anzeige realer `getSettings()`. Misst Raumrauschen + leises Summen; bietet Gain (-12..+24 dB), Soft-Gate (Pitch vor Gate!) und optionalen behutsamen Auto-Leveler. |
| `AUD-04` | **Eingebautes Klavier & Oberton-Drone** | 1 | `done` | Web-Audio-Synth mit 3 Klangfarben: *Reiner Sinus*, *Warmer Oberton-Drone* (ideal für Schwebungs-Resonanz), *E-Piano*. Spielbar per Touch, Maus & Tastatur. |
| `AUD-05` | **Resonanz- & Schwebungs-Finder** | 1 | `done` | Spezieller Übungsmodus für den „Lock-In-Aha-Moment“: Dauerton + visuelle Annäherung + Oktav-äquivalentes Matching (z. B. A3 auf A4-Referenz). |
| `AUD-06` | **Listen → Sing Modus (Bluetooth/Lautsprecher)** | 1 | `done` | Referenzton spielt zuerst, erst nach Raum-Abklingen misst die App die Stimme – mit 1,6 s Referenz, 0,5 s Abklingpause und einem anschließenden Auswertungsfenster. |
| `AUD-07` | **Aufnahme, Playback & „Letzte 5s retten“** | 1 | `done` | Expliziter Record-Button (WebM/Opus → Ogg/Opus → MP4 → Mono-WAV in IndexedDB) + 5-Sekunden-RAM-Ringbuffer vor dem Gate (~0,96 MB bei 48 kHz) zum nachträglichen Sichern gelungener Momente. Solange der Puffer noch nicht gefüllt ist, wird der verfügbare Abschnitt gespeichert. |
| `AUD-08` | **Referenzton-Filterung (Speaker-AEC & NLMS)** | 2–3 | `experiment` | (a) Experimenteller OS-/Browser-AEC-Toggle in Phase 1 umgesetzt; (b) Dual-Input-`AudioWorklet` mit adaptivem NLMS-Filter (Referenz-Subtraktion) + Double-Talk-Guard, um abgespielte Klaviertöne/Begleitung live aus dem Mikrofon zu filtern. |

---

## 2. Analyse-Labor & Stimm-Visualisierung (Phase 2)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `ANA-01` | **Echtzeit-Oberton-Spektrogramm** | 2 | `planned` | Logarithmische Frequenz-/Noten-Achse mit markierten Harmonischen (`1×F0, 2×F0, 3×F0…`) nach Vorbild *VoceVista*. |
| `ANA-02` | **Clip-Bookmarks & Sequenz-Looping** | 2 | `planned` | Während/nach einer Aufnahme einzelne Stellen oder Einzeltöne markieren und im A-B-Loop direkt wieder anhören. |
| `ANA-03` | **Vibrato-, Stabilitäts- & Haltedauer-Metriken** | 2 | `planned` | Vibrato-Rate (Hz) & Auslenkung (± Cents), Drift (ct/s), Onset-Genauigkeit und stabile Haltedauer (Atem-Proxy). |
| `ANA-04` | **Stimmumfang-Finder & Verlauf** | 2 | `planned` | Sanfter Range-Test (tiefster/höchster bequemer Ton) zur automatischen Anpassung aller Übungen an die eigene Stimme. |
| `ANA-05` | **Register- & Nasalitäts-A/B-Labor** | 3 | `backlog` | Kein Fake-Auto-Labeling (EGG/Nasalance-Grenzen beachten!), stattdessen visuelle Sprung-/Spektrum-Anzeige + A/B-Hörvergleich & eigene Notizen. |

---

## 3. Didaktik, Psychologie & Musiktheorie (Phase 1–3)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `DID-00` | **Aufwärmen-Starter (Stufen 0–2)** | 1 | `done` | Lautstärke-Kurzcheck und geführte Timer für Box-Atmung, Kiefer/Gesicht, NG-Summen und Strohhalm-Sirenen. |
| `DID-01` | **Pre-Session Check-in & Wohnungs-Modus** | 2 | `planned` | Kurzer psychologischer & körperlicher Check; Lautstärke-Filter (*Flüster/SOVT*, *Wohnung*, *Frei*). |
| `DID-02` | **Körper- & Muskel-Relaxations-Routinen** | 2 | `planned` | Geführte Kurz-Checks mit Timer nach Partie: Ganzkörper, Brustkorb/Atmung, Kiefer, Gesicht, Zunge/Mund. |
| `DID-03` | **SOVT-Einstiegs-Workouts (Stufe 2)** | 2 | `planned` | NG-Summen, Strohhalm-Phonation, Lippenflattern, stimmhafte Frikative — ideal bei Schüchternheit & dünnen Wänden. |
| `DID-04` | **Pitch-Wiggle („Absichtlich daneben“)** | 2 | `planned` | Geführte Übung zum körperlichen Kartieren von *zu tief*, *zu hoch* und *genau richtig*. |
| `DID-05` | **Parallele Mini-Musiktheorie** | 2–3 | `planned` | Kompakte, interaktive Karten direkt bei den Übungen: Hz/Oktaven, Cents, B-vs.-H-Geschichte, Intervalle, Tonleitern, Dur/Moll. |
| `DID-06` | **Relative Pitch & Pre-Phonatory Tuning** | 3 | `planned` | Töne treffen ohne direktes Vorspielen (Verzögerungs-Gedächtnis), Intervall-Singen & Gehörbildung. |
| `DID-07` | **Register- & Jodel-Spielplatz (M1 ↔ M2)** | 3 | `backlog` | Spielerisches Erkunden von Brust-/Kopfstimme und bewussten Register-Flips. |
| `DID-08` | **Sing-Along / Karaoke (Public Domain + MusicXML)** | 3 | `backlog` | Einfache Lieder (≤ 1 Oktave), frei transponierbar, Tempo-Regler, Guide-Melodie & Pitch-Bewertung. |
| `DID-09` | **YouTube Karaoke Integration** | 3–4 | `backlog` | Einbetten von YouTube-Karaoke-Videos (IFrame API) mit darübergelegtem Live-Pitch-Tracker *(Hinweis: Werbung/YouTube-ToS & Lautsprecher-Bleed berücksichtigen)*. |
| `DID-10` | **Brücke zu *Learn to Music* & Chor-Training** | 4 | `backlog` | Mehrstimmige Kanons gegen eigene Aufnahmen singen (Harmonie-Training), Rhythmus-Übungen, Instrumenten-Bezug. |

---

## 4. Plattform, UX, Internationalisierung & VR (Phase 0–4)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `PLT-01` | **Mobile-First PWA + Offline-Cache + Refresh-Button** | 0–1 | `done` | Installierbar auf Handy & Desktop mit schönem Icon/Emoji, `100dvh`, Safe-Area-Insets, ≥44px Touch-Buttons, Service Worker + kompakter `↻` Refresh-/Update-Button oben rechts (inkl. `SKIP_WAITING`-Trigger). |
| `PLT-02` | **DE/EN-Sprachmodus & B/H-Notations-Toggle** | 1 | `done` | Umschaltbare Sprache (Deutsch / Englisch) und unabhängiger Toggle für Notation (`International: B` vs. `Deutsch: H`). |
| `PLT-03` | **Firebase-Hosting-Konfiguration + lokaler Metadatenexport** | 0–1 | `done` | Statische Hosting-Konfiguration mit SPA-Rewrite und Cache-Headern. Vormerkung für später: Import und vollständiges Backup mit Audio. Im MVP gibt es JSON-Metadatenexport und einzelne Audio-Downloads. |
| `PLT-04` | **Firebase Auth + Firestore + Cloud Storage Sync** | 4 | `backlog` | Optionaler Login & Geräte-Sync (Handy ↔ Desktop ↔ Quest) für Fortschritt, Bookmarks und ausgewählte Opus-Aufnahmen. |
| `VR-01` | **Quest Browser 2D-Kompatibilität** | 1 | `planned` | Früh testen, ob Mikrofon-Freigabe, Open-Ear-Lautsprecher und Pitch-Dock im Meta Quest Browser sauber funktionieren. |
| `VR-02` | **Immersive WebXR / Passthrough Ansicht** | 4 | `backlog` | Leichtes Three.js/WebGL2-Spatial-Panel (übernommen aus `SharperSplats/mr-lab`), visuelle Audio-Welten/Resonanz-Partikel im Raum, stehend üben. |
| `VR-03` | **VR Hand-Tracking & Tabletop-Klavier (Passthrough)** | 4 | `experiment` | Virtuelles Klavier über WebXR Hand-Tracking direkt auf die reale Schreibtischfläche (Plane/Anchor) projizieren, inspiriert von Metas Tabletop-Tastatur *(direktes Reskinnen der OS-Systemtastatur ist aus WebXR nicht möglich, aber eine eigene Passthrough-Tisch-Klaviatur mit Fingerspitzen-Kollision schon!)*. |
| `VR-04` | **Meta Quest Store TWA Packaging** | 4 | `backlog` | Übernahme des schlanken `meta-store-pwa`-Wrappers aus `SharperSplats` inkl. `/.well-known/assetlinks.json` auf Firebase Hosting. |

---

## 5. Bekannte technische Stolpersteine („Tripwires“)

1. **Browser-Sprachfilter:** `echoCancellation`, `noiseSuppression` und `autoGainControl` verfälschen Gesang und verschlucken leises Summen → standardmäßig `false` anfordern und reale Werte anzeigen.
2. **Bluetooth-Latenz & Profil-Wechsel:** Bei Bluetooth-Headsets mit aktivem Mikrofon schaltet das OS oft auf das dumpfe HFP/Hands-Free-Profil um; Bluetooth-Lautsprecher haben 100–300 ms schwankende Latenz → `Listen → Sing` als Default, Timing-Scoring nur bei kalibrierter Strecke.
3. **Safari / iOS Audio & Codecs:** `AudioContext` muss zwingend innerhalb einer echten Nutzer-Geste (`click`/`touchstart`) gestartet/resumed werden; `MediaRecorder` braucht `isTypeSupported()`-Fallback (`audio/webm;codecs=opus` → `audio/mp4`).
4. **Quest WebXR & Mikrofon:** `getUserMedia`-Berechtigung *vor* `requestSession('immersive-vr' / 'immersive-ar')` anfordern; kein `auto`-VR ohne Nutzer-Aktivierung im regulären Browser-Tab.
5. **AudioWorklet-Budget:** Bei 48 kHz dauert ein 128-Sample-Render-Quantum nur ~2,67 ms → `process()` muss frei von dynamischen Allokationen sein; schwere FFTs/Encoding gehören in normale Worker oder den Main-Thread-Frame-Loop.

6. **Offline-AudioWorklet:** Vite erzeugt ein eigenes, gehashtes Worklet-Bundle. Der Service Worker muss es mit dem App-Shell precachen. Neue Worker warten bis zum Schließen alter App-Tabs, damit laufende Übungen und Aufnahmen nicht durch den Wechsel unterbrochen werden.
