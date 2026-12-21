# Learn2Sing — Living Feature & Ideas Catalog

> **Lebendiger Katalog** für Ideen, Features, Forschungsfragen und Ausbaustufen.
> Nutzer und zukünftige KI-Agenten sollen hier neue Wünsche, Erkenntnisse, technische Fallen und Status-Updates direkt ergänzen.
>
> **Status-Legende:** `planned` | `in-progress` | `done` | `experiment` | `backlog`

---

## 1. Kern-Audio & Live-Visualizer (MVP / Phase 1)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `AUD-01` | **Persistentes Live-Pitch-Canvas** | 1–2 | `done` | Seit v2.1 teilen sich Klavier und Trainer ein Canvas im Studio. Vollansicht C2–D6, Oktavmarken, Tonleiter-Overlay und Zieltonlinien mit exaktem oder oktaväquivalentem Abgleich. |
| `AUD-02` | **AudioWorklet MPM mit Spike Protector** | 1–2 | `done` | RMS-Schwelle 0,0012 und Bestätigung von Einsätzen und abrupten Sprüngen nach vier Analyse-Frames. Kleine Schritte und fließende Glides werden direkt übernommen. Die Filterung bleibt im laufenden Worklet allokationsfrei. |
| `AUD-03` | **Mikrofon-Schnellzugriff & Kompakte Audio-Einstellungen** | 2.7 | `done` | Das Mikrofonsymbol neben der Aufnahme öffnet rechts Stummschaltung, Kopfhörer-/Lautsprecherauswahl und Mikrofonliste. Der Hinweis erklärt, dass die Lautstärketasten in Chrome auf Android bei aktivem Mikro die Anruflautstärke regeln können. Roh-Audio bleibt der Standard. Smart NLMS ist in den Einstellungen verfügbar. |
| `AUD-04` | **Responsives Klavier C0–B6 & Referenz-Synth** | 2.7 | `done` | Einzeilige Leiste mit einer verbundenen Oktavwahl, 44 px großen Tippflächen, Schnellwahl 0–6 und einer Stummtaste. Die Referenzlautstärke startet standardmäßig bei 0,85, ist in den Einstellungen regelbar und folgt einer Rampe mit 15 ms Zeitkonstante. Ab 720 px sind zwei Oktaven spielbar. Alle vier Klangfarben verstärken die zweite und dritte Harmonische unter C3 und dämpfen hohe Töne ab C4 um bis zu 8,5 dB. |
| `AUD-05` | **Resonanz- & Oktav-Linien direkt im Studio** | 1–2 | `done` | Resonanz-Finder geht vollständig im Studio (Canvas + Klavier) auf: gespielter Klavierton und seine Oktaven werden direkt als feine Linien + Labels im Canvas eingeblendet. |
| `AUD-06` | **Listen → Sing Modus (optional / später für Gehörbildung)** | 3 | `backlog` | In v2 aus dem Haupt-Studio entfernt (Klavier + Referenzfilter übernehmen); bleibt als Baustein für spätere Gehörbildungs-/Blind-Matching-Übungen (`DID-06`). |
| `AUD-07` | **Aufnahme & Wiedergabe (Studio-Qualität)** | 2.13 | `done` | Aufnahme am Canvas starten und in jedem Tab stoppen. Seit v2.13 ist das Soft-Gate standardmäßig aus (`-80 dB`), der Limiter greift erst als reiner Peak-Schutz bei `-1,5 dB`, und Standard-Aufnahmen laufen mit **192 kbit/s Opus** (datensparsam & klar) plus optionalem **Studio-WAV (Verlustfrei)** in `⚙`. Aufnahmen lassen sich abspielen, umbenennen, herunterladen und löschen. |
| `AUD-08` | **Referenzton-Filterung (NLMS Bugfix & Geräte-AEC)** | 2.2 | `in-progress` | Bekannter v2.1-Bug identifiziert: `ReferenceCanceller` konnte bei Kopfhörern auf die eigene Stimme korrelieren und Phantom-Referenztöne/Oktavsprünge erzeugen → Fix + sicherer Kopfhörer-Default in `WP-1`. |
| `AUD-09` | **Pitch-Canvas mit Laser-Spitze, BPM-Raster und ruhigem Auto-Zoom** | 2.7 | `done` | Ein Umschalter neben BPM wechselt zwischen Auto und Voll. Standardwert 200 BPM. Sieben BPM-Presets von 40 bis 200 und Schritt- oder Zahleneingabe von 30 bis 200 BPM. Das sichtbare Zeitfenster bleibt bei 3,4–5,4 Sekunden. Als Referenz erkannte Frames unterbrechen den Stimmverlauf und blenden die Laserspitze aus. |
| `AUD-10` | **Ehrliche Trennung Lautsprecher vs. Stimme in Stats** | 2.2 | `done` | Bei aktivem Referenzfilter werden Messungen nahe der klingenden Synth-Grundfrequenz für die Routine ausgeschlossen. 250-ms-Mindesthaltedauer für `minMidi` und `maxMidi` schützt vor Ausreißern. |
| `AUD-11` | **Mikrofon Auto-Reconnect, Wake Lock & Gerätewahl** | 2.2 | `done` | Wake Lock im Vordergrund, automatischer Mic-Neustart nach Multitasking bei erteilter Berechtigung und Audio-Gerätewahl in `⚙` mit Browser-Unterstützung für die Lautsprecherwahl. Schreibgeschützte Live-Telemetrie über `window.__learn2singDebug`. |
| `AUD-12` | **Studio mit Klavier und Trainer** | 2.7 | `done` | Die Trainer-Zeile gruppiert Übungswahl und Optionen links sowie Start/Stopp und Tonschritte rechts. Dur, Moll und Pent sowie der zuletzt gespielte Klavierton ändern Raster und Übung sofort. Die Oktavwahl aktualisiert auch den Tonleiter-Grundton. Der Hinweis zur Tonauswahl steht direkt über dem Trainer- und Klavierbereich. |
| `AUD-13` | **Gemeinsame Haltestimme für Piano und Trainer** | 2.5 | `done` | Piano und Trainer teilen eine Haltestimme. Bei gleicher Tonhöhe und Klangfarbe läuft der Oszillator bei der Übergabe weiter. Ton- und Klangwechsel blenden weich über, und Oszillatoren stoppen nach der Ausblendung. |
| `AUD-14` | **Lautsprecher-Modus: Resonanz nahe dem Einklang** | 2.9 | `done` | Bis ±22 Cent bleibt die erkannte Tonhöhe sichtbar, wenn H2–H4 und der Mikrofonpegel deutlich über der Referenzmessung liegen und der Referenzton nicht gleitet. Tests decken reine und leicht verzerrte Lautsprecherwiedergabe ab. |
| `AUD-15` | **Live-Musik-Modus (Song-Melodie-Tracking & hohe Empfindlichkeit)** | 2.13 | `done` | Schlank im Mikrofon-Popover konsolidiert: +12 dB Mikrofon-Vorverstärkung (ohne gespeicherten Gain zu verändern), empfindlicheres Regenbogen-Spektrogramm (−88 bis −26 dBFS) und frequenzbasierter `MusicMelodyTracker` (lokale Rauschboden-Subtraktion, Vokal-Formant-Salienz 110–1046 Hz, Oktavschutz, Kontinuitäts-Tracking). Pausiert den Trainer und schließt Song-Frames aus den persönlichen Routine-Statistiken aus. |

