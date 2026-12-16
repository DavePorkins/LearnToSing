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
| `AUD-03` | **Mikrofon-Schnellzugriff & Kompakte Audio-Einstellungen** | 2.3 | `done` | Das Mikrofonsymbol am Canvas öffnet Stummschaltung, den Namen des aktiven Mikrofons und die verfügbare Geräteauswahl. Gain, Gate, Auto-Leveler und Referenzfilter stehen in den Audio-Einstellungen. |
| `AUD-04` | **Responsives Klavier C0–B6 & Referenz-Synth** | 2.3 | `done` | Eine Oktave unter 720 px, zwei vollständige Oktaven ab 720 px. Die letzte Taste bleibt markiert. Der Oktavwechsel übernimmt ihre Tonklasse und verschiebt gehaltene Klavierstimmen weich. Sustain, Lautstärkeregler und vier Klangfarben. |
| `AUD-05` | **Resonanz- & Oktav-Linien direkt im Studio** | 1–2 | `done` | Resonanz-Finder geht vollständig im Studio (Canvas + Klavier) auf: gespielter Klavierton und seine Oktaven werden direkt als feine Linien + Labels im Canvas eingeblendet. |
| `AUD-06` | **Listen → Sing Modus (optional / später für Gehörbildung)** | 3 | `backlog` | In v2 aus dem Haupt-Studio entfernt (Klavier + Referenzfilter übernehmen); bleibt als Baustein für spätere Gehörbildungs-/Blind-Matching-Übungen (`DID-06`). |
| `AUD-07` | **Aufnahme & Wiedergabe** | 1–2 | `done` | Aufnahme am Canvas starten und über die globale rote Zeitanzeige in jedem Tab stoppen. Letzte Datenblöcke werden vor dem Speichern eingesammelt. Bestätigung nach erfolgreicher IndexedDB-Transaktion, Fehlermeldung bei leerem oder ausbleibendem Capture. Aufnahmen lassen sich abspielen, umbenennen, herunterladen und löschen. |
| `AUD-08` | **Referenzton-Filterung (NLMS Bugfix & Geräte-AEC)** | 2.2 | `in-progress` | Bekannter v2.1-Bug identifiziert: `ReferenceCanceller` konnte bei Kopfhörern auf die eigene Stimme korrelieren und Phantom-Referenztöne/Oktavsprünge erzeugen → Fix + sicherer Kopfhörer-Default in `WP-1`. |
| `AUD-09` | **Pitch-Canvas mit Laser-Spitze, BPM-Raster und ruhigem Auto-Zoom** | 2.3 | `done` | Gespeichertes Rastertempo von 30–200 BPM mit fünf Presets und Zahleneingabe. Auto-Zoom mit 2,5-Halbton-Totzone, Richtungshinweisen für Zielnoten außerhalb der Ansicht und eigener Anzeige für M0 · Fry. |
| `AUD-10` | **Ehrliche Trennung Lautsprecher vs. Stimme in Stats** | 2.2 | `done` | Bei aktivem Referenzfilter werden Messungen nahe der klingenden Synth-Grundfrequenz für die Routine ausgeschlossen. 250-ms-Mindesthaltedauer für `minMidi` und `maxMidi` schützt vor Ausreißern. |
| `AUD-11` | **Mikrofon Auto-Reconnect, Wake Lock & Gerätewahl** | 2.2 | `done` | Wake Lock im Vordergrund, automatischer Mic-Neustart nach Multitasking bei erteilter Berechtigung und Audio-Gerätewahl in `⚙` mit Browser-Unterstützung für die Lautsprecherwahl. Schreibgeschützte Live-Telemetrie über `window.__learn2singDebug`. |
| `AUD-12` | **Gemeinsames Trainer- und Klavierdeck** | 2.3 | `done` | Eine Trainer-Leiste über der spielbaren Klaviatur. Die Übungsnote ist auf der Klaviatur markiert und wird bei Zielwechseln automatisch eingeblendet. Zieltonlinie und Notenbadge zeigen die Haltedauer und pulsieren beim Treffer. Klavier-Hold und Trainer-Dauerton lassen sich unabhängig steuern. |

