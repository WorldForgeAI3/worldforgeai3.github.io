# WORLDFORGE AI

WorldForge's existing homepage and Studio now run as one Node.js website. The Studio source files, provider adapters, settings template, styles, scripts, tests, and existing project data are kept directly in this folder.

## Run locally

Use Node.js 22 or newer:

```powershell
npm start
```

Or double-click `start.bat`. Open <http://localhost:4173>, then choose **Create** in the top navigation. Studio requires an existing WorldForge Firebase sign-in and returns signed-out visitors to the login page. Studio API requests verify Firebase ID tokens, and asset URLs require the same signed-in session.

## Studio capabilities

- Project dashboard, browser game editor, live preview, save/load, and standalone HTML export.
- AI chat editor, image generation, Meshy 3D preview/refinement, fal.ai video, and ElevenLabs sound/music.
- Asset uploads and library, local primitive/OBJ export, browser audio synthesis/recording, model status, and usage dashboard.
- Provider actions confirm the provider/model and may use paid credits. Keys stay server-side.

## Provider setup

Copy `.env.studio.example` to `.env`, add only the provider keys and settings you use, and restart the server. Never put provider keys in browser files. The server also reads environment variables supplied by the hosting provider. See the Model Hub in Studio for provider status.

## Deploy

`render.yaml` and `package.json` configure a single Node web service that serves both the main site and `/studio/`. Connect this repository to Render and deploy the blueprint. GitHub Pages cannot run this Node API server; it only publishes static files.

Render's free service is suitable for a preview, but its filesystem is temporary and the service can sleep while idle. Studio projects, settings, jobs, and generated/uploaded assets are stored on the server filesystem, so a free-service restart can discard changes. Use persistent storage before treating the hosted Studio as durable. Add the deployed hostname to Firebase Authentication's authorized domains; for a custom `worldforge.ai` domain, configure that hostname and its DNS at the hosting provider.

## Tests

```powershell
node --check server.js
node --check studio-server.js
node --check studio.js
node --check provider-registry.js
npm test
```

The provider adapter tests use mocked requests and do not call paid APIs. Provider-backed generation requires real provider credentials; the local editor, preview, primitive/OBJ tools, and browser synthesizer do not.
