# Cyclical

A web app that plans cycling and running training routes in Singapore from a start point, an optional finish, a target distance and an optional elevation gain. Swim mode lists the nearest public swimming pools, and a separate section lists ActiveSG gyms. It's built for triathlon training, up to IRONMAN distance, and is not affiliated with IRONMAN.

Live site: https://keithfykai.github.io/cyclical/ (landing page). The app itself is at https://keithfykai.github.io/cyclical/app.html.

## Run it locally

```bash
cp config.example.js config.js   # then paste your Mapbox public token into config.js
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://localhost:8765 for the landing page, or http://localhost:8765/app.html for the app. It has to be served over http; opening `app.html` as a file will not load the data.

## How routes are built

1. Shaping waypoints are laid out on a circle through the start (loops) or an arc between start and finish (point-to-point). Each one is snapped to the nearest point on LTA's cycling path network (`data/cycling-paths.geojson`).
2. Mapbox Directions routes through them: the `cycling` profile for rides, `walking` for runs. The shape is resized and re-routed up to 3 times to land near the target distance. Out-and-back spurs at waypoints are trimmed.
3. Each candidate is scored on distance match, elevation match, how much is covered twice, and (rides only) the share on the official cycling network. The best 3 are shown.
4. Elevation comes from Mapbox terrain-rgb tiles at zoom 14, smoothed over about 375 m with a 5 m threshold. That was calibrated so flat East Coast Park reads near zero and a Mount Faber climb reads close to its true height. Treat totals as estimates.

Weather comes from data.gov.sg: the 2-hour forecast is matched to the areas the route passes, and the 24-hour forecast to the regions it crosses.

A **Live now** block adds observations, refreshed every 2 minutes. They are checked about every 1 km along the selected route, or at the start, or island-wide when neither is set:

- Lightning strikes within 10 km, from `weather?api=lightning`. Cloud-to-ground strikes are counted separately. Any strike shows a "shelter for 30 minutes" warning.
- Rain-gauge 5-minute totals at the nearest gauge and the wettest within 3 km, from `rainfall`. The levels are dry, light (under 0.5 mm), moderate (under 2 mm) and heavy.
- Island-wide flood alerts, from `weather/flood-alerts`.

Lightning and heavy rain near a route are also added to the route's weather banner. data.gov.sg calls are spaced 1.2 s apart to stay under its keyless rate limit. The flood-alert reading format isn't documented, so the app shows the count and any headline text it finds.

## Files

- `index.html`: the landing page (self-contained; it shares the app's palette and fonts but not `styles.css`).
- `app.html`, `styles.css`, `app.js`: the app (map, form, routing, weather).
- `live.js`: the live session (following the rider, hazards ahead, reroute proposals).
- `lib.js`: pure geometry and scoring functions, covered by `npm test` (`node --test tests/*.test.js`).
- `config.js`: your local settings (gitignored). Start from `config.example.js`. On GitHub Pages, `.github/workflows/pages.yml` writes it at deploy time from the `MAPBOX_TOKEN` repository secret. The token still reaches visitors' browsers (every web map's does), so restrict it to your site's URLs in your Mapbox account. The data.gov.sg weather API works without a key, so no private key is used.
- `scripts/prepare_data.py`: rebuilds `data/` from the source files:

```bash
python3 scripts/prepare_data.py CyclingPathNetworkGEOJSON.geojson BicycleParking.json BicycleParking.xml
```

## Swimming pools and gyms

`data/swimming-pools.geojson` and `data/gyms.geojson` are built by `scripts/prepare_facilities.py`:

- The facility names come from ActiveSG's gym and pool crowd page, saved in `scripts/activesg_facilities.json` (26 pools and 31 gyms on 2 Dec 2026).
- Locations and addresses come from the SportSG Sport Facilities dataset on data.gov.sg (collection 1631). Punggol isn't in that dataset, so its coordinates came from Mapbox search.
- The script stops with an error if any facility can't be matched to a location.

Live crowd levels aren't shown in the app. ActiveSG's crowd numbers come from an internal endpoint behind bot protection, with no open feed or cross-site access, so each pool and gym links to ActiveSG's crowd page instead.

## Training approach and race picker

In the AI Coach's **My profile**:

- **Training approach:** choose from five methodologies, and the coach builds and adjusts every plan around the one you pick:
  - **Polarised (80/20):** after Stephen Seiler's research.
  - **Classic periodisation:** as in Joe Friel's *Triathlete's Training Bible*.
  - **Low heart rate (MAF):** after Phil Maffetone; the cap is 180 minus your age, so add your age to the profile.
  - **Time-crunched:** after Chris Carmichael.
  - **Norwegian threshold:** after Olav Aleksander Bu's coaching, scaled for age-groupers.
- **Find your race:** searches upcoming races from the coach Worker's `/races` list, refreshed daily. It covers Triathlon Singapore's calendar plus a curated list for IRONMAN and 70.3 events (see `coach-worker/README.md`). Picking a race fills in its name, date, distance (when clear), location and website.

## Ride preferences and light/dark mode

- **Route preference (rides):** under "Your average speed" there are two options, which can be combined:
  - **Prefer cycling paths** (on by default): steers rides onto LTA's cycling path network.
  - **Prefer main roads:** steers rides onto Singapore's trunk, primary and secondary roads. These are wider and faster, with more traffic.

  Shaping points snap to the nearest preferred network, and routes are ranked by the share on it. The route list shows "% on cycling paths" and, when main roads are preferred, "% on main roads". With neither ticked, routes are ranked on distance and climb only. Expressways are never used: cycling on them is illegal in Singapore, and Mapbox's cycling directions avoid them. `data/main-roads.geojson` (1.1 MB) is an OpenStreetMap extract (© OpenStreetMap contributors, ODbL), rebuilt with:

```bash
python3 scripts/prepare_main_roads.py
```

- **Light and dark mode:** the sun/moon button beside "Sign in" in the app, and in the landing page's top bar, switches the whole site. Dark is the default. The choice is saved in the browser and shared by both pages. The map switches between Mapbox's dark and light styles. A small inline script in each page's `<head>` applies the saved theme before the page draws (see `theme.js`).

## Sheltered runs

In Run mode, **Prefer sheltered walkways** steers loops along covered linkways, corridors, void decks and overhead bridges. It's useful in rain or midday sun.

- **How it works:** the loop's shaping points (6–8 of them) snap onto nearby sheltered walkways. Routes are then ranked by the share under cover, which shows as "% sheltered" with the covered stretches coloured on the map. Mapbox's walking directions don't know about shelter, so between shaping points they take the shortest path. In a test from Our Tampines Hub, an 8 km run went from 10–17% sheltered to 20–31%.
- **Data:** `data/sheltered-walkways.geojson` (2.5 MB, 893 km) comes from the [Coway Map](https://www.cowaymap.com/data) open walk network. It keeps fully or mostly covered outdoor segments and drops stairs, indoor and underground passages, and anything with opening hours. Rebuild it from Coway Map's `coway-map-odbl.zip`:

```bash
python3 scripts/prepare_sheltered.py path/to/coway-map-odbl.zip
```

- **Licence:** the Coway Map network is under the Open Database License (ODbL) 1.0, and `data/sheltered-walkways.geojson` is a derivative database shared under the same licence. It contains © OpenStreetMap contributors and LTA DataMall / data.gov.sg information under the Singapore Open Data Licence 1.0. Credits are in the app's Data and credits section.

## Getting home

The Getting home card works from the finish point (the start, for a loop). It is hidden in swim mode.

- **Ride or run home:** set a home address once. It is saved in the browser's localStorage. Mapbox Directions routes from the finish to home with the current activity's profile. The card shows the distance, the time at your speed or pace, and the day's total. The leg is drawn as a blue dashed line, and a link opens Google Maps transit directions for bus and MRT.
- **Buses:** the card checks the 4 nearest stops within 500 m and shows the 2 closest that have buses due. Each shows live arrivals and how full the bus is, from [arrivelah](https://arrivelah2.busrouter.sg) (community-run, LTA data, no key).
- **Taxis:** a count of free taxis within 1 km, from data.gov.sg `transport/taxi-availability`.
- **Bike rule (ride mode):** a note that bikes go on buses and trains only within 120 × 70 × 40 cm.

**Bail-out points:** the selected route also lists bus stops spaced along it, for cutting a session short. Runs get one about every 2 km and rides about every 5 km. Each is within 300 m of the route, with the last km skipped. They show as 🚏 chips on the map, and tapping one shows its live arrivals. The ride hint notes the bike size rule.

The live feeds show the situation now, not at the finish time. They refresh every minute while the card is open. Bus stop locations are in `data/bus-stops.json`, built by:

```bash
python3 scripts/prepare_bus_stops.py
```

## AI Coach

The **AI Coach** button at the top right of the map opens a chat that plans the athlete's training week.

- **Intake:** it asks for the target race and date, weekly hours, current long ride and run, swim level, and rest and long days. The answers are saved in the browser (`localStorage` key `coach:v1`), together with the conversation and the latest plan.
- **Weather:** before planning it reads NEA's 4-day outlook, the next 24 hours and the live lightning and rain check. Long and hard outdoor sessions go on dry mornings.
- **Delivery:** the plan arrives as 7 day cards. Each card has the session, its effort and details, and a forecast icon where the outlook covers that day.
- **Build buttons:**
  - **Build this route** sets the activity, distance and climb, then builds the routes.
  - A brick gets separate **Build ride leg** and **Build run leg** buttons.
  - Swims get **Find a pool**, and strength sessions get **Find a gym**.
- **Quick prompts:** "Plan my training week", "Tomorrow looks wet", "I'm tired today" and "I missed yesterday's session".
- **Photos:** the 📷 button attaches up to 3 photos from the gallery, for example a Strava or Garmin screenshot. Each one is redrawn on a canvas in the browser, which resizes it to 1600 px and strips location data. The coach reads the visible stats, compares them with that day's planned session, gives feedback and can tick the session done. Only thumbnails are kept in the chat history, and older turns replace the full photo with a note.
- **Feedback and injuries:** when a session was too hard, or something hurts, the coach changes only the affected days from today onwards (`update_plan_sessions`, keeping done ticks). It records the injury in the profile and points to a physio or doctor for warning signs.

How it works:

- **The loop runs in the browser** (`coach.js`). Each model call goes through a small Cloudflare Worker in `coach-worker/`, which holds the model key. The model is the same one lunch-uncle uses.
- **What the model sees:** place names and settings, never coordinates, and only whether a home is set.
- **Plan checks:** plans are checked by `normalizePlan` in `lib.js`, which keeps distances within what the route builder can make.
- **Setup:** `coach-worker/README.md` covers running and deploying the Worker. `COACH_URL` in `config.js` points the site at it.

## Live reroute

Under the route list, **Start session** follows the athlete along the selected ride or run (`live.js`). Every 10 seconds, and when new data arrives, it checks the next 5 km for:

| Hazard | Source | Severity | What the app proposes |
| --- | --- | --- | --- |
| Lightning within 10 km | NEA, data.gov.sg | stop | Shelter at the nearest bus stop; wait 30 minutes after the last strike |
| Reported obstacle (closed, flooded, works, other) | the athlete: **Report obstacle…** | avoid | A detour round it |
| LTA traffic incident | LTA DataMall, via the Worker's `/incidents` | avoid | A detour round it |
| Heavy rain at a nearby gauge | NEA | caution | The short way to the finish |
| Flood alert naming an area on the route | NEA | caution | The short way to the finish |

- **Propose, then accept:** a proposal is drawn as a green dashed line with **Accept new route** and **Keep my route**. The route changes only when the athlete taps Accept.
- **Detours:** the app leaves the route 500 m before the hazard (turning back if the athlete is already closer), routes through a point 350 to 1200 m to either side, and rejoins after it. It tries all 6 of these at once and keeps the shortest one that stays at least 80 m from the hazard. Lightning is never detoured.
- **Before setting off,** a reported obstacle anywhere on the route gets a detour too.
- **The coach:** while riding, each new hazard is sent to the AI Coach once, as a message from the app. The coach reads `get_live_route_status`, backs the app's proposal or makes its own with `propose_reroute`, and its reply appears under the proposal. It sees hazard names and km only, never coordinates. Without a connected coach, the app's own proposal stands.
- **Demo:** add `?demo` to the URL for **Simulate (demo)**, which plays the ride quickly and pauses at each proposal. The console also gets `liveDemo.obstacleAtKm(8)`.
- **Traffic incidents** are off until the Worker has an `LTA_ACCOUNT_KEY` secret (see `coach-worker/README.md`).

## Accounts and sync

The **Sign in** button beside **AI Coach** signs you in with **Google** or with **email and password**. It also handles creating an account and resetting a forgotten password.

Signed in, your data is stored in Cloud Firestore and follows you to other devices. That covers the coach profile, the latest plan, the coach chat and your home.

| Where | What |
|---|---|
| `users/{uid}` | `profile`, `plan`, `home`, `updatedAt` |
| `users/{uid}/coach/chat` | `data` (the chat as JSON, at most 900,000 characters), `updatedAt` |

How syncing works:

- **First sign-in:** if your account has nothing stored yet, whatever this browser already has is uploaded.
- **Later sign-ins:** the account's copy wins and replaces what's in the browser.
- **Saving:** changes are saved about 1.5 seconds after you make them, and straight away when you leave the tab.
- **Signing out:** the synced data is removed from this browser, but stays in your account.

Files:

- `account.js`: sign-in and sync. It loads the Firebase SDK (12.19.0) from Google's CDN when the page opens, so the rest of the app keeps working if the CDN can't be reached.
- `firebase-config.js`: the web app's config. These values identify the project and aren't secret; access is controlled by the rules and the console settings below. Google Analytics is not included.
- `firestore.rules`: each user can read and write only their own two documents. The rules allow only the fields listed in the table, check their types, and require a server timestamp. Everything else is closed.

### Firebase console setup

These steps happen in the console for project `cyclical-85940`:

1. **Authentication → Sign-in method:** enable **Email/Password** and **Google**.
2. **Firestore Database:** create the database in production mode. Use location `asia-southeast1` (Singapore), which can't be changed later.
3. **Authentication → Settings → Authorized domains:** add `keithfykai.github.io` and the Vercel domain. `localhost` is there by default.
4. **Deploy the rules.** Install the Firebase CLI first, or use any copy of `firebase-tools`:

```bash
npx firebase-tools login
```

```bash
npx firebase-tools deploy --only firestore:rules --project cyclical-85940
```

### Test against the emulators

To run the security rules tests, use firebase-tools 15 and Java 21:

```bash
npm run test:rules
```

To run the app itself against local emulators:

1. Set `FIREBASE_EMULATORS: true` in `config.js`. The project becomes `demo-cyclical`, with Auth on port 9299 and Firestore on port 8285.
2. Start the emulators:

```bash
firebase emulators:start --project demo-cyclical --only auth,firestore
```

Google sign-in in the emulators opens a test account picker instead of Google.

## Known limits

- The cycling path network is fragmented (about 434 km in hundreds of separate pieces), so routes use roads to connect it. Expect roughly 10–35% of a ride on official cycling paths.
- The bicycle parking file holds only 14 sites around Hillview and Bukit Panjang. Island-wide data needs the LTA DataMall `BicycleParkingv2` API and a DataMall account key.
- Mapbox's cycling profile decides which roads to use. Check any route before riding it.
