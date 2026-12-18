# Cyclical rebuild: architecture and ownership

This is a React 19 + TypeScript (strict) rebuild of the original vanilla-JS app in `cycle-routes/`. The aim is behaviour parity: the same features, copy, data sources and algorithms. It is a Vite multi-page app:

- `index.html` is the landing page, entry `src/main-landing.tsx`.
- `app.html` is the planner, entry `src/main-app.tsx`.

Production builds use the base `/cyclical/` (GitHub Pages). Set `BASE_PATH=/` to serve from the root, as `vercel.json` does.

Six port agents work in parallel. **Each agent edits only the directory it owns.** Everything marked *scaffold* below is shared; don't edit it. If you need a new store field, service method or slot, put it in your report so it can be added in one place. `package.json` is frozen: no new dependencies.

## Directory layout and ownership

| Path | Owner | What |
|---|---|---|
| `index.html`, `app.html` | scaffold | Page shells: the pre-paint theme script (kept inline), fonts, favicon and `#root` |
| `src/main-app.tsx`, `src/main-landing.tsx` | scaffold | Entries: global CSS, `initTheme()` and the root render |
| `src/config.ts`, `src/vite-env.d.ts`, `.env.example` | scaffold | `CFG` from `VITE_*` env vars (see Config) |
| `src/firebase-config.ts` | scaffold | Copy of `firebase-config.js` (public identifiers, not secrets) |
| `src/lib/` | scaffold | Typed port of `lib.js`. Import with `import * as L from "../../lib/index.ts"` |
| `src/lib/lib.test.ts` | scaffold | Vitest port of `tests/lib.test.js` (51 tests) |
| `lib.js` (root) | scaffold | Shim that re-exports `src/lib/index.ts` for the unchanged `coach-worker/test` and `tests-firebase` |
| `src/theme/` | scaffold | `theme.ts` (port of `theme.js`: `useTheme`, `applyTheme`, the `themechange` event) and `ThemeToggle.tsx` |
| `src/styles/app.css` | scaffold | `styles.css`, copied verbatim |
| `src/styles/shell.css` | scaffold | `#root, .slot { display: contents }`, so the original body grid still works |
| `src/shared/` | scaffold | `html.ts` (`escapeHtml`, `dataUrl`, `isPhone`), `storage.ts` (frozen localStorage keys), `Card.tsx` (collapsible card, `expandSection`), `places.ts` (`geocode`, `reverseGeocode`, `markerEl`), `PlaceSearch.tsx` (the search box with suggestions) |
| `src/app/` | scaffold | `types.ts`, `store.ts`, `constants.ts` (`MODES`, `CLIMBS`, `SG_CENTRE`), `slots.tsx`, `AppShell.tsx`, `Credits.tsx` |
| `src/modules/planner/` | planner agent | Entry `Planner.tsx` |
| `src/modules/conditions/` | conditions agent | Entry `Conditions.tsx` |
| `src/modules/live/` | live agent | Entry `LiveSession.tsx` |
| `src/modules/coach/` and `src/modules/account/` | coach and account agent | Entries `Coach.tsx` and `Account.tsx` |
| `src/landing/` | landing agent | Entry `Landing.tsx`. `landing.css` is index.html's inline `<style>`, extracted verbatim |
| `src/modules/training/` | training agent | Entry `Training.tsx` (new: Garmin and training) |
| `public/` | scaffold | `data/*` (unchanged datasets), `favicon.svg`, `apple-touch-icon.png`, `.nojekyll` |
| `coach-worker/`, `firestore.rules`, `firebase.json`, `.firebaserc`, `tests-firebase/`, `scripts/` | unchanged copies | `scripts/build.mjs` is the old static build and is no longer used (Vite replaces it) |

Inside your own directory you can create any files you like: components, hooks, CSS modules, and helpers with their own `*.test.ts` under `src/`.

## How a module plugs in