---

## 2. Analyse-Labor & Stimm-Visualisierung (Phase 2)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `ANA-01` | **Echtzeit-Oberton-Spektrogramm** | 2 | `planned` | Logarithmische Frequenz-/Noten-Achse mit markierten Harmonischen (`1×F0, 2×F0, 3×F0…`) nach Vorbild *VoceVista*. |
| `ANA-02` | **Clip-Bookmarks & Sequenz-Looping** | 2 | `planned` | Während/nach einer Aufnahme einzelne Stellen oder Einzeltöne markieren und im A-B-Loop direkt wieder anhören. |
| `ANA-03` | **Vibrato-, Stabilitäts- & Haltedauer-Metriken** | 2 | `planned` | Vibrato-Rate (Hz) & Auslenkung (± Cents), Drift (ct/s), Onset-Genauigkeit und stabile Haltedauer (Atem-Proxy). |
| `ANA-04` | **Automatisches Stimmumfang- & Tages-Tracking** | 2 | `done` | Routine zeigt Gesangszeit, Tonumfang, Übungstage, Balken für stabile Haltetöne und Tageshistorie. Wechsel zu Routine speichert ausstehende Daten sofort. Bis zu 160 ms zwischen aufeinanderfolgenden Frames zählen für Haltetöne. |
| `ANA-05` | **Register- & Nasalitäts-A/B-Labor** | 3 | `backlog` | Kein Fake-Auto-Labeling (EGG/Nasalance-Grenzen beachten!), stattdessen visuelle Sprung-/Spektrum-Anzeige + A/B-Hörvergleich & eigene Notizen. |
| `ANA-06` | **Voice-Analysis-Moonshot (WASM `SwiftF0`, Vocal Fry M0, HNR, Spectral Tilt, Formanten)** | 3+ | `experiment` | Client-seitiges neuronales Pitch-Tracking (`SwiftF0` via `onnxruntime-web`/WASM) + Vocal-Fry-Pulsdetektor (20–70 Hz) + HNR/Spectral-Tilt/Formanten für maximale Stimm-Analyse rein per Software. |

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
| `DID-12` | **Wait-for-Me-Trainer** | 2–3 | `done` | Sanftes Wandern, adaptive freie Sprünge und Dur/Moll/Pentatonik im Studio. Der nächste Ton folgt nach 1,5, 2, 2,5 oder 4 Sekunden stabiler Übereinstimmung. Eigener oder erfasster Bereich, exakte oder beliebige Oktave, weicher oder direkter Übergang, Wiederholen und Überspringen. |
| `DID-13` | **Glossar / Gesangs-Wörterbuch** | 2.3 | `planned` | Kompaktes Nachschlagewerk direkt in der App für Fachbegriffe (*Vocal Fry / M0*, *Bruststimme / M1*, *Kopfstimme / M2*, *Mix/Passaggio*, *Schwebung*, *Cents*, *Oktave*, *Tonleiter*, *SOVT*, *Obertöne*). |
| `DID-14` | **Blindfold / Delayed-Reveal Gehör-Modus** | 3+ | `backlog` | Aus der App-Recherche: Erst singen & auf Resonanz/Gehör vertrauen, erst danach blendet sich die Pitch-Kurve ein — für später vorgemerkt (aktuell noch zu fortgeschritten). |
| `DID-15` | **Adaptive Schwierigkeits-Schleife (Trainer)** | 3+ | `backlog` | Verkleinert Intervalle automatisch nach Fehlversuchen und erweitert sie sanft nach sicheren Treffern — für später vorgemerkt, UI bewusst schlank halten. |
| `DID-16` | **Kamera- & Haltungs-Tracking (Experiment)** | 4 | `experiment` | Inspiriert von TouchDesigner: Optionales lokales Browser-Pose-/Face-Tracking (z. B. MediaPipe) für Schulter-, Kiefer- & Haltungs-Feedback beim Aufwärmen. |

