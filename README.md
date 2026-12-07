# Cyclical (React + TypeScript rebuild)

This is a rebuild of Cyclical in React 19 and TypeScript. Cyclical plans ride and run training routes in Singapore, finds pools and gyms, and has an AI coach. The original vanilla-JS app's README describes the features, data and algorithms, which this rebuild keeps. [ARCHITECTURE.md](ARCHITECTURE.md) covers the layout, module ownership, the store and the services.

## Run it locally

```bash
npm install
cp .env.example .env.local   # then set VITE_MAPBOX_TOKEN (a public pk. token)
npm run dev
```

Open http://localhost:5173/ for the landing page or http://localhost:5173/app.html for the app.

## Commands

```bash
npm test            # vitest (src/**/*.test.ts) and the coach Worker's node:test suite
npm run typecheck   # tsc --noEmit (strict)
npm run build       # type check, then the Vite build into dist/ (base /cyclical/; BASE_PATH=/ for root hosting)
```

Node 24 is needed: the Worker tests import the root `lib.js` shim, which loads the TypeScript library directly.

GitHub Pages deploys from `.github/workflows/pages.yml`. It writes `VITE_MAPBOX_TOKEN` from the `MAPBOX_TOKEN` repository secret.
