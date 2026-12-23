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
| `AUD-09` | **Pitch-Canvas mit Laser-Spitze, BPM-Raster und Auto-Zoom** | 2.15 | `done` | Auto/Voll, 30–200 BPM (Standard 200), Zeitfenster 3,4–5,4 s. Die Gesangsspur überbrückt hörbare Messlücken unter 175 ms. Stille, Referenztreffer und bestätigter Fry trennen die Linie sofort. Bestätigte Oktavsprünge erscheinen ohne zusätzliche Wartezeit. Die Überbrückung gilt nur für die Darstellung. |
| `AUD-10` | **Trennung Lautsprecher und Stimme in Stats** | 2.15 | `done` | Die Routine verwirft als Referenz klassifizierte Messungen. 250 ms Mindesthaltedauer für `minMidi` und `maxMidi` schützen vor Ausreißern. Der Musikmodus zählt nicht zur Routine. |
| `AUD-11` | **Mikrofon Auto-Reconnect, Wake Lock & Gerätewahl** | 2.2 | `done` | Wake Lock im Vordergrund, automatischer Mic-Neustart nach Multitasking bei erteilter Berechtigung und Audio-Gerätewahl in `⚙` mit Browser-Unterstützung für die Lautsprecherwahl. Schreibgeschützte Live-Telemetrie über `window.__learn2singDebug`. |
| `AUD-12` | **Studio mit Klavier und Trainer** | 2.7 | `done` | Die Trainer-Zeile gruppiert Übungswahl und Optionen links sowie Start/Stopp und Tonschritte rechts. Dur, Moll und Pent sowie der zuletzt gespielte Klavierton ändern Raster und Übung sofort. Die Oktavwahl aktualisiert auch den Tonleiter-Grundton. Der Hinweis zur Tonauswahl steht direkt über dem Trainer- und Klavierbereich. |
| `AUD-13` | **Gemeinsame Haltestimme für Piano und Trainer** | 2.5 | `done` | Piano und Trainer teilen eine Haltestimme. Bei gleicher Tonhöhe und Klangfarbe läuft der Oszillator bei der Übergabe weiter. Ton- und Klangwechsel blenden weich über, und Oszillatoren stoppen nach der Ausblendung. |
| `AUD-14` | **Lautsprecher-Modus und Einklang** | 2.15 | `done` | Bei ruhender Referenz bis ±8 Cent gilt eine reichere Obertonstruktur oder eine Kombination aus Pegelanstieg und anhaltender Tonhöhenbewegung als Stimmhinweis. Bis ±22 Cent braucht es stärkere H2–H4 und höheren Pegel. Tests sichern reine Pegelsprünge um Faktor 1,7 und 2 ab. |
| `AUD-15` | **Live-Musik-Modus mit bis zu drei Tönen** | 2.15 | `done` | Bis +8 dB zusätzlicher Gain, Spektrogramm von −88 bis −26 dBFS. Tracker und Spektrogramm teilen pro 20-ms-Zeitfenster einen FFT-Abruf. Der Tracker bewertet Grundtöne von 110–1046 Hz, schwächt gemeinsame Harmonische ab und zeigt neben dem Melodielaser bis zu zwei dezente Marker. Ohne neue Beobachtung endet der Hauptton spätestens nach 120 ms. Trainer und Stimm-Analyse pausieren. |
| `AUD-16` | **Aktive Einklangsprüfung über Lautsprecher** | 2.18 | `done` | Beim Trainer-Dauerton spielen H1/H3 und H2/H4 auf getrennten Bussen mit exakten Frequenzverhältnissen. Die automatische Oktavprobe blendet H1/H3 mit 30-ms-Rampen kurz aus. H2/H4 klingen weiter. Der Worklet vergleicht Mikrofon und Synth per I/Q-Analyse und prüft nach 260 ms das Restsignal mit Halbperioden-Kammfilter und MPM. Eine Phasenumkehr steht als zusätzliche Probe zur Verfügung. Für abweichende Tonhöhen verwendet er einen Vierperioden-Kammfilter und Kerbfilter. Trainer und Routine pausieren während der Prüfung und bei Unsicherheit bis 110 ms. Zum Abschluss im Einklang braucht der Trainer eine frische Messung während der Oktavprobe. Freies Klavier und Kopfhörer behalten ihre Klangfarben. |
| `AUD-17` | **Interaktives Pan- & Zoom-Spektrogramm (Live & Clip)** | 3 | `planned` | Vertikales Scrollen/Pannen durch den bereits berechneten C1–C8-Bereich (MIDI 24–108) sowie unabhängiges vertikales & horizontales Zoomen (Zeitdichte getrennt von BPM). Drei Ansichtsmodi: *Auto/Voll* mit temporärem „Soft-Peek“ (federt beim Singen anderer Tonlagen zurück + `Fit`-Button gegen Hängenbleiben) und expliziter *Manuell*-Modus (eingerastet). Desktop: Ziehen/Mausrad für Oktaven, `Ctrl+Rad` für Frequenz-Zoom, `Shift+Rad` für Zeitdichte + kompakte Buttons. |
| `AUD-18` | **Live-Ton-Inspektion & Piano-Aufleuchten** | 3 | `planned` | Erkannte Live-Töne leuchten in Echtzeit auf den Klaviertasten auf. Ein Tipp direkt ins Live-Spektrum spielt die entsprechende Tonhöhe isoliert auf dem Referenz-Synth ab (später optional: kurzer RAM-Ringpuffer für Sofort-Abhören einer Live-Stelle). |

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
| `ANA-11` | **Neuronale Polyphonie-Transkription im Clip-Studio (z. B. `Basic Pitch`)** | 3+ | `experiment` | Nutzerfeedback an realen Bach-/Beethoven-/Mozart-Klavieraufnahmen zeigt: Reine FFT-Heuristiken (`ANA-09`) erzeugen bei Akkorden, Pedalhall und Obertönen zu ungenaue/verrauschte Blöcke im Diagramm. On-Demand-WASM/ONNX-Modell (z. B. Spotify `Basic Pitch` im Web Worker) für wirklich notengenaue polyphone Klavier- & Melodie-Erkennung ohne App-Bloat. |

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
| `DID-18` | **Mikrotonalität (24-EDO, Maqam, freie Stimmung & Mikroton-Keyboard)** | 4 | `backlog` | Pitch-Engine misst bereits stufenlos in Hz/Cent; für mikrotonale Instrumente & Traditionen bräuchte es Stimmungstabellen (z. B. 24-EDO Vierteltöne, Maqam, Scala `.scl`), mikrotonale Rasterlinien/Labels sowie eine spielbare Mikroton-Klaviatur oder ein stufenloses Ribbon/Isomorph-Pad über den vorhandenen Hz-Synth. |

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
| `PLT-12` | **Einklappbarer Practice-/Trainer-Modus & sichtbarer Audio-Import** | 3 | `planned` | Trainer-Zeile gezielt ein-/ausklappbar machen (Standard frei / mehr vertikaler Platz fürs Spektrogramm, Klavier bleibt sichtbar; Tonleiter-Achse zeigt sauber nur relevante Tonart-Töne). Lokaler Audio-Import (`Audio öffnen`, existiert bereits in *Aufnahmen*) prominenter auffindbar machen. |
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