1. **One top-level component.** `AppShell` mounts each module's entry component exactly once, so effects and timers run once.
2. **Slots for the markup.** The shell renders app.html's skeleton with empty `display: contents` slot targets wherever the original put a module's markup. A module renders into its slots with `<InSlot name="...">`, from `src/app/slots.tsx`. One component can fill several slots.
3. **State.** Read and write the shared state through `src/app/store.ts`:
   - `useAppState(selector)` reads a slice. Return existing values only; don't build new objects inside a selector.
   - `setAppState(patch | fn)` writes.
   - `updateSlice(key, partial)` updates a nested slice.
   - `getAppState()` reads the state in handlers.
4. **Non-reactive handles** live in `appRefs`: `map`, `segIndex`, `vertexGrid`, `shelter`, `roads`, `stopGrid` and `pickCb`. Read them in effects and handlers, never during render.
5. **Services.** Modules call each other through services. The owner calls `registerService(name, impl)` once, from an effect (it returns the unregister function). Callers use `getService(name)` or `useService(name)`. Both can return `null`, so always handle it. The interfaces are in `types.ts`.
6. **Map layers.** The planner creates the map, sets `appRefs.map` and sets `mapReady`. It bumps `mapStyleVersion` after every `style.load` (theme switches call `map.setStyle`). Other modules add or refresh their sources, layers and markers in an effect keyed on `mapStyleVersion`.
   - To keep the original layer stacking, the planner's `addLayers` still creates the empty `homeleg` source and layer, in the original order: after `route`, before `roads`.
   - Conditions fills that source with `map.getSource("homeleg").setData(...)`.
   - The wx chips, bail-out chips, home marker and live-session markers are HTML markers owned by their modules.

### Slots (in DOM order)

| Slot | Owner | Original markup |
|---|---|---|
| `planner.form` | planner | `<form id="form">`: mode switch, card 1 "Where you ride" (`h-where`), card 2 `#targetCard`, `#buildBox` |
| `planner.pools` | planner | `#poolsCard` |
| *(shell)* `#results` card | scaffold | Card frame "Your routes", step 3. Hidden while there are no routes or in swim mode. Its body holds the next five slots |
| `conditions.banner` | conditions | `#wetBanner` |
| `planner.routes` | planner | `#routeList` |
| `live.box` | live | `#liveBox` |
| `conditions.bailouts` | conditions | `#bailBox` |
| `planner.elevation` | planner | Elevation sub-head, `#profile` canvas, `#gpx` |
| `training.panel` | training | New card(s), after the results |
| `conditions.home` | conditions | `#homeCard` |
| `conditions.weather` | conditions | Weather card (`h-wx`) |
| `planner.layers` | planner | Map layers card (`h-layers`) |
| *(shell)* Data and credits | scaffold | `h-credits` (`src/app/Credits.tsx`) |
| `planner.map` | planner | `<div id="map">`, which fills `.map-wrap` |
| *(shell)* `.top-actions` | scaffold | Holds the theme button, then the next two slots |
| `topbar.account` | account | `#accountBtn` |
| `topbar.coach` | coach | `#coachBtn` |
| `topbar.training` | training | New: `#trainingBtn`, opens and scrolls to the Training card |
| `account.dialog` | account | `#authDialog` |
| `coach.panel` | coach | `#coachPanel` |
| `planner.gyms` | planner | `#gymBtn` and `#gymPanel` |
| `planner.legend` | planner | `#legend` |
| `training.overlay` | training | Optional full-screen or overlay view |

Use `<Card collapseKey=... headingId=...>` from `src/shared/Card.tsx` for side-panel cards. `collapseKey` must be the original card's id or `aria-labelledby`, so saved collapsed states carry over: `h-where`, `targetCard`, `poolsCard`, `results`, `homeCard`, `h-wx`, `h-layers`, `h-credits`. To open a card, call `expandSection(key)`.

## Store fields (`AppState` in `src/app/types.ts`)