---

## 2. Analyse-Labor & Stimm-Visualisierung (Phase 2)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `ANA-01` | **Umschaltbares Stimm-Analyse-Labor (Hell/Dunkel, Spektrum, Obertöne, Formanten)** | 2.9 | `done` | Sechs einzeln zuschaltbare Ebenen im `Analyse`/`Lab`-Menü. Die Einstellungen bleiben gespeichert. Live-Spektrogramm, Hell ↔ Dunkel, Klarheit (HNR/H1–H2), Vibrato (Hz/±ct), Spektrum & Obertöne (32 Bänder/H1–H8) und Vokal-Dreieck (LPC F1/F2) sind standardmäßig aus. |
| `ANA-02` | **Clip-Bookmarks & Sequenz-Looping** | 2 | `planned` | Während/nach einer Aufnahme einzelne Stellen oder Einzeltöne markieren und im A-B-Loop direkt wieder anhören. |
| `ANA-03` | **Vibrato-, Stabilitäts- & Offline-Clip-Evaluator** | 2.8 | `done` | Echtzeit-Vibrato-Erkennung (Rate in Hz, Auslenkung ±ct, Regelmäßigkeit) inkl. vibratofreundlichem Trainer-Halten sowie `analyzePcmClip()` zur späteren Kalibrierung an echten Stimmaufnahmen. |
| `ANA-04` | **Automatisches Stimmumfang- & Tages-Tracking** | 2 | `done` | Routine zeigt Gesangszeit, Tonumfang, Übungstage, Balken für stabile Haltetöne und Tageshistorie. Wechsel zu Routine speichert ausstehende Daten sofort. Bis zu 160 ms zwischen aufeinanderfolgenden Frames zählen für Haltetöne. |
| `ANA-05` | **Register- & Nasalitäts-A/B-Labor** | 3 | `backlog` | Kein Fake-Auto-Labeling (EGG/Nasalance-Grenzen beachten!), stattdessen visuelle Sprung-/Spektrum-Anzeige + A/B-Hörvergleich & eigene Notizen. |
| `ANA-06` | **Voice-Analysis-Moonshot (WASM `SwiftF0`, Vocal Fry M0, HNR, Spectral Tilt, Formanten)** | 3+ | `experiment` | Client-seitiges neuronales Pitch-Tracking (`SwiftF0` via `onnxruntime-web`/WASM) + Vocal-Fry-Pulsdetektor (20–70 Hz) + HNR/Spectral-Tilt/Formanten für maximale Stimm-Analyse rein per Software. |
| `ANA-07` | **Scrollendes Live-Spektrogramm und Vocal-Fry-Spur** | 2.9 | `done` | Farbiges Spektrogramm mit 4096-Punkt-FFT hinter dem MIDI- und BPM-Raster in Auto und Voll. Nur bei sichtbarer, aktiver Ebene werden FFT-Daten abgefragt. Erkannter Vocal Fry bleibt als gestrichelte Spur am unteren Rand sichtbar. Die M0-Markierung liegt unterhalb des Analyse-Docks. |
| `ANA-08` | **Aufnahme im Studio-Spektrogramm öffnen (Scrubben, Zoomen, Loopen)** | 3 | `planned` | Jede Aufnahme aus *Aufnahmen* direkt ins Studio-Spektrogramm laden: interaktiv hin- und herschieben (Scrubbing), rein-/rauszoomen, Stellen markieren/loopen, pausieren und erkannte Töne direkt auf dem Klavier anhören & nachspielen. |
| `ANA-09` | **Offline Song-/Melodie-Extraktion, Tonart & Riff-Korrektur** | 3 | `planned` | Lokaler Offline-Analysator über eine Aufnahme (inkl. Vorwärts-/Rückwärts-Glättung): schätzt Tonart/Skala, extrahiert die Melodie-Notenblöcke (Tonhöhe + Dauer) und erlaubt das Ignorieren oder Korrigieren einzelner Fehlstellen/Instrumenten-Riffs. |

