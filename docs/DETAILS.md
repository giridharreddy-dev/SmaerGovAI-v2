# SmartGovAI v2 (Node.js / Express) — Detailed Capabilities, Setup & Security

> Detailed capabilities breakdown, directory map, environment configuration, and security rules moved from `README.md`.

## Key Capabilities & Features

### 1. Gemini AI Healthcare Specialist (`SchemeChatbot`)
- **Multi-Turn Intelligence:** Interactive AI assistant with model speed modes (**Fast / Flash Lite**, **General / 3.5 Flash**, **In-Depth / Pro Preview**).
- **Domain Guardrails:** Queries are scoped to healthcare welfare schemes; verify final terms against official government sources.
- **UI & Transcript Export:** Streaming typing feedback, smooth scrolling, and one-click `.txt` chat transcript export including helplines (`108`, `104`, `102`).

### 2. Voice-Enabled NLP Search & Filtering
- Voice-to-Text (`🎤`) supporting spoken Telugu (`te-IN`) and English queries.
- Fuzzy client-side NLP tokenizer (`public/js/scheme-nlp-search.js`) + `localStorage` recent search history.

### 3. React Analytics Dashboard (`analytics.ejs`)
- Pre-compiled Recharts bundle (`public/js/recharts-dashboard.bundle.js`, built with `esbuild` from `src/dashboard/index.jsx`) visualizing hospital empanelment, districts, procedures, and scheme metrics.

### 4. Interactive Hospital Locator & Offline PWA
- Leaflet.js + OpenStreetMap geolocation lookup (`routes/facilityRoutes.js`) with Haversine distance calculation and district filtering.
- Service Worker (`public/service-worker.js`) caching assets and offline catalogs, plus instant dynamic Telugu/English UI toggle (`public/js/i18n.js`).

## Directory Structure

```text
SmaerGovAI-v2/
├── server.js                      # Express 5 server (API routes, Gemini proxy, NLP retrieval)
├── package.json                   # Dependencies, build, lint & Jest test scripts
├── PROJECT_ARCHITECTURE.md        # Codebase architecture overview
├── docs/                          # Architecture, User Guide, Firebase Deployment, Details
├── views/                         # EJS templates (portal.ejs, analytics.ejs, offline.ejs, admin_login.ejs)
├── public/                        # Static assets, CSS, client JS, Recharts bundle, Service Worker
├── src/dashboard/                 # React Recharts source (index.jsx)
├── routes/                        # adminRoutes.js, facilityRoutes.js
├── services/                      # aiService, audioService, cacheService, dbService, securityUtils
└── tests/                         # Jest & Supertest test suite
```

## Environment Configuration (`.env`)

Copy `.env.example` to `.env` before running:
```env
NODE_ENV=development
PORT=3000
HOST=0.0.0.0
ADMIN_TOKEN=replace-with-strong-random-admin-token
SESSION_SECRET=replace-with-strong-random-session-secret
CORS_ORIGIN=http://localhost:3000
GEMINI_API_KEY=your_gemini_api_key_here
MAX_PDF_PAGES=30
```

Obtain a Gemini API key from [Google AI Studio](https://aistudio.google.com/). When Firestore credentials (`GOOGLE_APPLICATION_CREDENTIALS` or `FIREBASE_SERVICE_ACCOUNT_JSON`) are not configured, `dbService.js` degrades gracefully to local JSON catalogs under `data/`.

## Security, Privacy & Compliance

- **Zero-Trust Firestore Rules:** `firestore.rules` denies direct client SDK reads/writes (`allow read, write: if false;`), routing writes through server-side Express + `firebase-admin`.
- **Express 5 Middleware Hardening:** Helmet security headers, `x-powered-by` disabled, explicit `CORS_ORIGIN` allowlist, per-route `express-rate-limit`, `httpOnly`/`sameSite` session cookies (`smartgov.sid`), timing-safe `ADMIN_TOKEN` comparison, CSRF protection, upload MIME/magic-byte validation, and SSRF protection on `/api/proxy-portal`.
- **Client Isolation:** User eligibility answers and search histories remain strictly inside browser `localStorage`.