---

## 4. Plattform, UX, Internationalisierung & VR (Phase 0–4)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `PLT-01` | **Mobile-First PWA + Offline-Cache + Refresh-Button** | 0–1 | `done` | Installierbar auf Handy & Desktop mit schönem Icon/Emoji, `100dvh`, Safe-Area-Insets, ≥44px Touch-Buttons, Service Worker + kompakter `↻` Refresh-/Update-Button oben rechts (inkl. `SKIP_WAITING`-Trigger). |
| `PLT-02` | **DE/EN-Sprachmodus & B/H-Notations-Toggle** | 1 | `done` | Umschaltbare Sprache und unabhängige Notation. Internationale Namen verwenden B♭/B, deutsche B/H. Beide verwenden ♯. |
| `PLT-03` | **Firebase-Hosting-Konfiguration + lokaler Metadatenexport** | 0–1 | `done` | Statische Hosting-Konfiguration mit SPA-Rewrite und Cache-Headern. Vormerkung für später: Import und vollständiges Backup mit Audio. Im MVP gibt es JSON-Metadatenexport und einzelne Audio-Downloads. |
| `PLT-04` | **Firebase Auth + Firestore + Cloud Storage Sync** | 4 | `backlog` | Optionaler Login & Geräte-Sync (Handy ↔ Desktop ↔ Quest) für Fortschritt, Bookmarks und ausgewählte Opus-Aufnahmen. |
| `PLT-05` | **4 Kuratierte Pastell-Farbstile + Light/Dark-Toggle** | 2 | `done` | Berry, Sky, Peach und Mint mit Light- und Dark-Modus. Spektrum-Vorschau aus den aktuellen Designfarben. Learn2Sing nutzt ein neues pastellfarbenes App-Icon mit SVG-, maskierbaren PNG- und Apple-Touch-Varianten. |
| `PLT-06` | **Querformat-Optimierung (Mobile Landscape & Quest)** | 2 | `done` | Kompaktes Querformat-Layout (`@media (orientation: landscape) and (max-height: 540px)`) für maximal breite Pitch-Timeline beim Drehen des Handys um 90°. |
| `PLT-07` | **Wolkiges Pastell-Icon und dynamisches In-App-Logo** | 2.3 | `done` | Randlose Android- und Apple-Touch-Icons mit weicher abgestimmter Wellenlinie. Das In-App-Logo passt die Wellenfarben an Berry, Sky, Peach oder Mint und den aktiven Hell-/Dunkelmodus an. |
| `PLT-08` | **Null-Scroll-Layout + Auto Light/Dark (Tageszeit)** | 2.2 | `done` | Studio nutzt `100dvh` mit Safe-Area-Abständen und einem seitlichen Deck in kurzem Querformat. Der Farbmodus `Auto` folgt dem System oder ohne Systemvorgabe dem Zeitfenster 20:00–06:59. |
| `PLT-09` | **Info-/Manifest-Dialog, `BuiltWithAI`-Tag, Open-Source & Agent-Handoff** | 2.3 | `planned` | Bescheidenes Projekt-Manifest (aus `MANIFESTO_NOTES.md`), transparentes `BuiltWithAI`-Badge, Privacy- & Prompt-Injection-Hinweise, optionaler Tip-Jar-Link und ein **sicherer, rein numerischer JSON-Export („Agent-Handoff“)** für den eigenen KI-Coach. |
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

9. **Trainer-Referenzton:** Die Zielnote erklingt zuerst. Die Auswertung wartet zusätzlich 400 ms auf das Abklingen des Lautsprechersignals. Headroom hinter dem Master-Kompressor begrenzt Spitzen bei gleichzeitig angeschlagenen Klaviertasten.
