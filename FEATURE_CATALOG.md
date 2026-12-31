# Learn2Sing — Living Feature & Ideas Catalog

> **Lebendiger Katalog** für Ideen, Features, Forschungsfragen und Ausbaustufen.
> Nutzer und zukünftige KI-Agenten sollen hier neue Wünsche, Erkenntnisse, technische Fallen und Status-Updates direkt ergänzen.
>
> **Status-Legende:** `planned` | `in-progress` | `done` | `experiment` | `backlog`

---

## 1. Kern-Audio & Live-Visualizer (MVP / Phase 1)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `AUD-01` | **Persistentes Live-Pitch-Canvas** | 2.17 | `done` | Klavier und Trainer teilen ein Canvas mit Vollansicht C2–D6, Oktavmarken, Tonleiter-Overlay und Zieltonlinien. Kompakte Ziel- und Oktavmarken lassen Platz für benachbarte Halbtöne. Bei Messwerten außerhalb des Rasters zeigt das Badge Richtung und tatsächliche Note. Die Pixeldichte ist auf DPR 2 begrenzt. |
| `AUD-02` | **AudioWorklet MPM mit Spike Protector** | 2.15 | `done` | Vor der Dezimation durchlaufen Mikrofon und Referenz identische Butterworth-Tiefpässe 8. Ordnung (5 kHz bei 16 kHz Analyserate). MPM ab RMS 0,0012. Vier Frames bestätigen Einsätze und Sprünge ab zwei Halbtönen, sechs bei Sprüngen über 14 Halbtöne. Kleine Schritte und fließende Glides werden direkt übernommen. |
| `AUD-03` | **Mikrofon-Schnellzugriff & Kompakte Audio-Einstellungen** | 2.7 | `done` | Das Mikrofonsymbol neben der Aufnahme öffnet rechts Stummschaltung, Kopfhörer-/Lautsprecherauswahl und Mikrofonliste. Der Hinweis erklärt, dass die Lautstärketasten in Chrome auf Android bei aktivem Mikro die Anruflautstärke regeln können. Roh-Audio bleibt der Standard. Smart NLMS ist in den Einstellungen verfügbar. |
| `AUD-04` | **Responsives Klavier C0–B6 & Referenz-Synth** | 2.7 | `done` | Einzeilige Leiste mit einer verbundenen Oktavwahl, 44 px großen Tippflächen, Schnellwahl 0–6 und einer Stummtaste. Die Referenzlautstärke startet standardmäßig bei 0,85, ist in den Einstellungen regelbar und folgt einer Rampe mit 15 ms Zeitkonstante. Ab 720 px sind zwei Oktaven spielbar. Alle vier Klangfarben verstärken die zweite und dritte Harmonische unter C3 und dämpfen hohe Töne ab C4 um bis zu 8,5 dB. |
| `AUD-05` | **Resonanz- & Oktav-Linien direkt im Studio** | 1–2 | `done` | Resonanz-Finder geht vollständig im Studio (Canvas + Klavier) auf: gespielter Klavierton und seine Oktaven werden direkt als feine Linien + Labels im Canvas eingeblendet. |
| `AUD-06` | **Listen → Sing Modus (optional / später für Gehörbildung)** | 3 | `backlog` | In v2 aus dem Haupt-Studio entfernt (Klavier + Referenzfilter übernehmen); bleibt als Baustein für spätere Gehörbildungs-/Blind-Matching-Übungen (`DID-06`). |
| `AUD-07` | **Aufnahme & Wiedergabe** | 2.15 | `done` | Soft-Gate standardmäßig aus, Kompressorschwelle −1,5 dB. MediaRecorder bevorzugt Opus mit angeforderten 192 kbit/s. PCM16-WAV ist wählbar und dient als Fallback. Der Recorder startet seinen MessagePort selbst. Bei Speicherfehlern bleibt der Clip im aktuellen Tab unter *Aufnahmen* zum Download verfügbar. Vor Neuladen oder Schließen sichern. |
| `AUD-08` | **Referenzton-Filterung (NLMS Bugfix & Geräte-AEC)** | 2.2 | `in-progress` | Bekannter v2.1-Bug identifiziert: `ReferenceCanceller` konnte bei Kopfhörern auf die eigene Stimme korrelieren und Phantom-Referenztöne/Oktavsprünge erzeugen → Fix + sicherer Kopfhörer-Default in `WP-1`. |
| `AUD-09` | **Pitch-Canvas mit Laser-Spitze, BPM-Raster und Auto-Zoom** | 2.19 | `done` | Rastertempo 30–200 BPM (Standard 200), Zeitfenster unabhängig einstellbar von 2–12 s (Standard 4,5 s). Die Gesangsspur überbrückt hörbare Messlücken unter 175 ms. Stille, Referenztreffer und bestätigter Fry trennen die Linie sofort. Bestätigte Oktavsprünge erscheinen ohne zusätzliche Wartezeit. Die Überbrückung gilt nur für die Darstellung. |
| `AUD-10` | **Trennung Lautsprecher und Stimme in Stats** | 2.15 | `done` | Die Routine verwirft als Referenz klassifizierte Messungen. 250 ms Mindesthaltedauer für `minMidi` und `maxMidi` schützen vor Ausreißern. Der Musikmodus zählt nicht zur Routine. |
| `AUD-11` | **Mikrofon Auto-Reconnect, Wake Lock & Gerätewahl** | 2.2 | `done` | Wake Lock im Vordergrund, automatischer Mic-Neustart nach Multitasking bei erteilter Berechtigung und Audio-Gerätewahl in `⚙` mit Browser-Unterstützung für die Lautsprecherwahl. Schreibgeschützte Live-Telemetrie über `window.__learn2singDebug`. |
| `AUD-12` | **Studio mit Klavier und Trainer** | 2.7 | `done` | Die Trainer-Zeile gruppiert Übungswahl und Optionen links sowie Start/Stopp und Tonschritte rechts. Dur, Moll und Pent sowie der zuletzt gespielte Klavierton ändern Raster und Übung sofort. Die Oktavwahl aktualisiert auch den Tonleiter-Grundton. Der Hinweis zur Tonauswahl steht direkt über dem Trainer- und Klavierbereich. |
| `AUD-13` | **Gemeinsame Haltestimme für Piano und Trainer** | 2.5 | `done` | Piano und Trainer teilen eine Haltestimme. Bei gleicher Tonhöhe und Klangfarbe läuft der Oszillator bei der Übergabe weiter. Ton- und Klangwechsel blenden weich über, und Oszillatoren stoppen nach der Ausblendung. |
| `AUD-14` | **Lautsprecher-Modus und Einklang** | 2.15 | `done` | Bei ruhender Referenz bis ±8 Cent gilt eine reichere Obertonstruktur oder eine Kombination aus Pegelanstieg und anhaltender Tonhöhenbewegung als Stimmhinweis. Bis ±22 Cent braucht es stärkere H2–H4 und höheren Pegel. Tests sichern reine Pegelsprünge um Faktor 1,7 und 2 ab. |
| `AUD-15` | **Live-Musik-Modus mit bis zu drei Tönen** | 2.15 | `done` | Bis +8 dB zusätzlicher Gain, Spektrogramm von −88 bis −26 dBFS. Tracker und Spektrogramm teilen pro 20-ms-Zeitfenster einen FFT-Abruf. Der Tracker bewertet Grundtöne von 110–1046 Hz, schwächt gemeinsame Harmonische ab und zeigt neben dem Melodielaser bis zu zwei dezente Marker. Ohne neue Beobachtung endet der Hauptton spätestens nach 120 ms. Trainer und Stimm-Analyse pausieren. |
| `AUD-16` | **Aktive Einklangsprüfung über Lautsprecher** | 2.18 | `done` | Beim Trainer-Dauerton spielen H1/H3 und H2/H4 auf getrennten Bussen mit exakten Frequenzverhältnissen. Die automatische Oktavprobe blendet H1/H3 mit 30-ms-Rampen kurz aus. H2/H4 klingen weiter. Der Worklet vergleicht Mikrofon und Synth per I/Q-Analyse und prüft nach 260 ms das Restsignal mit Halbperioden-Kammfilter und MPM. Eine Phasenumkehr steht als zusätzliche Probe zur Verfügung. Für abweichende Tonhöhen verwendet er einen Vierperioden-Kammfilter und Kerbfilter. Trainer und Routine pausieren während der Prüfung und bei Unsicherheit bis 110 ms. Zum Abschluss im Einklang braucht der Trainer eine frische Messung während der Oktavprobe. Freies Klavier und Kopfhörer behalten ihre Klangfarben. |
| `AUD-17` | **Interaktives Pan- & Zoom-Spektrogramm (Live & Clip)** | 2.19 | `done` | Live und Clip-Studio mit C1–C8 (MIDI 24–108) und unabhängigem Zeitfenster. Live: *Auto* folgt der Stimme, *Voll* startet bei MIDI 35,5–79,5 mit temporärem Soft-Peek (kehrt nach 1,4 s außerhalb des Ausschnitts weich zurück) und *Manuell* hält Pitch und Zeit. Clip-Studio: 2D-Pan/Zoom (1–7 Oktaven, Zeit & Tonlage per Pinch, Mausrad/Alt/Strg/Umschalt). |
| `AUD-18` | **Live-Ton-Inspektion & Piano-Aufleuchten** | 2.19 | `done` | Live-Hauptstimme, bis zu zwei Musik-Spuren sowie klingende Noten im Clip-Studio beleuchten die passenden sichtbaren Klaviertasten ohne Oktavwechsel. Ein kurzer Tipp ins Live-Spektrum spielt den Referenzton (inkl. Mikrotonalität) für 450 ms und markiert die Stelle für 650 ms. |
| `AUD-19` | **Live-Tempoerkennung und Auto-BPM** | 2.19 | `done` | Autokorrelation positiver spektraler Änderungen aus 20-ms-FFT-Frames mit 7,6 s Verlauf und einem Schätzbereich von 50–200 BPM. Bei mehrdeutiger Halbierung/Verdopplung bevorzugt der Detektor einen Puls im Bereich 75–160 BPM. Nach stabiler Erkennung kann das Tempo im Popover übernommen werden. Auto-BPM passt das Raster schrittweise an und startet ausgeschaltet. `estimateClipBpm` nutzt denselben Detektor für Offline-Onsets. |