| Field | Written by | Notes |
|---|---|---|
| `mode` | planner | Ride, run or swim |
| `start`, `end` | planner | `Place { p, label }`. The coach reads the label, as the original read the input text |
| `home` | conditions | Saved to localStorage `home`. Account applies the remote copy through `ConditionsService.setHome(..., { remote: true })` |
| `pick` | planner | `"start" \| "end" \| "home" \| "obstacle" \| null`. Live uses `PlannerService.setPick("obstacle", cb)` |
| `target` | planner | `{ distanceKm, gainM, sliderMaxKm }` |
| `prefs` | planner | `{ speedKmh, paceText, preferPaths, preferRoads, preferShelter }`. Initialised from `ridePrefs` and `preferShelter` |
| `layers` | planner | The Map layers toggles. Conditions reads `bail` and `wx` |
| `routes`, `selected`, `want` | planner | Candidate routes (typed `Route`, after `analyse()`) and the selected index. Live replaces the selected route through `PlannerService.replaceRoute` |
| `status`, `building`, `minDistanceKm` | planner | The build status line |
| `pathsLoaded`, `facilities` | planner | Pools and gyms GeoJSON |
| `wx2`, `wx24`, `live`, `liveSummary` | conditions | data.gov.sg forecasts and live observations |
| `busStops`, `busStopsError`, `homeLeg`, `bailOuts` | conditions | Conditions also sets `appRefs.stopGrid` |
| `incidents`, `liveActive` | live | |
| `collapsed` | `shared/Card` | |
| `coachOpen` | coach | |
| `gymPanelOpen` | planner | |
| `theme` | `theme.ts` (store listens) | Read-only for modules. Switch with `applyTheme` or `toggleTheme` |
| `mapReady`, `mapStyleVersion` | planner | |
| `user`, `accountReady` | account | `AuthUser { uid, email, displayName, photoURL }` |
| `garmin` | training | `{ connected, syncing, lastSync, error, readiness, wellness[], activities }`. The types follow run_bro's `DailyWellness` and `Readiness` |

The derived helpers `selectedRoute(s)` and `finishPlace(s)` are exported from `store.ts`.

## Services (`Services` in `types.ts`)

The services replace the original's bridge objects: `coachApi` (app.js 1662-1742), the `initLive({...})` argument (1759-1788) and the `initAccount({...})` argument (1795-1817, hooked up at 1818).

| Service | Implemented by | Used by |
|---|---|---|
| `planner` | planner | coach (`buildRoute`, `showPools`, `showGyms`, `facilities`), live (`directions`, `analyse`, `replaceRoute`, `selectRoute`, `snapToPaths`, `setPick`, `profileFor`) |
| `conditions` | conditions | coach (`weatherOutlook`, `cachedOutlook`), live (`liveData`, `nearestStop`, `nearestArea`), account (`setHome`), anyone (`wxFetch`, the shared 1.2 s data.gov.sg queue) |
| `live` | live | coach (`status`, `propose`, `note`), planner (`routeChanged` after a route is selected or replaced), conditions (`isActive`, `evaluate` after `loadLive`) |
| `coach` | coach | live (`liveAlert`), account (`getState`, `setState`, `reset`) |
| `account` | account | coach (`changed("coach")` on save), conditions (`changed("home")`, except when `remote`) |
| `training` | training | coach (`coachSummary()` for readiness-aware plans, if the coach agent wires it in) |

## Which original code each module ports

Line numbers are from `cycle-routes/app.js` (1825 lines). Each range belongs to exactly one owner.

### Planner: `src/modules/planner/`

