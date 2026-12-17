# SmartGovAI Health Portal (v2 — Node.js / Express)

[![Version](https://img.shields.io/badge/version-2.0.0-blue.svg)](#)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-success.svg)](#)
[![React](https://img.shields.io/badge/React-19.x-61dafb.svg)](#)
[![Gemini API](https://img.shields.io/badge/Gemini%20API-%40google%2Fgenai-8e44ad.svg)](#)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

An offline-resilient, bilingual (Telugu & English) Node.js + Express + EJS public health welfare advisor featuring **Gemini AI chat & PDF simplification**, **React / Recharts analytics**, **Leaflet hospital locator**, **Edge Neural TTS**, and **PWA caching**.

> Hosted AI Studio interface: https://smartgovai.ai.studio · See [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) for the file map.

## Technology Stack

| Area | Stack |
|---|---|
| Backend | Node.js `>=18`, Express 5, `express-rate-limit`, `helmet`, CSRF & SSRF guards |
| Frontend & Charts | EJS templates, Vanilla ES6 JS, Tailwind/CSS, React 19 + Recharts (`esbuild` bundle), Leaflet.js |
| AI, Audio & Storage | `@google/genai`, Edge TTS & Web Speech API, Service Worker, Firebase Firestore / local JSON fallback |

## Quick Start

```powershell
git clone https://github.com/giridharreddy-dev/SmaerGovAI-v2.git
cd SmaerGovAI-v2
npm install
# Copy .env.example to .env and configure SECRET/GEMINI_API_KEY
npm run build
npm run dev
```

Visit `http://localhost:3000`. Run `npm run lint` and `npm test` to verify.

## Documentation

- [Detailed Capabilities, Directory & Security Guide](docs/DETAILS.md)
- [Architecture Specification](docs/ARCHITECTURE.md)
- [Complete File Architecture](PROJECT_ARCHITECTURE.md)
- [User Guide](docs/USER_GUIDE.md)
- [Firebase Deployment](docs/FIREBASE_DEPLOYMENT.md)

## License

Licensed under the [MIT License](LICENSE). Verify official scheme eligibility with government portals.