---

## 3. Didaktik, Psychologie & Musiktheorie (Phase 1–3)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `DID-00` | **Tägliche Aufwärm-Checkliste** | 1–2 | `done` | Routine enthält fünf abhakbare Übungen zu Haltung, Atmung, Kiefer/Gesicht, Zunge/Rachen und leisen NG-Tönen. Aufklappbare Anleitungen beschreiben Bewegung, Empfindung und Nutzen. Die Liste lässt sich zurücksetzen und beginnt am nächsten lokalen Kalendertag leer. |
| `DID-01` | **Pre-Session Check-in & Wohnungs-Modus** | 2 | `backlog` | Kurzer psychologischer & körperlicher Check; Lautstärke-Filter (*Flüster/SOVT*, *Wohnung*, *Frei*). |
| `DID-02` | **Visuelle Körper- & Muskel-Relaxation** | 3 | `planned` | Echte geführte Anatomie-/Bewegungs-Anleitungen (statt nackter Text-Timer) für Ganzkörper, Brustkorb/Atmung, Kiefer, Gesicht, Zunge/Mund. |
| `DID-03` | **Interaktive SOVT- & Sirenen-Übungen** | 2 | `done` | Stimm-geführte Gleit-/Sirenen- und Halte-Übungen direkt auf dem Live-Canvas (mit direktem visuellem Feedback). |
| `DID-04` | **Pitch-Wiggle („Absichtlich daneben“)** | 2 | `planned` | Geführte Übung zum körperlichen Kartieren von *zu tief*, *zu hoch* und *genau richtig*. |
| `DID-05` | **Parallele Mini-Musiktheorie** | 2–3 | `planned` | Kompakte, interaktive Karten direkt bei den Übungen: Hz/Oktaven, Cents, B-vs.-H-Geschichte, Intervalle, Tonleitern, Dur/Moll. |
| `DID-06` | **Relative Pitch & Pre-Phonatory Tuning** | 3 | `planned` | Töne treffen ohne direktes Vorspielen (Verzögerungs-Gedächtnis), Intervall-Singen & Gehörbildung. |
| `DID-07` | **Register- & Jodel-Spielplatz (M1 ↔ M2)** | 3 | `backlog` | Spielerisches Erkunden von Brust-/Kopfstimme und bewussten Register-Flips. |
| `DID-08` | **Sing-Along / Karaoke (Public Domain + MusicXML)** | 3 | `backlog` | Einfache Lieder (≤ 1 Oktave), frei transponierbar, Tempo-Regler, Guide-Melodie & Pitch-Bewertung. |
| `DID-09` | **YouTube Karaoke Integration** | 3–4 | `backlog` | Einbetten von YouTube-Karaoke-Videos (IFrame API) mit darübergelegtem Live-Pitch-Tracker *(Hinweis: Werbung/YouTube-ToS & Lautsprecher-Bleed berücksichtigen)*. |
| `DID-10` | **Brücke zu *Learn to Music* & Chor-Training** | 4 | `backlog` | Mehrstimmige Kanons gegen eigene Aufnahmen singen (Harmonie-Training), Rhythmus-Übungen, Instrumenten-Bezug. |
| `DID-11` | **Melodie-Folge-Spiel (Pitch-Highway)** | 2–3 | `backlog` | Die Studio-Oberfläche nutzt seit v2.1 den Wait-for-Me-Trainer für schrittweises Tonhöhen-Training. |
| `DID-12` | **Wait-for-Me-Trainer** | 2.7 | `done` | Wandern, Sprünge, Tonleiter und Auswahl mit Vor- und Rückschritten. Tonleitern beginnen auf dem gewählten Grundton in seiner Oktave. Im Kopfhörermodus aktiviert Start den abschaltbaren Dauerton. Der Trainer akzeptiert Frames innerhalb ±42 Cent sowie Vibrato-Auslenkungen bis ±85 Cent bei einem Mittel innerhalb ±42 Cent über 220 ms in derselben Oktave. Im Lautsprechermodus bleibt die automatische Wertung an Hörton und Abklingpause gebunden. |
| `DID-13` | **Glossar / Gesangs-Wörterbuch** | 2.6 | `done` | Zwölf aufklappbare DE-/EN-Definitionen im Info-Dialog, darunter ein eigener Eintrag zur Pentatonik mit fünf Tönen und ohne Halbtonschritte zwischen benachbarten Tönen. |
| `DID-14` | **Blindfold / Delayed-Reveal Gehör-Modus** | 3+ | `backlog` | Aus der App-Recherche: Erst singen & auf Resonanz/Gehör vertrauen, erst danach blendet sich die Pitch-Kurve ein — für später vorgemerkt (aktuell noch zu fortgeschritten). |
| `DID-15` | **Adaptive Schwierigkeits-Schleife (Trainer)** | 3+ | `backlog` | Verkleinert Intervalle automatisch nach Fehlversuchen und erweitert sie sanft nach sicheren Treffern — für später vorgemerkt, UI bewusst schlank halten. |
| `DID-16` | **Kamera- & Haltungs-Tracking (Experiment)** | 4 | `experiment` | Inspiriert von TouchDesigner: Optionales lokales Browser-Pose-/Face-Tracking (z. B. MediaPipe) für Schulter-, Kiefer- & Haltungs-Feedback beim Aufwärmen. |
| `DID-17` | **Melodie-Übemodus (Wait-for-Me für Songs) & Take-Vergleich** | 3 | `planned` | Extrahierte Notenblöcke aus einer Aufnahme als entspannten Wait-for-Me-Übemodus mitsingen (läuft fehlertolerant weiter, sobald man mitsingt) und eigene Takes visuell gegen Original oder frühere Takes vergleichen. |