- **1-38:** imports, `CFG`, `CLIMBS`, `MODES` and `state`. Already moved by the scaffold into `src/app/constants.ts` and the store. The planner uses them.
- **40-130:** map setup, the theme style swap (`themechange` → `setStyle`), `setData` and `addLayers` (paths, alts, route, the empty homeleg, roads, shelter, parking).
- **146-183:** the `zoom-low` class, the parking and alts click and hover listeners, and the map click (`pick` and `pickCb`).
- **184-322:** places. `markerEl`, `geocode` and `reverseGeocode` are already in `src/shared/places.ts`, and `wireSearch` is `src/shared/PlaceSearch.tsx`. The planner owns `setPlace`, `updateHint`, `setPick`, `#locate`, `#pickEnd` and the start and finish search boxes.
- **323-387:** form controls (`pairRange`), the minimum distance for point-to-point routes (`clampDistance`, `updateMinDistance`) and `status()`.
- **388-408:** `loadData` (cycling paths and bicycle parking).
- **409-510:** sheltered walkways, legend, the shelter layer preference and ride preferences (paths and main roads).
- **511-625:** ActiveSG pools and gyms: the list, markers, popups and gym panel.
- **1179-1215:** elevation from terrain tiles.
- **1216-1423:** routing (`directions`, `snap`, `makeSeeds`, `addClimb`, `runSeed`, `pool`, `analyse`) and the form submit (build routes).
- **1424-1501:** results (`altFeatures`, `selectedFeatures`, `selectRoute`, `renderRouteList`).
- **1502-1552:** `setMode`.
- **1553-1602:** `drawProfile` and Download GPX.
- **1706-1741:** `coachApi.facilities`, `buildRoute`, `showPools` and `showGyms`, as `PlannerService`.
- **Boot, 1743-1751:** `updateHint`, `updateLegend`, the roads layer, `loadData` (then the optional layers) and `loadFacilities`.

### Conditions: `src/modules/conditions/`

