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

1. ~~Info-Button direkt im Header wiederherstellen~~ — **Erledigt** (inkl. Light/Dark/Auto-Toggle & DE/EN-Switch direkt im Header, 360/390-px-tauglich mit 44×44-px-Flächen).
2. ~~Gehaltene Pianotöne verlieren an Lautstärke~~ — **Erledigt** (`sustained: true` für gedrückte Tasten + konstante Hüllkurve & Obertöne bei `warmPiano` im Halten/Drücken, natürliches Abklingen beim Loslassen, Regressionstest in `tests/synth.test.ts`).
3. ~~Synth-Pad-Tonanzeige & Vollbild~~ — **Erledigt** (Pill höher über dem Finger `hy - 66`, nur `Note · Hz` ohne `+ct`, echtes Full-Height-Fullscreen inkl. `app-fullscreen` + ausgeblendeter Tab-Leiste).
4. Tiefe Akkorde am Gerät testen. Signalweg von audioEngine über spectrogram, musicMelody und fundamentalTracks bis PitchCanvas prüfen. FFT 8192 kann zusätzliche Verzögerung verursachen. Testfälle in tests/musicMelody.test.ts.

## Verhalten erhalten

Pad und Piano müssen gleichzeitig und unabhängig klingen, auch bei gleicher Tonhöhe und Oktaven. Schwebungen erhalten. Vertikales Glissando, horizontaler Klangverlauf, C-Tipp, Drag und Pinch testen. Trainer bleibt monophon. Manuelles Mikrofon-Aus respektieren. Keine automatische Speicherung. Aufnahmen und Einstellungen bei Updates erhalten.

## Hosting

Produktion ist https://learn2sing.web.app/ im Firebase-Projekt learn2sing. Testseite ist https://learn2sing-synth-pad-test.daveporkins.chatgpt.site/ . Git-Merge und Hosting sind getrennte Schritte. Vor Veröffentlichung den geprüften Commit und das aktive Firebase-Konto kontrollieren. Für die freigegebene V5 nach erfolgreichem Build aus dem Repo-Stamm mit berechtigtem Konto ausführen.

```sh
npx firebase-tools deploy --only hosting --project learn2sing
```

Danach ausgelieferte JS- und CSS-Dateinamen mit dist/index.html vergleichen und die App über die Produktionsadresse neu öffnen. Keine Nutzerdaten löschen.