---

## 4. Plattform, UX, Internationalisierung & VR (Phase 0–4)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `PLT-01` | **Mobile-First PWA + Offline-Cache + Refresh-Button** | 0–1 | `done` | Installierbar auf Handy & Desktop mit App-Icon, `100dvh`, Safe-Area-Insets, ≥44px Touch-Flächen und Service Worker. Seit v2.7 nutzen Aktualisierung, Info, Farbmodus und Einstellungen einheitliche SVG-Symbole in der Kopfzeile. |
| `PLT-02` | **DE/EN-Sprachmodus & B/H-Notations-Toggle** | 2.5 | `done` | Rahmenloser DE/EN-Wechsel in der gleichmäßig ausgerichteten Symbolleiste und unabhängige B/H-Notationswahl in den Einstellungen. Internationale Notation ist der Standard. |
| `PLT-03` | **Firebase-Hosting-Konfiguration + lokaler Metadatenexport** | 0–1 | `done` | Statische Hosting-Konfiguration mit SPA-Rewrite und Cache-Headern. Vormerkung für später: Import und vollständiges Backup mit Audio. Im MVP gibt es JSON-Metadatenexport und einzelne Audio-Downloads. |
| `PLT-04` | **Firebase Auth + Firestore + Cloud Storage Sync** | 4 | `backlog` | Optionaler Login & Geräte-Sync (Handy ↔ Desktop ↔ Quest) für Fortschritt, Bookmarks und ausgewählte Opus-Aufnahmen. |
| `PLT-05` | **4 Kuratierte Pastell-Farbstile + Light/Dark-Toggle** | 2 | `done` | Berry, Sky, Peach und Mint mit Light- und Dark-Modus. Spektrum-Vorschau aus den aktuellen Designfarben. Learn2Sing nutzt ein neues pastellfarbenes App-Icon mit SVG-, maskierbaren PNG- und Apple-Touch-Varianten. |
| `PLT-06` | **Querformat-Optimierung (Mobile Landscape & Quest)** | 2 | `done` | Kompaktes Querformat-Layout (`@media (orientation: landscape) and (max-height: 540px)`) für maximal breite Pitch-Timeline beim Drehen des Handys um 90°. |
| `PLT-07` | **Wolkiges Pastell-Icon und dynamisches In-App-Logo** | 2.4 | `done` | Weichere, halbtransparente Wellenlinie in SVG, Android- und Apple-Touch-Icons sowie im dynamisch eingefärbten In-App-Logo. |
| `PLT-08` | **Null-Scroll-Layout + Auto Light/Dark (Tageszeit)** | 2.4 | `done` | Studio nutzt `100dvh`, Safe-Area-Abstände und flach gezeichnete Bedienelemente mit 44-px-Tippflächen. Der Farbmodus `Auto` folgt dem System oder ohne Systemvorgabe dem Zeitfenster 20:00–06:59. |
| `PLT-09` | **Info-/Manifest-Dialog, `BuiltWithAI`-Tag, Open-Source & Agent-Handoff** | 2.6 | `done` | Das Manifest erzählt vom Singenlernen mit KI und verlinkt den GitHub-Quellcode. Im Datenschutzabschnitt übernimmt der Autor Verantwortung für das Projekt und weist auf Prompt-Injection beim Teilen fremder Webseiten mit KI-Agenten hin. Glossar und numerischer Coach-Export bleiben im Dialog. |
| `PLT-10` | **Teilen per App-Logo mit QR-Code** | 2.4 | `done` | Ein Klick auf das Logo öffnet den Teilen-Dialog mit lokal gerendertem SVG-QR-Code, Link-Kopie und System-Teilen mit WhatsApp-Fallback. |
| `PLT-11` | **Split-Screen-Modus / Einklappbares Klavier-Deck** | 3+ | `backlog` | Niedrigere Priorität: Einklappbares Klavier bei sehr niedriger Viewport-Höhe (z. B. Spotify oben, Learn2Sing-Spektrogramm unten) + Live-Aufleuchten erkannter Tasten auf dem Klavier. |
| `VR-01` | **Quest Browser 2D-Kompatibilität** | 1 | `planned` | Früh testen, ob Mikrofon-Freigabe, Open-Ear-Lautsprecher und Pitch-Dock im Meta Quest Browser sauber funktionieren. |
| `VR-02` | **Immersive WebXR / Passthrough Ansicht** | 4 | `backlog` | Leichtes Three.js/WebGL2-Spatial-Panel (übernommen aus `SharperSplats/mr-lab`), visuelle Audio-Welten/Resonanz-Partikel im Raum, stehend üben. |
| `VR-03` | **VR Hand-Tracking & Tabletop-Klavier (Passthrough)** | 4 | `experiment` | Virtuelles Klavier über WebXR Hand-Tracking direkt auf die reale Schreibtischfläche (Plane/Anchor) projizieren, inspiriert von Metas Tabletop-Tastatur *(direktes Reskinnen der OS-Systemtastatur ist aus WebXR nicht möglich, aber eine eigene Passthrough-Tisch-Klaviatur mit Fingerspitzen-Kollision schon!)*. |
| `VR-04` | **Meta Quest Store TWA Packaging** | 4 | `backlog` | Übernahme des schlanken `meta-store-pwa`-Wrappers aus `SharperSplats` inkl. `/.well-known/assetlinks.json` auf Firebase Hosting. |