---

## 2. Analyse-Labor & Stimm-Visualisierung (Phase 2)

| ID | Feature | Phase | Status | Beschreibung & Hinweise |
| :--- | :--- | :---: | :---: | :--- |
| `ANA-01` | **Umschaltbares Stimm-Analyse-Labor** | 2.15 | `done` | Live-Spektrogramm standardmäßig an. Helligkeit, Klarheit (HNR/H1–H2), Vibrato (Hz/±ct), Spektrum und Obertöne (32 Bänder/H1–H8) sowie Vokal-Dreieck (LPC F1/F2) sind einzeln zuschaltbar und standardmäßig aus. Im Musikmodus ruhen diese fünf Ebenen. |
| `ANA-02` | **Clip-Bookmarks & Sequenz-Looping** | 2 | `planned` | Während/nach einer Aufnahme einzelne Stellen oder Einzeltöne markieren und im A-B-Loop direkt wieder anhören. |
| `ANA-03` | **Vibrato-, Stabilitäts- & Offline-Clip-Evaluator** | 2.8 | `done` | Echtzeit-Vibrato-Erkennung (Rate in Hz, Auslenkung ±ct, Regelmäßigkeit) inkl. vibratofreundlichem Trainer-Halten sowie `analyzePcmClip()` zur späteren Kalibrierung an echten Stimmaufnahmen. |
| `ANA-04` | **Automatisches Stimmumfang- & Tages-Tracking** | 2 | `done` | Routine zeigt Gesangszeit, Tonumfang, Übungstage, Balken für stabile Haltetöne und Tageshistorie. Wechsel zu Routine speichert ausstehende Daten sofort. Bis zu 160 ms zwischen aufeinanderfolgenden Frames zählen für Haltetöne. |
| `ANA-05` | **Register- & Nasalitäts-A/B-Labor** | 3 | `backlog` | Kein Fake-Auto-Labeling (EGG/Nasalance-Grenzen beachten!), stattdessen visuelle Sprung-/Spektrum-Anzeige + A/B-Hörvergleich & eigene Notizen. |
| `ANA-06` | **Voice-Analysis-Moonshot (WASM `SwiftF0`, Vocal Fry M0, HNR, Spectral Tilt, Formanten)** | 3+ | `experiment` | Client-seitiges neuronales Pitch-Tracking (`SwiftF0` via `onnxruntime-web`/WASM) + Vocal-Fry-Pulsdetektor (20–70 Hz) + HNR/Spectral-Tilt/Formanten für maximale Stimm-Analyse rein per Software. |
| `ANA-07` | **Scrollendes Live-Spektrogramm und Vocal-Fry-Spur** | 2.15 | `done` | 4096-Punkt-FFT hinter dem MIDI- und BPM-Raster in Auto und Voll. Erkannter Vocal Fry erscheint als gestrichelte Spur. Im Grenzbereich 64–76 Hz schützen hohe MPM-Klarheit und eine schwingende Wellenform tiefe Gesangstöne vor einer falschen M0-Unterdrückung. |
| `ANA-08` | **Interaktives Clip-Studio** | 2.17 | `done` | Beim Ziehen erklingen kurze Vorschauen in Bewegungsrichtung. Laufende Wiedergabe setzt beim Loslassen wieder ein. Noten und Klavier lassen sich parallel ohne Mikrofon anspielen. Einzeilige Bedienleiste, automatischer Tonumfang, Zoom per Pinch oder Mausrad. Vorwärts und rückwärts mit 1× oder tonhöhenstabiler WSOLA-Zeitlupe (0,5× und 0,75× in Mono). A und B sind unabhängig setzbar. Die Schleife behält ihre Dauer, mit Equal-Power-Überblendung bis 45 ms und 8-ms-Rampen bei Start und Stopp. |
| `ANA-09` | **Offline-Melodie, Tonart und Notenkorrektur** | 2.17 | `done` | Lokaler Worker mit 4096-Punkt-Blackman-FFT, 20-ms-Schritten und 169 Spektrogrammzeilen. Drei-Frame-Median, Glättung von Lücken bis 80 ms und isolierten Oktavfehlern bis 160 ms. Melodieblöcke ab 75 ms, Begleittöne ab 200 ms mit Mindestkonfidenz 0,35. Pegelverlauf und spektraler Fluss erkennen erneute Anschläge näherungsweise. In dichten Mischungen können Begleittöne die Trennung verfälschen und Obertöne als eigene Stimmen erscheinen. Tonarten nach Krumhansl-Schmuckler sind Schätzungen. Ignorieren und Oktavkorrekturen im schwebenden Editor gelten für die geöffnete Analyse. |
| `ANA-10` | **A/B-Stimmvergleich „Du vs. Original“** | 3 | `planned` | Dieselbe Phrase im Original und im eigenen Take abwechselnd hören und beide Tonhöhenverläufe zeitlich ausgerichtet vergleichen. Ergänzt den Melodie-Übemodus `DID-17`. |
| `ANA-11` | **Neuronale Polyphonie-Transkription im Clip-Studio** | 2.19 | `done` | Schnelle FFT-Analyse mit Spektrogramm zuerst. Der Clip-Worker lädt danach [Spotify Basic Pitch v0.4.0 (Apache-2.0)](https://github.com/spotify/basic-pitch/tree/v0.4.0) und ONNX Runtime WASM vom eigenen Host. Polyphonie wird automatisch angezeigt. Der anfängliche Tonbereich bleibt beim Eintreffen der polyphonen Noten stabil. Modell und Laufzeit landen beim ersten erfolgreichen Abruf im PWA-Cache. Bei Fehlern bleiben die Noten der schnellen Analyse verfügbar. Im Test mit echten Aufnahmen war die Bach-Eröffnung erkennbar, Für Elise behielt Melodie und Begleittöne, die tiefe A2 blieb offen. Hall und Mischungen können weiterhin zusätzliche oder fehlende Noten ergeben. |
| `ANA-12` | **Offline-Tempo im Clip-Studio** | 2.19 | `done` | Die schnelle FFT-Analyse schätzt eine wiederkehrende Pulsrate aus positiven spektralen Änderungen. Bei ausreichend regelmäßigem Signal erscheint ein ungefährer BPM-Wert neben der Tonart. Bei freiem Tempo oder gleichmäßigen Unterteilungen kann eine andere Zählebene dominieren. |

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
| `DID-12` | **Wait-for-Me-Trainer** | 2.7 | `done` | Wandern, Sprünge, Tonleiter und Auswahl mit Vor- und Rückschritten. Tonleitern beginnen auf dem gewählten Grundton in seiner Oktave. Bei Kopfhörern und Lautsprecher mit DSP aktiviert Start den abschaltbaren Dauerton. Der Trainer akzeptiert Frames innerhalb ±42 Cent sowie Vibrato-Auslenkungen bis ±85 Cent bei einem Mittel innerhalb ±42 Cent über 220 ms in derselben Oktave. Bei OS-AEC und NLMS gilt die automatische Wertung erst nach Hörton und Abklingpause. |
| `DID-13` | **Glossar / Gesangs-Wörterbuch** | 2.6 | `done` | Zwölf aufklappbare DE-/EN-Definitionen im Info-Dialog, darunter ein eigener Eintrag zur Pentatonik mit fünf Tönen und ohne Halbtonschritte zwischen benachbarten Tönen. |
| `DID-14` | **Blindfold / Delayed-Reveal Gehör-Modus** | 3+ | `backlog` | Aus der App-Recherche: Erst singen & auf Resonanz/Gehör vertrauen, erst danach blendet sich die Pitch-Kurve ein — für später vorgemerkt (aktuell noch zu fortgeschritten). |
| `DID-15` | **Adaptive Schwierigkeits-Schleife (Trainer)** | 3+ | `backlog` | Verkleinert Intervalle automatisch nach Fehlversuchen und erweitert sie sanft nach sicheren Treffern — für später vorgemerkt, UI bewusst schlank halten. |
| `DID-16` | **Kamera- & Haltungs-Tracking (Experiment)** | 4 | `experiment` | Inspiriert von TouchDesigner: Optionales lokales Browser-Pose-/Face-Tracking (z. B. MediaPipe) für Schulter-, Kiefer- & Haltungs-Feedback beim Aufwärmen. |
| `DID-17` | **Melodie-Übemodus (Wait-for-Me für Songs) & Take-Vergleich** | 3 | `planned` | Extrahierte Notenblöcke aus einer Aufnahme als entspannten Wait-for-Me-Übemodus mitsingen (läuft fehlertolerant weiter, sobald man mitsingt) und eigene Takes visuell gegen Original oder frühere Takes vergleichen. A/B-Stimmvergleich „Du vs. Original“ siehe `ANA-10`. |
| `DID-18` | **Mikrotonalität (24-EDO, Maqam, freie Stimmung & Mikroton-Keyboard)** | 2.19 | `done` | Stimmungs-Engine (`12-EDO` Standard, `24-EDO` Vierteltöne inkl. Maqam Bayati/Rast/Hijaz/Saba, `31-EDO`, `Reine Stimmung / Just 5-Limit`, `Fretless Ribbon`), Fractional-MIDI-Synth mit 12-ms-Glissando, mikrotonale Rasterlinien & Labels im Live-Canvas sowie spielbare Mikroton-Tastatur / Fretless-Ribbon (umschaltbar in `⚙`, sodass `12-EDO` komplett aufgeräumt bleibt). |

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
| `PLT-11` | **Split-Screen-Modus / Einklappbares Klavier-Deck** | 3+ | `backlog` | Einklappbares Klavier bei sehr niedriger Viewport-Höhe (z. B. Spotify oben, Learn2Sing-Spektrogramm unten). Live-Aufleuchten erkannter Tasten ist umgesetzt (siehe `AUD-18`). |
| `PLT-12` | **Einklappbarer Practice-/Trainer-Modus & sichtbarer Audio-Import** | 2.19 | `done` | Der Trainer startet eingeklappt. Schließen beendet die Übung und lässt das Klavier sichtbar. Die rechte Pitch-Achse zeigt bei aktiver Tonleiter ausschließlich passende Noten. `Audio öffnen` liegt neben Mikrofon und Aufnahme, speichert den gewählten Clip lokal und öffnet direkt das Clip-Studio. Während laufender Aufnahmen ist der Import gesperrt. |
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

9. **Trainer-Referenzton:** Die aktive Prüfung wurde mit simulierten Laufzeiten bis 160 ms, Pegelsprüngen, Verzerrung, bewegter Reflexion und leisem Einklang bis −12 dB getestet. Längerer Nachhall, externe Töne auf der Zielfrequenz und ein sehr schwacher Grundton bleiben mehrdeutig. Die obere Oktave überlappt mit H2/H4. Bei OS-AEC und NLMS gilt der automatische Hörton mit 450 ms Abklingpause oder der manuell weitergeschaltete Dauerton.

10. **Polyphone Musik über Raummikrofon:** Die Marker zeigen stabile Tonhöhenkandidaten. Stimmen und Instrumente können sich überlagern und gemeinsame Obertöne haben. Besonders Oktaven, Hall und dichte Akkorde bleiben mehrdeutig. Die App isoliert keine Gesangsspur.

11. **Auto-Level und Kalibrierung:** Die Anhebung kann ab Peak 0,004 starten. Wechsel zwischen Musik und Gesang setzen den Boost zurück. Beim zehnsekündigen Mikrofoncheck wird er nach einer kurzen Einschwingphase bei 0 dB gehalten. Der Leveler wirkt weiterhin vor Analyse und Aufnahme.

### Synth-Pad / Performance-Modus (29.12.2026)
- `AUD-20` **Spielbares Live-Spektrogramm** — experiment: bestehendes Studio ist direkt ein polyphones Spielfeld, sofortiger Einsatz, stufenloses Glissando auf Y, moderat modulierte Lautstärke auf X. Notenleiste rechts: 1-Finger-Pan und 2-Finger-Pinch unabhängig von gespielten Stimmen. Klavier einklappbar. Zeitspanne im BPM-Menü; keine dauerhaften Slider.
- `AUD-21` **Interne Synth-Spur (unabhängig vom Mikrofon)** — partial: laufende visuelle Synth-Tonspur direkt aus Touch-Events, unabhängig vom Mikrofon; noch kein gespeicherter Event-Track. Geplant: timestamped note-on/off, fractional pitch/glide, Lautstärke und Instrument; direktes Rendering/Replay auch mit Kopfhörern, synchron zur lokalen Mikrofonaufnahme. Kein alleiniger MIDI-Note-Export, da kontinuierliche Modulation und polyphone Fingerbewegungen erhalten bleiben sollen.
- `PLT-11` **Demo/Party-Preset** — planned: Musik-Modus plus Performance-Surface, wenig sichtbare Bedienelemente, jederzeit teilen/QR; bestehendes Studio darf nicht ersetzt werden.

### Live-Studio Iteration v3 (30.12.2026)
- `AUD-20`: Browser-Vollbild (Fallback: verfügbarer Viewport), direkte Zeitzoom-Kapsel; Standard 3 Sekunden. Synth-Eingabespur standardmäßig verborgen (Lab-Schalter), aktive Soundpunkte bleiben sichtbar. Polyphone Touch-Stimmen teilen ihren Pegel über einen geglätteten Headroom-Faktor; Bass-Obertöne und Sustain leicht angepasst.
- `AUD-21`: visuelle Synth-Spur optional; Aufnahme/Export noch nicht umgesetzt.
- Musik-Modus: unabhängige bestätigte Fundamentallinien, Pitch-ID unabhängig von Lead-Rank, nur bei tatsächlichen Beobachtungen; keine künstlichen Brücken über erkannte Lücken. Test anhand synthetischer Akkorde und Frequenzverläufe, kein Nachweis für jedes reale Mikrofon/Room-Mix. Im Gesangsmodus ebenfalls keine Linien über unbestätigte Frames (Training-Scoring unverändert).
- Testdomain: deaktiviertes SW-Caching, updates automatisch verfügbar; direkte Reparaturseite unter /assets/preview-recovery.html entfernt nur vorhandenen app-spezifischen Cache und SW (Aufnahmen/Einstellungen bleiben). Original-Firebase-Origin behält bestehende Offline-Strategie.

### Live-Studio Iteration v4 (30.12.2026)
- `AUD-20`: keine getrennte Synth-Surface; vertikale Tonhöhe, horizontales stufenloses Sinus↔Oberton-Morphing bei nahezu konstantem Pegel und polyphonem Headroom. Tiefe Töne behalten den Grundton und erhalten hörbare harmonische Hinweise.
- Zentrale Settings-Fläche (Mikrofon/Analyse, Klang, Canvas, Aussehen), direkte Mikrofonschaltfläche; Zeitachse mit Wisch-Zoom plus normalem Slider in Settings. BPM nur in optionalem Takt-Raster. Vorherige Kalibrierung und erweiterte Overlays weiterhin erreichbar.
- Mehrtonerkennung standardmäßig auch im normalen Studio, getrennt von optionalem Musik-Boost; Trainer bleibt Einzelstimmen-Feedback. Bestätigte unabhängige Grundton-IDs werden nicht von einem Wechsel des lautesten Grundtons unterbrochen; echte fehlende Beobachtungen bleiben Lücken. Geräte-/Mikrofontest weiter offen.
- Auto-Mikrofon nur mit bereits erteilter Browserfreigabe und laufendem AudioContext; sonst erste bewusste Spielflächen-Berührung oder Mikrofontaste. Manueller Mic-Aus-Schalter deaktiviert den Auto-Start, keine automatische Aufnahme. Browser mit blockiertem Autoplay können nicht umgangen werden.
- Testdomain: sichtbare v4-Kennung; Refresh aus der App räumt ausschließlich den Learn2Sing-Testcache auf, Original-Firebase-Origin unverändert.

## Synth-Pad V5
- Live-FFT 8192, Prüfung auf Bass-Obertöne und verstärkte Oktaven. Synthetische Tests ersetzen keinen Handytest.
- Direkte Farbwahl, C-Tipp für Piano-Oktave, stärkerer Klangverlauf. Mikrofon im laufenden Betrieb über Einstellungen steuerbar.

### Ton-Spur (`Pitch Trace`) — Live-Tracking-Overlay (v2.39)
- **`ANA-11` Ton-Spur (`pitchTrace`)**: Benanntes Overlay für die erkannten Live-Linien, -Punkte, Vocal-Fry-Marker und schwebenden Noten-Badges über dem Live-Spektrogramm. Direkt über den 1-Tipp-Schalter in der Studio-Leiste oder unter `Einstellungen → Zuhören → Ton-Spur` ein-/ausblendbar (standardmäßig an; im aktiven Trainer automatisch eingeblendet). Im Aus-Zustand bleibt das reine Spektrogramm frei von Tracking-Artefakten, während Spektrogramm, Synth-Pad, Live-Sampler und BPM weiterlaufen.
- **Geplante Weiterentwicklung (`Ton-Spur` für Song-Dechiffrierung)**: Stabilere mehrstimmige Melodie-/Bass-Linienführung (Hysterese, Oberton-Unterdrückung, sauberere Stimm-Trennung), damit angehörte Songs gezielt in ihre musikalischen Lines zerlegt werden können.

### Studio Precision, HD-Spektrogramm, Spektrum-Pinsel & A/B-Klavier-Transkription (v2.41)
- **`ANA-12` Dual-Resolution HD-Spektrogramm**: 4 Zeilen/Halbton (433 Viertelton-Zeilen) mit Catmull-Rom-Peak-Interpolation (Live + Offline) sowie Dual-FFT-Pseudo-CQT im Clip-Studio (`8192`-pt Bass/Mitten ≤ 480 Hz + `4096`-pt Höhen ≥ 720 Hz) für gestochen scharfe Akkord- und Oberton-Trennung.
- **`ANA-13` Beruhigte Ton-Spur**: Feste visuelle Hierarchie (Lead-Melodie in `theme.trace`, Harmonie/Begleitung ruhig in `theme.reference`, kein `tone.id % 4`-Farbflackern mehr) sowie geglättete Timbre-Helligkeit (`260 ms` EMA) im Einzelstimmen-Modus.
- **`AUD-22` Spektrum-Pinsel & getrennter Klavier-Snap**: Direktes Antippen/Gleiten über leuchtende Spektrum-Stellen oder Notenblöcke isoliert das Original-Audio als Bandpass-Spotlight (`±2 Halbtöne`) ohne Kasten-Zeichnen (Live-Studio & Clip-Studio). Im Live-Studio bleibt der Magnet ein eigener Schalter. Im Clip-Studio bestimmt die Wiedergabequelle das Antippen.
- **`ANA-14` Synchronisierte A/B-Transkriptions-Wiedergabe (`Original | Klavier (KI) | Mix`)**: `ClipTranscriptionPlayer` spielt Basic-Pitch-Noten + Dynamik (`velocity`) 1:1 synchron zum Clip-Playhead (inkl. Zeitlupe, Rückwärts, A/B-Loop und Live-Umschaltung) über den Yamaha-C5-Konzertflügel ab. Behobener Basic-Pitch-Bug: Decoder strikt auf 88 Tasten (`A0..C8`) geklemmt (verhindert Geisternoten über `C8`).

### Reines Spektrum — Zen- / Kinder-Vollbildmodus (v2.42)
- **`PLT-12` Zen-Modus (`Reines Spektrum`)**: 1-Tipp-Minimal-Vollbildmodus ohne Header, Tabs, horizontale Notenlinien, Achsenbeschriftung, Zielbalken oder Ton-Spur-Overlays — 100 % randloses HD-Spektrogramm zum freien Staunen & Ausprobieren (z. B. auch für Kinder). Unsichtbare Rand-Zoom-Zonen (rechter Rand = Tonhöhen-Pan/Zoom, unterer Rand = Zeitzoom/Scroll) bleiben aktiv. Optionales Klavier über dezente Eck-Taste zuschaltbar.

### 5-Minuten-Live-Puffer, 6-Zeilen-HD-Spektrogramm & Werkzeug-Entkopplung (v2.45)
- **`AUD-23` 5-Minuten-Ringpuffer (300 s)**: `pitchWorklet.ts` nutzt allokationsfreies `Int16Array` (28,8 MB bei 48 kHz) + `LiveSpectrogram` kachelt lazy in 2048-px-GPU-Kacheln (8 Kacheln max.) + `useLiveSampler` ruft nur die für die Geste benötigten Audioframes ab.
- **`ANA-15` 6 Zeilen/Halbton (649 Zeilen) & Theme-harmonische Light-Mode-Paletten**: `spectrumPalette(mode, palette)` erzeugt für jedes der 8 Farbschemata eine eigene, nicht überbelichtete Ink-on-Paper-Palette (`alphaGamma = 1,68`) mit `imageSmoothingQuality = 'high'`.
- **Werkzeug-UX & Bugfixes**: Zen-Ende belässt Browser-Vollbild aktiv; eigenständige Werkzeuge (`Pinsel/Synth`, `Halten`, `Klavier`) direkt in der Zen-Kapsel & bei zugeklapptem Klavier; hauchfeine rechte Rand-Klammer statt breitem Balken; Mikrofon startet nach Rückkehr aus der Aufnahme-Analyse automatisch wieder; kompaktere Clip-Studio-Kopfzeile ohne `(KI)`-Suffix (`Mehrstimmig` als Standard).

### Live-Studio und Clip-Analyse (v2.52)

- Der Flügel spielt feste Halbtöne. Beim Wischen blenden benachbarte Tasten kurz über. Gehaltene Samples behalten den Originalanschlag und nutzen eine kurze, phasenangepasste Schleife in der natürlichen Abklingphase.
- Oud ergänzt die Klangwahl um eine gezupfte Stimme mit kontinuierlicher Tonhöhe im Spektrum. Zuschaltbare Vierteltonlinien dienen als Orientierung bei vergrößertem Tonbereich.
- Die Akkordpads spielen alle sieben Dreiklänge aus zwölf Dur- und zwölf natürlichen Molltonarten. Die Tonartauswahl erscheint mit der Akkordleiste am Klavier.
- Pin im Spektrum und Halten an der Tastatur sind unabhängig. Langes Antippen im Live-Sampler spielt eine temporäre Schleife. Eine Auswahlbox entsteht durch Ziehen. Im immersiven Spektrum zeigen kontrastreiche Linien den Wiedergabepunkt.
- Clip-Studio startet automatisch mit polyphoner Analyse, sobald deren Ergebnis vorliegt. Original, Mix und Klavier regeln die Wiedergabe. Im Klaviermodus bleibt der gesamte Originalpfad stumm. Spektrumausschnitte und Klaviertöne lassen sich durch Tippen oder Halten vorhören.

### Live-Studio und Clip-Analyse (v2.53)

- Studio, Vollbild und Clip-Analyse zeigen direkte Instrumenten-Icons in einzeiligen Leisten. Auf schmalen Displays sind die Leisten horizontal wischbar. Aufnahme und Import bleiben im Live-Studio sichtbar.
- Klaviertöne klingen beim Halten mit der Originalaufnahme aus. Akkordpads nutzen denselben Grundton und Dur/Moll-Modus wie das Tonleitertraining. Mit Halten können mehrere Akkorde aktiviert werden, wobei gemeinsame Töne einmal erklingen.
- Die Oud verwendet zwei leicht gegeneinander verstimmte Karplus-Strong-Saiten mit Plektrum-Position und Korpusresonanzen. Vierteltonlinien erscheinen beim Hineinzoomen automatisch. Das Streicherpad verwendet sanftere Obertöne und leichte Chorusstimmung.
- Horizontales Wischen in der Clip-Analyse spielt vollbandige Stereoausschnitte bei Originaltonhöhe und normalisiert wie die Wiedergabe. Tippen und Halten wählen weiterhin einen Frequenzausschnitt.

### Pinch-Zoom und Live-Werkzeuge

- Spektrogramm-Gesten rasten nach dem ersten deutlichen Bewegungsimpuls auf Zeit oder Tonhöhe ein. Kleine Bewegungen beim Aufsetzen werden ignoriert. Live, Immersive und Clip-Analyse übernehmen höchstens eine Zoom-Aktualisierung pro Bild.
- Dauerhafte Aufnahme-Loops entstehen durch Ziehen mit Box-Select. Schlitz und Pinsel hören Aufnahmen vor, während der Instrument-Pin nur gespielte Töne anheftet. Antippen einer vorhandenen Box oder eines Pins entfernt das Element einzeln.
- Die Rückkehr zur Live-Ansicht sitzt bei den Aufnahme- bzw. Vollbild-Steuerelementen und erscheint beim Zurückscrollen.

### Studio-Oberfläche und Verlauf (v2.55)

- Schlitz, Pinsel und Box werden oben ein- und ausgeschaltet. Die Instrumentenwahl bleibt unten sichtbar. Pin gehört zur Instrumentenebene, die Box hält Aufnahmeschleifen.
- Der Zeitregler folgt dem aufgezeichneten Verlauf. Sein Griff lässt sich nach links in die Vergangenheit ziehen. Tippen auf die Spur versetzt den Ausschnitt, Live springt rechts daneben zurück.
- Die Pinselmarkierung zeigt die eingestellten Filtergrenzen. Die Flanken des Filters lassen benachbarte Frequenzen abgeschwächt durch. Beim Ziehen gegen die Zeit spielt die Vorschau am früheren Zeitpunkt vorwärts. Ruht der Finger, wiederholt sich der Ausschnitt bis zum Loslassen.
- Die Oud klingt länger aus. Die Auswahl des Instruments blendet keine Vierteltonlinien ein.
- Pinch-Zoom blendet die Geometrie in kurzen Schritten ein. Fehlende Live-Spektrogrammspalten über höchstens 40 ms werden interpoliert. Die Analyse bleibt bei 8192 FFT-Punkten und einem 20-ms-Raster.

### Mehrfingerspiel und kompakte Timeline (v2.56)

- Der Live-Canvas spielt mehrere Finger als unabhängige Stimmen. Pinch zum Tonhöhen-Zoom bleibt auf den rechten Rand begrenzt. Zeitfenster und Aufnahmeverlauf werden unten über getrennte, ziehbare Elemente bedient.
- Instrumente, Pin, Magnet und Klaviatur bleiben direkt erreichbar. Die Klaviatur blendet ihre Bedienelemente bei Bedarf als Popover ein. Aufnahme und Import sind auch im Immersive-Modus in der Kopfzeile erreichbar.
- Die Oud hat eine längere Saitendämpfungskonstante und kräftigere Korpusresonanzen. Die Auswahl der Oud blendet keine Vierteltonlinien ein.

### Wischen über Akkord-Pads

- Sieben Akkord-Pads lassen sich antippen oder in einer Bewegung überstreichen. Beim Wischen wechselt der Dreiklang direkt unter dem Finger und klingt nach dem Loslassen kurz aus. Halten schaltet jeden überstrichenen Akkord einmal pro Geste ein oder aus. Gemeinsam genutzte Töne erklingen nur einmal.

### Vollbild und Oud (v2.58)

- Der Live-Knopf hat einen Randabstand und zeigt die hervorgehobene Umrandung am Live-Zeitpunkt. Frequenzlabels und Randgesten enden oberhalb der Fußleiste. Die Instrumente liegen transparent über dem Spektrum, und Klaviatur und Flügel haben unterschiedliche Symbole.
- Die gezupfte Oud hat weniger Saitendämpfung und eine sanft angehobene Abklingphase. Das Ende blendet bis zur Stille aus.

### Zeitzuordnung für Live-Samples (v2.59)

- Schlitz und Selektionspinsel lesen den Zeitbereich aus der zuletzt gezeichneten Ansicht. PCM-Ausschnitte tragen die Audioframe-Grenzen aus dem Worklet. Damit bleibt die Position unabhängig von der Laufzeit der Antwort und von der Länge des Puffers.
- Das Halten lädt denselben Ausschnitt um die berührte Stelle nach und setzt den laufenden Abspielkopf beim Übergang zur Schleife fort. Fehlende Samples werden beim Abspielen begrenzt, ohne auf einen älteren Ausschnitt auszuweichen.

### Klangabstimmung für Live-Samples (v2.60)

- Schlitz, Selektionspinsel und Box-Loops nutzen dieselbe effektive Pegelmessung mit Spitzenbegrenzung. Leises Grundrauschen bleibt leise. Der Frequenzpinsel und die Boxen laufen durch steile Hoch- und Tiefpässe mit sauberem Übergang zum gewählten Band.
- Beim Ziehen folgen überlappende Ausschnitte im 24-ms-Takt. Ähnliche Wellenformen werden vor der Überblendung ausgerichtet. Die Loop-Naht gleicht bei ähnlichen Wellenformen den zusätzlichen Pegel im Überlappungsbereich aus.

### Gehaltener Schlitz und kompakte Kopfzeile (v2.61)

- Ein kurzer Schlitz-Tipp spielt einen Ausschnitt. Gedrückthalten hört die Spalte unter dem Finger ab und folgt der laufenden Aufnahme. Im eingefrorenen Verlauf bleibt der Ausschnitt an der gewählten Stelle. Mit Loslassen endet das Abhören.
- Vollbild und Zen nutzen den verfügbaren App-Viewport. Auf schmalen Displays bleiben Farbpalette und Hell/Dunkel direkt erreichbar. Die Kopfzeile rückt enger zusammen und die Touch-Flächen bleiben mindestens 44 px groß.

### Akkordauswahl und Klaviersustain (v2.62)

- „Akkorde“ an der Timeline öffnet Dreiklänge, Tonart, Halten und die direkte Oktavauswahl in einer kompakten Leiste. Über „Auswahl“ lassen sich die sichtbaren und spielbaren Dreiklänge eingrenzen.
- Die gespielten Akkordtöne leuchten auf der Klaviatur. Ein Strich markiert gehaltene Tasten. Dur/Moll schlägt alle Töne der gehaltenen Dreiklänge erneut an.
- Der Konzertflügel behält seinen gesampelten Anschlag und überblendet beim Halten einen wiederholbaren Abschnitt aus dem Klangkörper bis zum Loslassen.

### Teststand V6 auf Basis v2.62

- „Akkorde“ zeigt sofort alle sieben Stufen. Tippen wählt an oder ab. Punkte zeigen die Auswahl, ein Ring zeigt klingende Akkorde. Halten übernimmt die Auswahl. Im normalen 12-EDO-Studio schaltet „Pad“ die Auswahl auf das Synth-Pad. Vertikal gilt der nächstgelegene gewählte Grundton pro Oktave. Letzte Abwahl schaltet auf Einzelton zurück.
- Live folgen Schlitz und Pinsel dem rollenden Audiopuffer. Beim Zeichnen einer Box bleiben die Achsen stabil. Clips bieten die drei Werkzeuge für Originalaudio bei pausiertem Transport. Werkzeuge erneut antippen für normale Navigation.
- Markenzeile auch mobil sichtbar, Oud mit 18 ms Anschlag und reduziertem Pegel. Handy-Lautsprecher und echte Mikrofone noch gegenprüfen.

### Mobile Bedienung und Klang
Studio startet mit MIDI 24–132. Globale Schalter und vier Tabs sind getrennt. Globale Schalter stehen neben dem Logo. Im Browser-Vollbild bleiben Tabs und Werkzeugleisten sichtbar. Der Hörpinsel folgt frei ohne Notenraster und bietet 2–24 Halbtöne Bandbreite, begrenzt auf den sichtbaren Bereich. Aufnahme-Werkzeuge mit Symbolen sitzen in der horizontal verschiebbaren Klangzeile. Akkordpunkte stehen über der Beschriftung. Die Oud erhält ab C6 bis C7 stufenlos mehr Grundton.