- **131-145:** wx chip markers (`renderWxMarkers`).
- **626-858:** Getting home: `setHome`, `restoreHome`, `loadBusStops`, `renderHome`, the home leg (it draws into the planner's `homeleg` source), `transitLink`, live buses and taxis.
  - The `onUserDataChange` and `applyingRemote` semantics (642-653) become `AccountService.changed("home")` plus the `remote` option.
- **859-937:** bail-out points, their list, the 🚏 chips and their popups.
- **938-964:** the data.gov.sg queue (`wxFetch`, 1.2 s spacing) and `loadWeather`.
- **965-994:** live rain, lightning and flood alerts (`loadLive`).
  - At the end of `loadLive`, the original refreshed incidents and called `live.evaluate()`. Now conditions calls `getService("live")?.evaluate()`, and live refreshes its own incidents.
- **1006-1178:** `livePoints`, `renderLive`, `shortForecast`, `forecast2h`, `nearestArea`, `renderNow`, `renderWeather` and `renderBanner`.
- **1641-1661 and 1684-1705:** `fourDayOutlook` and `coachApi.weatherOutlook`, as `ConditionsService`.
- **Boot, 1752-1754, plus the timers at 1819-1825:** `loadWeather`, `restoreHome` and `loadBusStops`. The timers are buses and taxis every minute (while the home card is open), weather every 10 minutes, and live every 2 minutes (paused while hidden).

### Live session: `src/modules/live/`

- **`live.js`:** all 405 lines.
- **995-1005:** `loadIncidents` (the Worker's `/incidents`).
- **1758-1792:** the `initLive` bridge and the coach's live hooks. These are now service calls (see Services).
- **`selectRoute`'s `live.routeChanged()` (1458):** becomes the planner calling `getService("live")?.routeChanged()`.

### Coach: `src/modules/coach/`

- **`coach.js`:** all 685 lines.
- **1662-1683:** `coachApi.coachUrl`, `escapeHtml`, `isPhone`, `cachedOutlook` and `context()`. `context()` is rebuilt from the store: today, weekday, time in Asia/Singapore, mode, start and finish labels, `home_set`, preferences, speed and pace, and `route_limits` from `MODES`.
- **1755-1756:** `coachApi.onSave` becomes `getService("account")?.changed("coach")`, unless the state was applied remotely.

### Account: `src/modules/account/`

- **`account.js`:** all 373 lines.
  - The original loads the Firebase SDK 12.19.0 from the CDN. Use the npm `firebase@^12` package instead, with dynamic `import()` so the rest of the app works if it fails.
- **`firebase-config.js`:** already ported to `src/firebase-config.ts`.
- **1794-1818:** the `initAccount` wiring and `onUserDataChange = account.changed` (`getData`, `applyData` and `clearData`), through the coach and conditions services.

### Landing: `src/landing/`

- **`index.html` body:** lines 202-423. The CSS is already in `landing.css`.
- **`theme.js`:** already ported (`src/theme/`). Use `ThemeToggle` for the nav button.

### Training: `src/modules/training/` (new)

- Garmin connection, wellness, readiness and activity summaries.
- run_bro (`src/stores/garminStore.ts`, `src/services/garmin/*`, `src/utils/readiness.ts`, `src/models/*`) is the reference.
- `fflate` + `@garmin/fitsdk` (Garmin's FIT decoder, FIT Protocol License) for activity files: `src/services/garmin/garminFitParser.ts` (pure, ported from run_bro), `activityDetails.ts` (download + IndexedDB store `cyclical-garmin/activityDetails`), `src/modules/training/ActivityDetail.tsx` + `trackLayer.ts` (splits table, `garmin-track` map layer re-added on `mapStyleVersion`).
- The proxy URL is `CFG.GARMIN_PROXY_URL`.
- Writes `store.garmin`. Exposes `TrainingService.coachSummary()`.

### Already done by the scaffold

- **1603-1606:** `escapeHtml`, now in `src/shared/html.ts`.
- **1608-1640:** collapsible cards, now `src/shared/Card.tsx`.
- **`theme.js`:** ported to `src/theme/`.
- **`lib.js`:** ported to `src/lib/`.

## Config

`src/config.ts` exports `CFG`, read from `import.meta.env`:

| Variable | Meaning (as in `config.example.js`) |
|---|---|
| `VITE_MAPBOX_TOKEN` | Public `pk.` Mapbox token. Required |
| `VITE_DATAGOV_API_KEY` | Optional data.gov.sg key. Send it as the `x-api-key` header when set |
| `VITE_COACH_URL` | The coach Worker's `/chat` URL. Empty means the coach is not connected. The default is empty; `.env.example` shows the local URL |
| `VITE_TELEGRAM_BOT` | The bot username, with any leading `@` stripped. Empty hides "Connect Telegram" |
| `VITE_FIREBASE_EMULATORS` | `true` selects the `demo-cyclical` project and the local emulators |
| `VITE_GARMIN_PROXY_URL` | New: the Garmin proxy for the training module. Empty falls back to the `VITE_COACH_URL` origin + `/garmin` |

`.env.local` is gitignored and holds the real values.

- Never log `CFG.MAPBOX_TOKEN`.
- Load static data with `fetch(dataUrl("data/cycling-paths.geojson"))`, so the `/cyclical/` base path is respected.

## Frozen localStorage keys

The rebuild is served from the same origin, so existing users' data carries over. Don't rename these keys:

- `theme`
- `home`
- `coach:v1`
- `coach:planCleared` (a cleared training plan the account has not saved yet)
- `coach:workoutsHandled` (Garmin workouts the plan was already adapted to)
- `coach:autoAdapted` (the last automatic plan change, for its note and Undo)
- `preferShelter`
- `showShelterLayer`
- `ridePrefs`
- `collapse:<card key>`

New keys in the rebuild (all browser-only, never synced to Firestore):

- `garmin:keyStatus` (cached connected/last4), `garmin:wellness:v1`, `garmin:activities:v1`, `garmin:lastSync`, `garmin:cursor`, `garmin:athlete`, `garmin:hrZones:v1`, `garmin:profile:v1` (all suffixed `:<uid>`); `garmin:apiKey` and `garmin:token` are legacy, read only to move an old browser key to the account
- `collapse:trainingCard`
- `readinessHint:dismissed` (the planner's readiness suggestion, dismissed for a day)

They're listed in `src/shared/storage.ts`, and any new key goes there too.

## Commands

| Command | What it runs |
|---|---|
| `npm run dev` | Vite dev server (`/app.html` and `/`) |
| `npm test` | Vitest (`src/**/*.test.ts`), then the coach Worker's `node --test` suite. The Worker tests need Node 23.6 or later, because they import the root `lib.js` shim, which loads TypeScript |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | Type check, then the Vite build into `dist/` |
| `npm run test:rules` | Firestore rules tests (needs the Firebase emulators) |

Deploying is handled by `.github/workflows/pages.yml`: `npm ci`, `npm test`, then `npm run build`, with `VITE_MAPBOX_TOKEN` taken from the `MAPBOX_TOKEN` secret, and the result uploaded from `dist/`.

## Integration notes

- **Readiness suggestion in the planner.** `src/modules/planner/ReadinessHint.tsx` shows `useReadinessSuggestion()` in the Training target card. It never changes the target on its own: **Use** applies the distance and gain, **Dismiss** hides it for the day (Singapore date, per mode and readiness level). A flat suggestion applies elevation 0, which also means the builder adds no climb.
- **Garmin key.** `GarminKeyCard` appears only in the account dialog's signed-in Profile section. The key is stored per account on the coach Worker (`/garmin-key`, AES-GCM in KV, see `coach-worker/README.md`); browsers send `Authorization: Firebase <ID token>` and never hold the key or a Garmin token. `garminSync` only calls `/garmin` after `/garmin-key` has answered in the session, so an older Worker never receives the Firebase token on its passthrough.
- **Coach context.** Training registers a coach context provider (`registerCoachContextProvider`), sent as `context.training`. The coach does not also call `TrainingService.coachSummary()`.

## Panel sections (added after the port)

`AppState.view` (`"activities" | "routes" | "training" | "info"`, default `"activities"`) picks the page's section: `"activities"` is the Dashboard (the default, full width), Routes is the route builder beside the map (the only section with the map; `body[data-view]` sets the layout), then Training and Info. `AppShell` renders a top bar (logo, section tabs, theme, account, AI Coach; the tabs fold into the menu on phones) and wraps each section's slots in a `.view` div that stays mounted and is only `hidden`, so modules keep their state and map layers. `src/app/views.ts` `openView()` is the one way to switch (the planner's `buildRoute`, `showPools` and `showGyms`, and an activity's "Show on the map", call it). New slots: `activities.feed` (training module, `ActivitiesFeed.tsx`), `planner.save` and `planner.saved` (saved routes: `src/modules/planner/savedRoutes.ts`, stored in Firestore at `users/{uid}/routes/{slot}` with 50 slots `r00`-`r49`, so the limit is enforced by `firestore.rules`). The home address field moved to `src/modules/conditions/HomeField.tsx`, rendered by the account dialog's signed-in Profile section with `GarminKeyCard`; `HomeCard` only shows the saved home. Garmin storage is scoped per account (`setGarminScope` in `src/services/garmin/config.ts`; `setGarminAccount` in `garminSync.ts` runs when `store.user` changes).

## Home dashboard

`src/modules/home/` holds the home page cards, rendered at the top of `ActivitiesFeed` (slot `activities.feed`): `TodayHeader` (always), then `HealthCards`, `LoadChart` and `TrainingCalendar` when Garmin is connected. Their maths is pure and tested in `health.ts`, `load.ts` and `calendar.ts`; each component imports its own CSS (`home.css`, `load.css`, `calendar.css`). Weeks and dates are Singapore dates throughout. The extra wellness fields (stress split, steps and goal, intensity minutes, sleep stages, the Body Battery curve for the latest 3 days) come from `mapDailyStress`, `mapDailySteps` and the existing mappers; the stress and steps endpoints are on the Worker's allow-list. `CoachEngine.setDone` now notifies subscribers so Today and the calendar update at once.