---

## 5. Bekannte technische Stolpersteine („Tripwires“)

1. **Browser-Sprachfilter:** `echoCancellation`, `noiseSuppression` und `autoGainControl` verfälschen Gesang und verschlucken leises Summen → standardmäßig `false` anfordern und reale Werte anzeigen.
2. **Bluetooth-Latenz & Profil-Wechsel:** Bei Bluetooth-Headsets mit aktivem Mikrofon kann das OS auf das dumpfe Hands-Free-Profil umschalten. Smart NLMS sucht Referenzechos zwischen 10 und 350 ms. Wechselnde Latenz, Raumhall und exakter Einklang erschweren die Trennung. Timing-Scoring setzt eine kalibrierte Strecke voraus.
3. **Safari / iOS Audio & Codecs:** `AudioContext` muss zwingend innerhalb einer echten Nutzer-Geste (`click`/`touchstart`) gestartet/resumed werden; `MediaRecorder` braucht `isTypeSupported()`-Fallback (`audio/webm;codecs=opus` → `audio/mp4`).
4. **Quest WebXR & Mikrofon:** `getUserMedia`-Berechtigung *vor* `requestSession('immersive-vr' / 'immersive-ar')` anfordern; kein `auto`-VR ohne Nutzer-Aktivierung im regulären Browser-Tab.
5. **AudioWorklet-Budget:** Bei 48 kHz dauert ein 128-Sample-Render-Quantum nur ~2,67 ms → `process()` muss frei von dynamischen Allokationen sein; schwere FFTs/Encoding gehören in normale Worker oder den Main-Thread-Frame-Loop.

