# iloveyou3000man

A web app that plans cycling and running training routes in Singapore from a start point, an optional finish, a target distance and an optional elevation gain. Swim mode lists the nearest public swimming pools, and a separate section lists ActiveSG gyms. The name is a nod to IRONMAN triathlon training; the app is not affiliated with IRONMAN.

Live site: https://keithfykai.github.io/cyclical/

## Run it locally

```bash
cp config.example.js config.js   # then paste your Mapbox public token into config.js
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://localhost:8765. It has to be served over http; opening `index.html` as a file will not load the data.

## How routes are built

1. Shaping waypoints are laid out on a circle through the start (loops) or an arc between start and finish (point-to-point). Each one is snapped to the nearest point on LTA's cycling path network (`data/cycling-paths.geojson`).
2. Mapbox Directions routes through them: the `cycling` profile for rides, `walking` for runs. The shape is resized and re-routed up to 3 times to land near the target distance. Out-and-back spurs at waypoints are trimmed.
3. Each candidate is scored on distance match, elevation match, how much is covered twice, and (rides only) the share on the official cycling network. The best 3 are shown.
4. Elevation comes from Mapbox terrain-rgb tiles at zoom 14, smoothed over about 375 m with a 5 m threshold. That was calibrated so flat East Coast Park reads near zero and a Mount Faber climb reads close to its true height. Treat totals as estimates.

Weather comes from data.gov.sg: the 2-hour forecast is matched to the areas the route passes, and the 24-hour forecast to the regions it crosses.

## Files

- `index.html`, `styles.css`, `app.js`: the app (map, form, routing, weather).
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

## Known limits

- The cycling path network is fragmented (about 434 km in hundreds of separate pieces), so routes use roads to connect it. Expect roughly 10–35% of a ride on official cycling paths.
- The bicycle parking file holds only 14 sites around Hillview and Bukit Panjang. Island-wide data needs the LTA DataMall `BicycleParkingv2` API and a DataMall account key.
- Mapbox's cycling profile decides which roads to use. Check any route before riding it.
