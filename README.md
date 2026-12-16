# Learn2Sing

![BuiltWithAI](https://img.shields.io/badge/BuiltWithAI-Learn2Sing-8a5ba0)

[Open Learn2Sing](https://learn2sing.web.app)

Learn2Sing is a browser studio for practicing pitch. Sing or hum along with a piano, follow your pitch on a live canvas, or use the Trainer to hold a target before moving on. The app supports German and English, international and German note spelling, and installation as a progressive web app.

Audio stays on your device. The browser handles microphone processing and saves recordings, settings and practice history in IndexedDB. The app has no trackers or analytics. You can export a numeric practice summary from the Info dialog and decide where to share it.

## Run locally

Use Node.js 20.19+ on the 20.x line or Node.js 22.12+.

```sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
```

The development server serves the app on localhost. A remote host needs HTTPS for microphone access. The production build writes a static site to `dist/`, ready for Firebase Hosting.

## How it fits together

- `src/audio/` handles Web Audio, pitch detection in an AudioWorklet, synthesis and recording.
- `src/curriculum/` defines exercises and evaluates practice.
- `src/storage/` stores browser data and builds the numeric practice export.
- `src/ui/` supplies the React interface and pitch canvas. `src/i18n/` holds German and English copy.

The audio, curriculum and storage modules are independent of React and the user interface. See [the project blueprint](PROJECT_BLUEPRINT.md) for the architecture and [the curriculum](CURRICULUM.md) for the teaching approach.

## Fork and remix

Learn2Sing is a work in progress built with help from AI. Fork it, change how you practice, or use it as a starting point for your own app. The code is available under the [MIT License](LICENSE).