6. **Offline-AudioWorklet:** Vite erzeugt ein eigenes, gehashtes Worklet-Bundle. Der Service Worker muss es mit dem App-Shell precachen. Neue Worker warten bis zum Schließen alter App-Tabs, damit laufende Übungen und Aufnahmen nicht durch den Wechsel unterbrochen werden.

7. **Zwei Worklet-Eingänge:** Der Pitch-Worklet erhält das Mikrofon vor dem Gate und den Synth-Ausgang. Der WAV-Fallback nutzt einen eigenen Prozessor hinter Gate und Limiter, damit er dieselbe Eingangskette wie der MediaRecorder verwendet.

8. **IndexedDB-Upgrade:** Schema 3 ergänzt fehlende Stores und meldet blockierte Upgrades sofort. Offene Verbindungen schließen bei `versionchange`. Der bisherige Lautstärke-Standard 0,55 wird einmalig auf 0,85 angehoben. Andere gespeicherte Werte bleiben innerhalb von 0 bis 1 erhalten.

9. **Trainer-Referenzton:** Ohne Kopfhörer kann ein Mikrofon exakt gleich hohe Stimme und Lautsprecher nicht zuverlässig unterscheiden. Die Notch dient zur Suche nach einer anderen Tonhöhe. Der Trainer bewertet im Lautsprechermodus erst nach Ende des Hörtons und einer 450-ms-Abklingpause. Ein Lautsprecher-Dauerton bleibt für die manuelle Übung verfügbar.

10. **Polyphone Musik über Raummikrofon:** Im Musik-Modus unterdrückt die lokale Spektralboden-Subtraktion zuverlässig Schlagzeug, Rauschen und tiefe Basslinien (< 110 Hz) und folgt der führenden Melodie im Vokalbereich. Ohne schweres neuronales Source-Separation-Modell (z. B. Demucs) kann reines Mono-Mikrofon-DSP jedoch kein einzelnes Solo-Instrument (z. B. Geige oder Lead-Synth) im exakt selben Frequenzband hundertprozentig von einer Singstimme trennen.
