# Learn2Sing – Übergabe an T3 Code

Ausgangspunkt ist main nach PR #1. Der getestete App-Stand liegt in d43b1aac. V5 bezeichnet die Synth-Pad-Testiteration. Die Versionsmarke erscheint nur auf der Testdomain.

## Einstieg

Arbeitskopie auf lokale Änderungen prüfen, main per Fast-forward aktualisieren und für den nächsten Bugfix einen eigenen Branch verwenden. AGENTS.md, PROJECT_BLUEPRINT.md, CURRICULUM.md und FEATURE_CATALOG.md lesen. React, TypeScript und Vite. Mit Node 24 getestet.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

429 Tests bestanden für V5. Mobile Chromium-Simulation mit synthetischem Audio. Echte Android-Mikrofone, Lautsprecher und Latenz weiter prüfen.

## Nächster Bugfix

1. Info-Button direkt im Header wiederherstellen (src/ui/App.tsx, styles.css). Bestehendes InfoModal und Zugang über Einstellungen behalten. Bei 360 und 390 px auf Platz für Farbauswahl und Vollbild prüfen.
2. Gehaltene Pianotöne verlieren laut Gerätetest an Lautstärke. In src/ui/PianoBar.tsx und src/audio/synth.ts die Hüllkurve und Obertöne für gedrückte Taste und Halten-Modus getrennt über mehrere Sekunden messen. Natürliches Abklingen nach Loslassen erhalten.
3. Tiefe Akkorde am Gerät testen. Signalweg von audioEngine über spectrogram, musicMelody und fundamentalTracks bis PitchCanvas prüfen. FFT 8192 kann zusätzliche Verzögerung verursachen. Testfälle in tests/musicMelody.test.ts.

## Verhalten erhalten

Pad und Piano müssen gleichzeitig und unabhängig klingen, auch bei gleicher Tonhöhe und Oktaven. Schwebungen erhalten. Vertikales Glissando, horizontaler Klangverlauf, C-Tipp, Drag und Pinch testen. Trainer bleibt monophon. Manuelles Mikrofon-Aus respektieren. Keine automatische Speicherung. Aufnahmen und Einstellungen bei Updates erhalten.

## Hosting

Produktion ist https://learn2sing.web.app/ im Firebase-Projekt learn2sing. Testseite ist https://learn2sing-synth-pad-test.daveporkins.chatgpt.site/ . Git-Merge und Hosting sind getrennte Schritte. Vor Veröffentlichung den geprüften Commit und das aktive Firebase-Konto kontrollieren. Für die freigegebene V5 nach erfolgreichem Build aus dem Repo-Stamm mit berechtigtem Konto ausführen.

```sh
npx firebase-tools deploy --only hosting --project learn2sing
```

Danach ausgelieferte JS- und CSS-Dateinamen mit dist/index.html vergleichen und die App über die Produktionsadresse neu öffnen. Keine Nutzerdaten löschen.
