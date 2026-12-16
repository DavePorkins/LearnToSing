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
| `AUD-03` | **Always-On Mikrofon & Kompakte Audio-Einstellungen** | 1–2 | `done` | Mikrofon läuft nach einmaliger Browser-Freigabe durchgehend; Gain, Gate, Auto-Leveler und Referenz-Filter liegen kompakt hinter dem Zahnrad-Icon in der Kopfzeile (kein doppelter Mic-Check). |
| `AUD-04` | **1-Oktaven-Mobile-Klavier & Referenz-Synth** | 1–2 | `done` | Klavier-Deck mit voller Oktave, Oktavtasten 2–5, Sustain, Lautstärkeregler und Tonleiter ab der zuletzt gespielten Taste. Vier abgestimmte Klangfarben mit kräftigerem Synth-Ausgang, Master-Kompressor und Standardlautstärke 0,85 in v2.1. |
| `AUD-05` | **Resonanz- & Oktav-Linien direkt im Studio** | 1–2 | `done` | Resonanz-Finder geht vollständig im Studio (Canvas + Klavier) auf: gespielter Klavierton und seine Oktaven werden direkt als feine Linien + Labels im Canvas eingeblendet. |
| `AUD-06` | **Listen → Sing Modus (optional / später für Gehörbildung)** | 3 | `backlog` | In v2 aus dem Haupt-Studio entfernt (Klavier + Referenzfilter übernehmen); bleibt als Baustein für spätere Gehörbildungs-/Blind-Matching-Übungen (`DID-06`). |
| `AUD-07` | **Aufnahme & Wiedergabe** | 1–2 | `done` | Aufnahme am Canvas starten und über die globale rote Zeitanzeige in jedem Tab stoppen. Letzte Datenblöcke werden vor dem Speichern eingesammelt. Bestätigung nach erfolgreicher IndexedDB-Transaktion, Fehlermeldung bei leerem oder ausbleibendem Capture. Aufnahmen lassen sich abspielen, umbenennen, herunterladen und löschen. |
| `AUD-08` | **Referenzton-Filterung (Delay-Aligned Dual-Input NLMS & Geräte-AEC)** | 2 | `done` | Umschaltbarer Referenz-Filter (`Aus` / `Smart NLMS` / `Geräte-AEC`): Dual-Input-`AudioWorklet` mit Verzögerungsschätzung + allokationsfreiem NLMS-Filter und Double-Talk-Guard, um eigene Synth-/Klaviertöne live vom Mikrofon abzuziehen. |

---

## 2. Analyse-Labor & Stimm-Visualisierung (Phase 2)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `ANA-01` | **Echtzeit-Oberton-Spektrogramm** | 2 | `planned` | Logarithmische Frequenz-/Noten-Achse mit markierten Harmonischen (`1×F0, 2×F0, 3×F0…`) nach Vorbild *VoceVista*. |
| `ANA-02` | **Clip-Bookmarks & Sequenz-Looping** | 2 | `planned` | Während/nach einer Aufnahme einzelne Stellen oder Einzeltöne markieren und im A-B-Loop direkt wieder anhören. |
| `ANA-03` | **Vibrato-, Stabilitäts- & Haltedauer-Metriken** | 2 | `planned` | Vibrato-Rate (Hz) & Auslenkung (± Cents), Drift (ct/s), Onset-Genauigkeit und stabile Haltedauer (Atem-Proxy). |
| `ANA-04` | **Automatisches Stimmumfang- & Tages-Tracking** | 2 | `done` | Routine zeigt Gesangszeit, Tonumfang, Übungstage, Balken für stabile Haltetöne und Tageshistorie. Wechsel zu Routine speichert ausstehende Daten sofort. Bis zu 160 ms zwischen aufeinanderfolgenden Frames zählen für Haltetöne. |
| `ANA-05` | **Register- & Nasalitäts-A/B-Labor** | 3 | `backlog` | Kein Fake-Auto-Labeling (EGG/Nasalance-Grenzen beachten!), stattdessen visuelle Sprung-/Spektrum-Anzeige + A/B-Hörvergleich & eigene Notizen. |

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
