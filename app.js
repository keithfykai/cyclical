import * as L from "./lib.js";
import { initCoach } from "./coach.js";
import { initAccount } from "./account.js";
import { initLive } from "./live.js";

const CFG = window.APP_CONFIG || {};
const TOKEN = CFG.MAPBOX_TOKEN;
const $ = (s) => document.querySelector(s);
const SG_CENTRE = [103.8198, 1.3521];

// Approximate locations of the climbs Singapore riders use for hill training.
const CLIMBS = [
  { name: "Mount Faber Road", p: [103.8178, 1.2737] },
  { name: "South Buona Vista Road", p: [103.7857, 1.2893] },
  { name: "Rifle Range Road", p: [103.7795, 1.3426] },
  { name: "Old Upper Thomson Road", p: [103.8163, 1.3849] },
  { name: "Mandai Road", p: [103.7883, 1.4077] },
  { name: "Bukit Batok", p: [103.7642, 1.3497] },
];

// Activity settings. Runs use Mapbox's walking profile and ignore the cycling-path preference.
const MODES = {
  ride: { profile: "cycling", noun: "cycling", verb: "ride", floor: 3, rangeMin: 5, rangeMax: 150, def: 30, pathWeight: 0.6 },
  run: { profile: "walking", noun: "running", verb: "run", floor: 1, rangeMin: 1, rangeMax: 50, def: 10, pathWeight: 0 },
  // Swim mode is a pool finder: no route building.
  swim: { profile: null, noun: "swimming", verb: "swim" },
};

const state = {
  mode: "ride",
  start: null, end: null, pick: null,
  lines: [], segIndex: null, vertexGrid: null,
  pathsGeo: null, parkingGeo: null,
  routes: [], selected: 0,
  wx2: null, wx24: null,
  markers: { start: null, end: null },
};
let live = null; // the live session (live.js), set up once the map exists

// ---------- Map ----------
if (!window.mapboxgl || !TOKEN) {
  $("#status").textContent = "The map library or Mapbox token is missing. Check your internet connection and config.js.";
  $("#status").classList.add("error");
  throw new Error("Mapbox GL not available");
}
mapboxgl.accessToken = TOKEN;
// The map follows the app's theme (dark by default, switched by theme.js), not the system setting.
const isDark = () => document.documentElement.dataset.theme !== "light";
const styleUrl = () => (isDark() ? "mapbox://styles/mapbox/dark-v11" : "mapbox://styles/mapbox/light-v11");
const map = new mapboxgl.Map({
  container: "map", style: styleUrl(), center: SG_CENTRE, zoom: 11.2,
  maxBounds: [[103.45, 1.1], [104.2, 1.6]],
});
map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
map.addControl(new mapboxgl.ScaleControl({ unit: "metric" }), "bottom-right");
window.addEventListener("themechange", () => map.setStyle(styleUrl()));

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const empty = () => ({ type: "FeatureCollection", features: [] });

function setData(id, data) {
  const src = map.getSource(id);
  if (src) src.setData(data);
}

function addLayers() {
  const vis = (id) => ($(id).checked ? "visible" : "none");
  map.addSource("paths", { type: "geojson", data: state.pathsGeo || empty() });
  map.addLayer({
    id: "paths", type: "line", source: "paths",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis("#lyrPaths") },
    paint: {
      "line-color": css("--network"), "line-opacity": 0.35,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2.5, 17, 5],
    },
  });
  map.addSource("alts", { type: "geojson", data: altFeatures() });
  map.addLayer({
    id: "alts", type: "line", source: "alts",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--muted"), "line-width": 3, "line-opacity": 0.45, "line-dasharray": [0.6, 1.6] },
  });
  map.addSource("route", { type: "geojson", data: selectedFeatures() });
  map.addLayer({
    id: "route-casing", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--surface"), "line-width": 9 },
  });
  map.addLayer({
    id: "route", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    // Sheltered runs colour their covered stretches; rides colour their cycling-path stretches.
    paint: { "line-color": ["case", ["==", ["get", "sh"], true], css("--shelter"), ["get", "on"], css("--route"), css("--off")], "line-width": 5 },
  });
  map.addSource("homeleg", { type: "geojson", data: homeLegFeatures() });
  map.addLayer({
    id: "homeleg", type: "line", source: "homeleg",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--park"), "line-width": 4, "line-opacity": 0.85, "line-dasharray": [1, 1.5] },
  });
  map.addSource("roads", { type: "geojson", data: (state.roads && state.roads.geo) || empty() });
  map.addLayer({
    id: "roads", type: "line", source: "roads",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis("#lyrRoads") },
    paint: {
      "line-color": css("--road"), "line-opacity": 0.55,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2.5, 17, 5],
    },
  }, "alts");
  map.addSource("shelter", { type: "geojson", data: (state.shelter && state.shelter.geo) || empty() });
  map.addLayer({
    id: "shelter", type: "line", source: "shelter",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis("#lyrShelter") },
    paint: {
      "line-color": css("--shelter"), "line-opacity": 0.75,
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 2.5, 17, 5],
    },
  }, "alts");
  map.addSource("parking", { type: "geojson", data: state.parkingGeo || empty() });
  map.addLayer({
    id: "parking", type: "circle", source: "parking",
    layout: { visibility: vis("#lyrParking") },
    paint: {
      "circle-color": css("--park"), "circle-stroke-color": "#ffffff", "circle-stroke-width": 2,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4, 15, 8],
    },
  });
}
map.on("style.load", addLayers);

// Weather chips are HTML markers so the emoji render in colour (map fonts cannot draw emoji).
const wxMarkers = [];
function renderWxMarkers() {
  wxMarkers.splice(0).forEach((m) => m.remove());
  if (!state.wx2 || !$("#lyrWx").checked) return;
  const { map: fc } = forecast2h();
  for (const a of state.wx2.area_metadata) {
    const text = fc.get(a.name) || "";
    const el = document.createElement("div");
    el.className = `wx-chip${L.isWet(text) ? " wet" : ""}`;
    el.title = `${a.name}: ${text}`;
    el.innerHTML = `<span class="e">${L.weatherEmoji(text)}</span><span class="nm">${escapeHtml(a.name)}</span>`;
    wxMarkers.push(new mapboxgl.Marker({ element: el }).setLngLat([a.label_location.longitude, a.label_location.latitude]).addTo(map));
  }
}
const syncZoomClass = () => map.getContainer().classList.toggle("zoom-low", map.getZoom() < 12);
map.on("zoom", syncZoomClass);
syncZoomClass();

// Layer listeners are registered once the first style has its layers, and survive style swaps.
map.once("load", () => {
map.on("click", "parking", (e) => {
  const f = e.features[0];
  const p = f.properties;
  new mapboxgl.Popup({ offset: 10 })
    .setLngLat(f.geometry.coordinates)
    .setHTML(`<strong>${escapeHtml(p.description)}</strong>${escapeHtml(p.rackType)} · ${p.rackCount} spaces${p.sheltered === true || p.sheltered === "true" ? " · sheltered" : ""}`)
    .addTo(map);
});
map.on("click", "alts", (e) => {
  const idx = e.features[0].properties.idx;
  if (Number.isInteger(idx)) selectRoute(idx);
});
for (const id of ["parking", "alts"]) {
  map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
}
});
map.on("click", (e) => {
  const hits = map.queryRenderedFeatures(e.point, { layers: ["parking", "alts"].filter((l) => map.getLayer(l)) });
  if (hits.length) return;
  const p = [e.lngLat.lng, e.lngLat.lat];
  if (state.pick === "obstacle") {
    const cb = state.pickCb;
    state.pickCb = null;
    setPick(null);
    if (cb) cb(p);
    return;
  }
  if (state.pick === "end") { setPlace("end", p); setPick(null); }
  else if (state.pick === "start" || !state.start) { setPlace("start", p); setPick(null); }
});

// ---------- Places: markers, search, reverse geocoding ----------
function markerEl(kind) {
  const el = document.createElement("div");
  el.className = `pin pin-${kind}`;
  el.textContent = { start: "S", end: "F", home: "H" }[kind];
  el.style.cssText = "width:28px;height:28px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);cursor:grab";
  return el;
}

function setPlace(kind, p, label) {
  state[kind] = p;
  const input = kind === "start" ? $("#startQ") : $("#endQ");
  let m = state.markers[kind];
  if (!p) {
    if (m) m.remove();
    state.markers[kind] = null;
    input.value = "";
    updateHint();
    updateMinDistance();
    renderHome();
    return;
  }
  if (!m) {
    m = new mapboxgl.Marker({ element: markerEl(kind), draggable: true }).setLngLat(p).addTo(map);
    m.on("dragend", () => { const ll = m.getLngLat(); setPlace(kind, [ll.lng, ll.lat]); });
    state.markers[kind] = m;
  } else m.setLngLat(p);
  input.value = label || `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;
  if (!label) reverseGeocode(p).then((name) => { if (name && state[kind] === p) input.value = name; });
  updateHint();
  updateMinDistance();
  if (kind === "start") { renderNow(); renderFacilities(); }
  renderHome();
}

function updateHint() {
  const h = $("#pickHint");
  if (state.mode === "swim") {
    h.textContent = state.start
      ? "Pools are sorted by straight-line distance from here. Drag the S marker to move."
      : "Search a place, click the map or use your location to find the nearest pools.";
    return;
  }
  if (state.pick === "end") h.textContent = "Click the map to set your finish.";
  else if (state.pick === "start" || !state.start) h.textContent = "Click the map to set your start.";
  else if (!state.end) h.textContent = `Loop ${MODES[state.mode].verb}: you finish where you start. Drag the S marker to adjust.`;
  else h.textContent = `Point-to-point ${MODES[state.mode].verb}. Clear the finish box for a loop.`;
}
function setPick(kind) {
  state.pick = kind;
  $("#pickEnd").setAttribute("aria-pressed", kind === "end" ? "true" : "false");
  map.getCanvas().style.cursor = kind ? "crosshair" : "";
  updateHint();
}
$("#pickEnd").addEventListener("click", () => setPick(state.pick === "end" ? null : "end"));

$("#locate").addEventListener("click", () => {
  if (!navigator.geolocation) return status("Your browser cannot share its location.", true);
  status("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const p = [pos.coords.longitude, pos.coords.latitude];
      setPlace("start", p);
      map.flyTo({ center: p, zoom: 14 });
      status("");
    },
    (err) => status(`Could not get your location: ${err.message}`, true),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

async function geocode(q) {
  // Search Box finds landmarks (parks, MRT stations, Marina Barrage) as well as addresses.
  const url = `https://api.mapbox.com/search/searchbox/v1/forward?q=${encodeURIComponent(q)}&country=sg&limit=5&proximity=${SG_CENTRE.join(",")}&access_token=${TOKEN}`;
  const r = await fetch(url);
  if (!r.ok) return [];
  const j = await r.json();
  return (j.features || []).map((f) => ({
    name: f.properties.name,
    detail: f.properties.full_address || f.properties.place_formatted || "",
    p: f.geometry.coordinates,
  }));
}
async function reverseGeocode(p) {
  try {
    const r = await fetch(`https://api.mapbox.com/search/geocode/v6/reverse?longitude=${p[0]}&latitude=${p[1]}&limit=1&access_token=${TOKEN}`);
    const j = await r.json();
    const f = j.features && j.features[0];
    return f ? f.properties.name : null;
  } catch { return null; }
}

function wireSearch(kind) {
  const input = $(`#${kind}Q`);
  const list = $(`#${kind}List`);
  let timer = 0, items = [], active = -1;
  const close = () => { list.hidden = true; active = -1; };
  const choose = (it) => {
    if (kind === "home") setHome(it.p, it.name);
    else setPlace(kind, it.p, it.name);
    map.flyTo({ center: it.p, zoom: 14 });
    close();
  };
  const render = () => {
    list.innerHTML = "";
    items.forEach((it, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", i === active ? "true" : "false");
      li.innerHTML = `${escapeHtml(it.name)}<small>${escapeHtml(it.detail)}</small>`;
      li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(it); });
      list.appendChild(li);
    });
    list.hidden = !items.length;
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) {
      close();
      if (kind === "end") setPlace("end", null);
      if (kind === "home") setHome(null);
      return;
    }
    timer = setTimeout(async () => { items = await geocode(q); active = -1; render(); }, 250);
  });
  input.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown") { active = Math.min(items.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === "Enter" && active >= 0) { choose(items[active]); e.preventDefault(); }
    else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}
wireSearch("start");
wireSearch("end");
wireSearch("home");

// ---------- Form controls ----------
function pairRange(rangeId, numId) {
  const r = $(rangeId), n = $(numId);
  r.addEventListener("input", () => (n.value = r.value));
  n.addEventListener("input", () => (r.value = n.value));
}
pairRange("#distR", "#dist");
pairRange("#gainR", "#gain");

// ---------- Minimum distance for point-to-point routes ----------
// With a finish set, the target can't be shorter than the shortest route between the two.
let minToken = 0;
state.minKm = 0;

function clampDistance() {
  const min = Math.max(MODES[state.mode].floor, state.minKm || 0);
  const v = +$("#dist").value;
  if (!(v >= min)) { $("#dist").value = min; $("#distR").value = min; }
}
$("#dist").addEventListener("change", clampDistance);
$("#distR").addEventListener("change", clampDistance);

async function updateMinDistance() {
  const note = $("#distNote");
  const token = ++minToken;
  const M = MODES[state.mode];
  if (state.mode === "swim") { note.hidden = true; return; }
  if (!state.start || !state.end) {
    state.minKm = 0;
    $("#distR").min = M.rangeMin; $("#dist").min = M.floor;
    note.hidden = true;
    return;
  }
  note.hidden = false;
  note.textContent = `Working out the shortest ${M.noun} route between your start and finish…`;
  let km, how;
  try {
    km = (await directions([state.start, state.end])).distance / 1000;
    how = `the shortest ${M.noun} route between your start and finish`;
  } catch {
    km = L.haversine(state.start, state.end) / 1000;
    how = `the straight-line distance between your start and finish (no ${M.noun} route was found)`;
  }
  if (token !== minToken) return; // the points or activity changed while we were waiting
  const min = Math.max(M.floor, Math.ceil(km));
  state.minKm = min;
  $("#dist").min = min;
  $("#distR").min = min;
  if (+$("#distR").max < min) $("#distR").max = Math.ceil(min / 10) * 10;
  clampDistance();
  note.textContent = `Minimum ${min} km: ${how}. Set more to add a detour.`;
}
for (const [box, layer] of [["#lyrPaths", "paths"], ["#lyrParking", "parking"]]) {
  $(box).addEventListener("change", () => {
    if (map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", $(box).checked ? "visible" : "none");
  });
}
$("#lyrWx").addEventListener("change", renderWxMarkers);

function status(msg, isError = false) {
  const s = $("#status");
  s.textContent = msg;
  s.classList.toggle("error", isError);
}

// ---------- Data ----------
async function loadData() {
  const [paths, parking] = await Promise.all([
    fetch("data/cycling-paths.geojson").then((r) => r.json()),
    fetch("data/bicycle-parking.geojson").then((r) => r.json()),
  ]);
  state.pathsGeo = paths;
  state.parkingGeo = parking;
  state.lines = paths.features.map((f) => f.geometry.coordinates);
  state.segIndex = L.buildSegmentIndex(state.lines);
  const verts = [];
  for (const line of state.lines) for (let i = 0; i < line.length; i += 2) verts.push(line[i]);
  state.vertexGrid = L.buildPointGrid(verts);
  setData("paths", paths);
  setData("parking", parking);
  const n = parking.features.length;
  $("#parkingNote").innerHTML =
    `Bicycle parking shows the ${n} sites in the file you supplied, all around Hillview and Bukit Panjang. ` +
    `For island-wide racks, use the LTA DataMall <a href="https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html" target="_blank" rel="noopener">Bicycle Parking API</a>, which needs a DataMall account key.`;
}

// ---------- Sheltered walkways (runs) ----------
// Covered linkways, corridors, void decks and overhead bridges from the Coway Map walk network
// (ODbL; built by scripts/prepare_sheltered.py). Loaded only when a run or the map layer needs it.
const SHELTER_PREF = "preferShelter";
state.shelter = null;
let shelterLoading = null;
function loadShelter() {
  if (state.shelter) return Promise.resolve(state.shelter);
  if (!shelterLoading) {
    shelterLoading = fetch("data/sheltered-walkways.geojson")
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((geo) => {
        const lines = [];
        for (const f of geo.features) for (const l of f.geometry.coordinates) lines.push(l);
        const verts = [];
        for (const l of lines) { for (let i = 0; i < l.length; i += 2) verts.push(l[i]); verts.push(l.at(-1)); }
        state.shelter = { geo, segIndex: L.buildSegmentIndex(lines), grid: L.buildPointGrid(verts) };
        setData("shelter", geo);
        return state.shelter;
      })
      .catch((err) => { shelterLoading = null; throw err; });
  }
  return shelterLoading;
}
const preferShelter = () => state.mode === "run" && $("#preferShelter").checked;
function syncShelterLayer() {
  const on = $("#lyrShelter").checked;
  if (on) loadShelter().catch((err) => status(`Could not load sheltered walkways: ${err.message}`, true));
  if (map.getLayer("shelter")) map.setLayoutProperty("shelter", "visibility", on ? "visible" : "none");
}
function updateLegend() {
  const sheltered = preferShelter();
  $("#legend").hidden = !(state.mode === "ride" || sheltered);
  const paths = state.mode === "ride" && $("#preferPaths").checked;
  const roads = state.mode === "ride" && $("#preferRoads").checked;
  $("#legendOn").textContent = sheltered ? "Sheltered walkway"
    : paths && roads ? "On cycling path or main road" : roads ? "On main road" : "On cycling path";
  $("#legendOff").textContent = sheltered ? "Open" : roads && !paths ? "Other road or path" : "Road or other path";
  document.querySelector("#legend .lg-on").classList.toggle("lg-shelter", sheltered);
}
// The sheltered walkway layer is on by default; turning it off is remembered.
const SHELTER_LAYER_PREF = "showShelterLayer";
const saveLayerPref = () => { try { localStorage.setItem(SHELTER_LAYER_PREF, $("#lyrShelter").checked ? "1" : "0"); } catch {} };
try {
  $("#preferShelter").checked = localStorage.getItem(SHELTER_PREF) === "1";
  if (localStorage.getItem(SHELTER_LAYER_PREF) === "0") $("#lyrShelter").checked = false;
} catch {}
$("#preferShelter").addEventListener("change", () => {
  const on = $("#preferShelter").checked;
  try { localStorage.setItem(SHELTER_PREF, on ? "1" : "0"); } catch {}
  if (on) { $("#lyrShelter").checked = true; saveLayerPref(); }
  syncShelterLayer();
  updateLegend();
});
$("#lyrShelter").addEventListener("change", () => { saveLayerPref(); syncShelterLayer(); });

// ---------- Ride preferences: cycling paths and/or main roads ----------
// Main roads are OSM trunk, primary and secondary roads (data/main-roads.geojson, built by
// scripts/prepare_main_roads.py). Expressways are excluded: cycling on them is illegal.
const RIDE_PREFS = "ridePrefs";
state.roads = null;
let roadsLoading = null;
function loadRoads() {
  if (state.roads) return Promise.resolve(state.roads);
  if (!roadsLoading) {
    roadsLoading = fetch("data/main-roads.geojson")
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((geo) => {
        const lines = [];
        for (const f of geo.features) for (const l of f.geometry.coordinates) lines.push(l);
        const verts = [];
        for (const l of lines) { for (let i = 0; i < l.length; i += 2) verts.push(l[i]); verts.push(l.at(-1)); }
        state.roads = { geo, segIndex: L.buildSegmentIndex(lines), grid: L.buildPointGrid(verts) };
        setData("roads", geo);
        return state.roads;
      })
      .catch((err) => { roadsLoading = null; throw err; });
  }
  return roadsLoading;
}
const preferPaths = () => state.mode === "ride" && $("#preferPaths").checked;
const preferRoads = () => state.mode === "ride" && $("#preferRoads").checked;
function syncRoadsLayer() {
  const on = $("#lyrRoads").checked;
  if (on) loadRoads().catch((err) => status(`Could not load main roads: ${err.message}`, true));
  if (map.getLayer("roads")) map.setLayoutProperty("roads", "visibility", on ? "visible" : "none");
}
function saveRidePrefs() {
  try { localStorage.setItem(RIDE_PREFS, JSON.stringify({ paths: $("#preferPaths").checked, roads: $("#preferRoads").checked })); } catch {}
}
try {
  const p = JSON.parse(localStorage.getItem(RIDE_PREFS) || "null");
  if (p) { $("#preferPaths").checked = p.paths !== false; $("#preferRoads").checked = !!p.roads; }
} catch {}
$("#preferPaths").addEventListener("change", () => { saveRidePrefs(); updateLegend(); });
$("#preferRoads").addEventListener("change", () => {
  saveRidePrefs();
  if ($("#preferRoads").checked) { $("#lyrRoads").checked = true; syncRoadsLayer(); }
  updateLegend();
});
$("#lyrRoads").addEventListener("change", syncRoadsLayer);

// ---------- ActiveSG pools and gyms ----------
// Locations only: ActiveSG's live crowd levels sit behind bot protection with no open feed,
// so each facility links to ActiveSG's own crowd page instead.
const CROWD_URL = "https://activesg.gov.sg/gym-pool-crowd";
const FACILITIES = {
  pool: { file: "data/swimming-pools.geojson", emoji: "🏊", noun: "pools", list: "#poolList", hint: "#poolHint", count: "#poolCount", toggle: "#lyrPools", limit: Infinity },
  gym: { file: "data/gyms.geojson", emoji: "🏋️", noun: "gyms", list: "#gymList", hint: "#gymHint", count: "#gymCount", toggle: "#lyrGyms", limit: 5 },
};
state.facilities = { pool: null, gym: null };
state.gymShowAll = false;
const facilityMarkers = { pool: [], gym: [] };

async function loadFacilities(kind) {
  const F = FACILITIES[kind];
  state.facilities[kind] = await fetch(F.file).then((r) => r.json());
  $(F.count).textContent = `${state.facilities[kind].features.length} ${F.noun}`;
  renderFacilityMarkers(kind);
  renderFacilityList(kind);
}

function facilityDirections(f) {
  const [lng, lat] = f.geometry.coordinates;
  const origin = state.start ? `&origin=${state.start[1].toFixed(6)},${state.start[0].toFixed(6)}` : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}${origin}`;
}

function facilityLinks(f) {
  return `<a href="${facilityDirections(f)}" target="_blank" rel="noopener">Google Maps directions ↗</a>` +
    ` · <a href="${CROWD_URL}" target="_blank" rel="noopener">Live crowd ↗</a>`;
}

function facilityPopup(kind, f) {
  const p = f.properties;
  const d = state.start ? ` · ${(L.haversine(state.start, f.geometry.coordinates) / 1000).toFixed(1)} km away` : "";
  return new mapboxgl.Popup({ offset: 18 })
    .setLngLat(f.geometry.coordinates)
    .setHTML(`<strong>${FACILITIES[kind].emoji} ${escapeHtml(p.name)}</strong>` +
      `${escapeHtml(p.address)}, Singapore ${escapeHtml(p.postal)}${d}<br>${facilityLinks(f)}`);
}

function renderFacilityMarkers(kind) {
  const F = FACILITIES[kind];
  facilityMarkers[kind].splice(0).forEach((m) => m.remove());
  if (!state.facilities[kind] || !$(F.toggle).checked) return;
  for (const f of state.facilities[kind].features) {
    const el = document.createElement("div");
    el.className = `pool-chip chip-${kind}`;
    el.title = f.properties.name;
    el.textContent = F.emoji;
    el.addEventListener("click", (e) => { e.stopPropagation(); facilityPopup(kind, f).addTo(map); });
    // Gyms and pools often share a sports centre: nudge gym pins so both stay clickable.
    const offset = kind === "gym" ? [14, -14] : [0, 0];
    facilityMarkers[kind].push(new mapboxgl.Marker({ element: el, offset }).setLngLat(f.geometry.coordinates).addTo(map));
  }
}
for (const kind of Object.keys(FACILITIES)) {
  $(FACILITIES[kind].toggle).addEventListener("change", () => renderFacilityMarkers(kind));
}

function renderFacilityList(kind) {
  const F = FACILITIES[kind];
  const geo = state.facilities[kind];
  if (!geo) return;
  const feats = geo.features.map((f) => ({ f, d: state.start ? L.haversine(state.start, f.geometry.coordinates) : null }));
  if (state.start) feats.sort((a, b) => a.d - b.d);
  const where = state.mode === "swim" ? "your location" : "your start point";
  $(F.hint).textContent = state.start
    ? `Nearest first, by straight-line distance from ${where}.`
    : `Set ${where} to sort ${F.noun} by distance.`;
  const limit = kind === "gym" && !state.gymShowAll ? F.limit : Infinity;
  const list = $(F.list);
  list.innerHTML = "";
  feats.slice(0, limit).forEach(({ f, d }) => {
    const p = f.properties;
    const li = document.createElement("li");
    li.className = "pool";
    li.innerHTML =
      `<button type="button">${escapeHtml(p.name)}</button>` +
      `<span class="dist">${d === null ? "" : `${(d / 1000).toFixed(1)} km`}</span>` +
      `<span class="addr">${escapeHtml(p.address)}, Singapore ${escapeHtml(p.postal)}</span>` +
      `<span class="go">${facilityLinks(f)}</span>`;
    li.querySelector("button").addEventListener("click", () => {
      if (kind === "gym" && isPhone()) setGymPanel(false); // the panel covers the map on phones
      map.flyTo({ center: f.geometry.coordinates, zoom: 15 });
      facilityPopup(kind, f).addTo(map);
    });
    list.appendChild(li);
  });
  if (kind === "gym") {
    const more = $("#gymMore");
    more.hidden = geo.features.length <= F.limit;
    more.textContent = state.gymShowAll ? `Show nearest ${F.limit}` : `Show all ${geo.features.length} gyms`;
  }
}
function renderFacilities() { renderFacilityList("pool"); renderFacilityList("gym"); }
$("#gymMore").addEventListener("click", () => { state.gymShowAll = !state.gymShowAll; renderFacilityList("gym"); });

// The dumbbell button on the map opens the gym panel and shows gym pins.
const isPhone = () => window.matchMedia("(max-width: 760px)").matches;
function setGymPanel(open) {
  $("#gymPanel").hidden = !open;
  $("#gymBtn").setAttribute("aria-expanded", open ? "true" : "false");
  $("#gymBtn").setAttribute("aria-label", open ? "Hide ActiveSG gyms" : "Show ActiveSG gyms");
  if (open) {
    $("#lyrGyms").checked = true;
    renderFacilityMarkers("gym");
    renderFacilityList("gym");
  }
}
$("#gymBtn").addEventListener("click", () => setGymPanel($("#gymPanel").hidden));
$("#gymClose").addEventListener("click", () => { setGymPanel(false); $("#gymBtn").focus(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#gymPanel").hidden) { setGymPanel(false); $("#gymBtn").focus(); }
});

// ---------- Getting home ----------
// From the finish (the start, for a loop): a ride or run home as a cool-down, public transport
// directions, the nearest bus stops with live arrivals, and taxis nearby. The live feeds show
// the situation now, not at the finish time, so the card says so and refreshes every minute.
const HOME_KEY = "home";
const STOP_RADIUS = 500, TAXI_RADIUS = 1000;
state.home = null;      // { p, label }
state.homeLeg = null;   // { key, coords, distance } or { key, error }
state.busStops = null;  // { code: [lng, lat, name, road] }
state.busStopsError = null;
state.taxis = null;     // { at, coords }
let homeLegToken = 0, liveToken = 0, homeMarker = null;

const finishPoint = () => state.end || state.start;
const kmText = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

// The account module listens here to sync home to Firestore. applyingRemote stops data that just
// came from the account being reported back as a local change.
let onUserDataChange = () => {};
let applyingRemote = false;

function saveHome() {
  try {
    if (state.home) localStorage.setItem(HOME_KEY, JSON.stringify(state.home));
    else localStorage.removeItem(HOME_KEY);
  } catch {}
  if (!applyingRemote) onUserDataChange("home");
}

function setHome(p, label) {
  if (!p) {
    state.home = null;
    if (homeMarker) homeMarker.remove();
    homeMarker = null;
    $("#homeQ").value = "";
  } else {
    state.home = { p, label: label || `${p[1].toFixed(5)}, ${p[0].toFixed(5)}` };
    if (!homeMarker) {
      homeMarker = new mapboxgl.Marker({ element: markerEl("home"), draggable: true }).setLngLat(p).addTo(map);
      homeMarker.on("dragend", () => { const ll = homeMarker.getLngLat(); setHome([ll.lng, ll.lat]); });
    } else homeMarker.setLngLat(p);
    $("#homeQ").value = state.home.label;
    if (!label) reverseGeocode(p).then((name) => {
      if (name && state.home && state.home.p === p) { state.home.label = name; $("#homeQ").value = name; saveHome(); }
    });
  }
  saveHome();
  renderHomeLeg();
}

function restoreHome() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(HOME_KEY) || "null"); } catch {}
  if (saved && Array.isArray(saved.p) && saved.p.length === 2 && saved.p.every(Number.isFinite)) setHome(saved.p, saved.label);
  renderHome();
}

async function loadBusStops() {
  try {
    state.busStops = await fetch("data/bus-stops.json").then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    state.stopGrid = L.buildPointGrid(Object.entries(state.busStops).map(([code, s]) => [s[0], s[1], code]));
  } catch (err) {
    state.busStopsError = err.message;
  }
  refreshLive();
  renderBailOuts();
}

function renderHome() {
  const swim = state.mode === "swim";
  $("#homeCard").hidden = swim;
  if (swim) return;
  const f = finishPoint();
  $("#homeBikeNote").hidden = state.mode !== "ride" || !f;
  $("#homeHint").textContent = !f
    ? "Set your start to see how to get home from your finish."
    : state.end
      ? "Options from your finish point (F)."
      : "Options from your start point (S): a loop finishes where it starts.";
  renderHomeLeg();
  refreshLive();
}

// ----- Ride or run home -----
function homeLegFeatures() {
  const leg = state.homeLeg;
  return leg && leg.coords && state.mode !== "swim" && finishPoint() && state.home
    ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: leg.coords } }] }
    : empty();
}

function transitLink(from, to) {
  return `https://www.google.com/maps/dir/?api=1&origin=${from[1].toFixed(6)},${from[0].toFixed(6)}` +
    `&destination=${to[1].toFixed(6)},${to[0].toFixed(6)}&travelmode=transit`;
}

async function renderHomeLeg() {
  const box = $("#homeLeg");
  const f = finishPoint();
  if (!f || !state.home || state.mode === "swim") { box.innerHTML = ""; setData("homeleg", empty()); return; }
  const M = MODES[state.mode];
  const home = state.home.p;
  const transit = `<a href="${transitLink(f, home)}" target="_blank" rel="noopener">Bus and MRT directions ↗</a>`;
  if (L.haversine(f, home) < 200) {
    box.innerHTML = `<div class="home-leg"><span class="big">🏠 You finish at home.</span></div>`;
    setData("homeleg", empty());
    return;
  }
  const key = `${state.mode}|${f.join()}|${home.join()}`;
  if (!state.homeLeg || state.homeLeg.key !== key) {
    const token = ++homeLegToken;
    box.innerHTML = `<p class="hint">Working out your ${M.verb} home…</p>`;
    let leg;
    try {
      const r = await directions([f, home]);
      leg = { key, coords: r.coords, distance: r.distance };
    } catch (err) {
      leg = { key, error: err.message };
    }
    if (token !== homeLegToken) return; // the finish, home or activity changed meanwhile
    state.homeLeg = leg;
  }
  const leg = state.homeLeg;
  setData("homeleg", homeLegFeatures());
  if (leg.error) {
    box.innerHTML = `<div class="home-leg"><span class="detail">No ${M.noun} route home was found.</span><span>${transit}</span></div>`;
    return;
  }
  const km = leg.distance / 1000;
  const route = state.routes[state.selected];
  const sessionKm = route ? route.distance / 1000 : +$("#dist").value || 0;
  const time = state.mode === "run"
    ? `${L.formatDuration((km * (L.parsePace($("#pace").value) || 6)) / 60)} at your pace`
    : `${L.formatDuration(km / Math.max(5, +$("#speed").value || 22))} at ${Math.max(5, +$("#speed").value || 22)} km/h`;
  const emoji = state.mode === "run" ? "🏃" : "🚴";
  box.innerHTML =
    `<div class="home-leg">` +
    `<span class="big">${emoji} ${M.verb[0].toUpperCase() + M.verb.slice(1)} home: ${km.toFixed(1)} km, about ${time}</span>` +
    `<span class="detail">With your ${sessionKm.toFixed(sessionKm < 10 ? 1 : 0)} km ${route ? "route" : "target"}, that's ${(sessionKm + km).toFixed(1)} km for the day. Shown as a blue dashed line.</span>` +
    `<span class="detail">${transit}</span>` +
    `<button type="button" class="secondary" id="homeShow">Show on map</button></div>`;
  $("#homeShow").addEventListener("click", () => {
    const b = new mapboxgl.LngLatBounds();
    leg.coords.forEach((c) => b.extend(c));
    map.fitBounds(b, { padding: isPhone() ? 30 : 60, duration: 800 });
  });
}

// ----- Live buses and taxis -----
async function fetchArrivals(code) {
  const r = await fetch(`https://arrivelah2.busrouter.sg/?id=${encodeURIComponent(code)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).services || [];
}

async function fetchTaxis() {
  if (state.taxis && Date.now() - state.taxis.at < 55 * 1000) return state.taxis.coords;
  const r = await fetch("https://api.data.gov.sg/v1/transport/taxi-availability");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const coords = (j.features && j.features[0] && j.features[0].geometry.coordinates) || [];
  state.taxis = { at: Date.now(), coords };
  return coords;
}

async function refreshLive() {
  const busBox = $("#homeBus"), taxiBox = $("#homeTaxi");
  const f = finishPoint();
  if (!f || state.mode === "swim") { busBox.innerHTML = ""; taxiBox.innerHTML = ""; $("#homeUpdated").textContent = ""; return; }
  const token = ++liveToken;
  // Check up to 4 nearby stops: the closest ones are sometimes served only at weekends.
  const near = state.busStops ? L.nearestStops(state.busStops, f, STOP_RADIUS, 4) : [];
  const [arrivals, taxis] = await Promise.all([
    Promise.allSettled(near.map((s) => fetchArrivals(s.code))),
    fetchTaxis().then((c) => ({ ok: true, c }), (err) => ({ ok: false, err })),
  ]);
  if (token !== liveToken) return; // a newer refresh is on its way
  // Show the 2 closest stops with buses due; if none have any, the 2 closest.
  let pick = near.map((s, i) => i).filter((i) => arrivals[i].status === "fulfilled" && L.nextBuses(arrivals[i].value).length);
  if (!pick.length) pick = near.map((s, i) => i);
  pick = pick.slice(0, 2);
  renderBuses(pick.map((i) => near[i]), pick.map((i) => arrivals[i]));
  renderTaxis(f, taxis);
  $("#homeUpdated").textContent = `Live ${new Date().toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}`;
}

function renderBuses(stops, arrivals) {
  const box = $("#homeBus");
  const head = `<h3>Buses near your finish</h3>`;
  if (!state.busStops) {
    box.innerHTML = `<div class="weather-block">${head}<p class="hint">${state.busStopsError ? `Could not load bus stops: ${escapeHtml(state.busStopsError)}` : "Loading bus stops…"}</p></div>`;
    return;
  }
  if (!stops.length) {
    box.innerHTML = `<div class="weather-block">${head}<p class="hint">No bus stops within ${STOP_RADIUS} m.</p></div>`;
    return;
  }
  const when = (m) => (m === 0 ? "Arr" : `${m} min`);
  box.innerHTML = `<div class="weather-block">${head}` + stops.map((s, i) => {
    const res = arrivals[i];
    let body;
    if (res.status === "rejected") body = `<p class="hint">Live arrivals unavailable: ${escapeHtml(res.reason.message)}</p>`;
    else {
      const rows = L.nextBuses(res.value);
      body = rows.length
        ? `<ul class="bus-list">` + rows.map((b) =>
            `<li><span class="bus-no">${escapeHtml(b.no)}</span>` +
            `<span class="bus-when">${b.mins.map(when).join(", ")}</span>` +
            `<span class="bus-load${b.load === "Packed" ? " packed" : ""}">${escapeHtml(b.load)}${b.accessible ? " ♿" : ""}</span></li>`).join("") + `</ul>`
        : `<p class="hint">No buses due right now. Some services, such as those into parks, run only at weekends or certain hours.</p>`;
    }
    return `<div class="stop"><div class="stop-head"><strong>🚏 ${escapeHtml(s.name)}</strong>` +
      `<span class="dist">${kmText(s.d)} · ${L.walkMinutes(s.d)} min walk</span></div>` +
      `<span class="hint">${escapeHtml(s.road)}${s.road ? " · " : ""}stop ${escapeHtml(s.code)}</span>${body}</div>`;
  }).join("") + `</div>`;
}

function renderTaxis(f, taxis) {
  const box = $("#homeTaxi");
  const head = `<h3>Taxis</h3>`;
  if (!taxis.ok) {
    box.innerHTML = `<div class="weather-block">${head}<p class="hint">Taxi availability unavailable: ${escapeHtml(taxis.err.message)}</p></div>`;
    return;
  }
  const t = L.taxisNear(taxis.c, f, TAXI_RADIUS);
  const closest = t.nearest === null ? ""
    : ` Closest about ${kmText(t.nearest)} away${t.nearest <= 1500 ? `, a ${L.walkMinutes(t.nearest)} min walk` : ""}.`;
  box.innerHTML = `<div class="weather-block">${head}<p class="taxi-line">🚕 <b>${t.count}</b> free within 1 km: <b>${L.taxiLevel(t.count)}</b>.${closest}</p></div>`;
}

// ---------- Bail-out points ----------
// Bus stops spaced along the selected route, for cutting a session short: about every 2 km on
// a run and 5 km on a ride, within 300 m of the route.
const BAIL = { run: { every: 2000 }, ride: { every: 5000 } };
const BAIL_OFF = 300;
const bailMarkers = [];

function routeBailOuts(route) {
  if (!state.stopGrid || !BAIL[route.mode]) return [];
  if (!route.bail) route.bail = L.bailOuts(route.samples, state.stopGrid, { every: BAIL[route.mode].every, maxOff: BAIL_OFF });
  return route.bail;
}

function stopInfo(code) {
  const s = state.busStops && state.busStops[code];
  return s ? { name: s[2], road: s[3] || "" } : { name: `Stop ${code}`, road: "" };
}

function bailPopup(b) {
  const info = stopInfo(b.code);
  const head = `<strong>🚏 ${escapeHtml(info.name)}</strong>km ${(b.d / 1000).toFixed(1)} of your route · ${Math.round(b.off)} m off it<br>` +
    `${escapeHtml(info.road)}${info.road ? " · " : ""}stop ${escapeHtml(b.code)}`;
  const popup = new mapboxgl.Popup({ offset: 14 }).setLngLat(b.p).setHTML(`${head}<p class="hint">Loading live arrivals…</p>`).addTo(map);
  fetchArrivals(b.code).then(
    (services) => {
      const rows = L.nextBuses(services, 5);
      popup.setHTML(head + (rows.length
        ? `<ul class="bail-arrivals">${rows.map((r) => `<li><b>${escapeHtml(r.no)}</b><span>${r.mins.map((m) => (m ? `${m} min` : "Arr")).join(", ")}</span></li>`).join("")}</ul>` +
          `<p class="hint">Live now, not when you get there.</p>`
        : `<p class="hint">No buses due right now.</p>`));
    },
    (err) => popup.setHTML(`${head}<p class="hint">Live arrivals unavailable: ${escapeHtml(err.message)}</p>`),
  );
}

function renderBailOuts() {
  bailMarkers.splice(0).forEach((m) => m.remove());
  const box = $("#bailBox");
  const route = state.routes[state.selected];
  if (!route || !BAIL[route.mode]) { box.hidden = true; return; }
  box.hidden = false;
  const list = $("#bailList");
  list.innerHTML = "";
  if (!state.stopGrid) {
    $("#bailHint").textContent = state.busStopsError ? `Bus stops unavailable: ${state.busStopsError}` : "Loading bus stops…";
    $("#bailMeta").textContent = "";
    return;
  }
  const bails = routeBailOuts(route);
  const isRun = route.mode === "run";
  $("#bailMeta").textContent = bails.length ? `${bails.length} stops` : "";
  $("#bailHint").textContent = !bails.length
    ? `No bus stops within ${BAIL_OFF} m of this route.`
    : isRun
      ? `A bus stop about every 2 km, within ${BAIL_OFF} m of the route, in case you need to cut the run short.`
      : `A bus stop about every 5 km, within ${BAIL_OFF} m of the route. Only bikes within 120 × 70 × 40 cm can board, so on a full-size bike treat these as places to shelter and wait for a pickup.`;
  bails.forEach((b) => {
    const info = stopInfo(b.code);
    const li = document.createElement("li");
    li.className = "pool";
    li.innerHTML =
      `<button type="button">km ${(b.d / 1000).toFixed(1)} · ${escapeHtml(info.name)}</button>` +
      `<span class="dist">${Math.round(b.off)} m off</span>` +
      `<span class="addr">${escapeHtml(info.road)}${info.road ? " · " : ""}stop ${escapeHtml(b.code)}</span>`;
    li.querySelector("button").addEventListener("click", () => { map.flyTo({ center: b.p, zoom: 15 }); bailPopup(b); });
    list.appendChild(li);
  });
  if (!$("#lyrBail").checked) return;
  for (const b of bails) {
    const el = document.createElement("div");
    el.className = "bail-chip";
    el.title = `${stopInfo(b.code).name}, km ${(b.d / 1000).toFixed(1)}`;
    el.innerHTML = `<span class="e">🚏</span><span class="km">${(b.d / 1000).toFixed(0)}</span>`;
    el.addEventListener("click", (e) => { e.stopPropagation(); bailPopup(b); });
    bailMarkers.push(new mapboxgl.Marker({ element: el }).setLngLat(b.p).addTo(map));
  }
}
$("#lyrBail").addEventListener("change", renderBailOuts);

// ---------- Weather (data.gov.sg) ----------
// data.gov.sg allows about 6 requests per 10 s without a key, and a refused request comes back
// without CORS headers (so it shows only as "Failed to fetch"). Space the calls out.
let wxQueue = Promise.resolve();
function wxFetch(path) {
  const run = wxQueue.then(() => wxFetchNow(path));
  wxQueue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1200)));
  return run;
}
async function wxFetchNow(path) {
  const r = await fetch(`https://api-open.data.gov.sg/v2/real-time/api/${path}`, {
    headers: CFG.DATAGOV_API_KEY ? { "x-api-key": CFG.DATAGOV_API_KEY } : {},
  });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const j = await r.json();
  if (j.code !== 0) throw new Error(j.errorMsg || `${path}: error ${j.code}`);
  return j.data;
}
async function loadWeather() {
  const [two, day] = await Promise.allSettled([wxFetch("two-hr-forecast"), wxFetch("twenty-four-hr-forecast")]);
  if (two.status === "fulfilled") state.wx2 = two.value;
  if (day.status === "fulfilled") state.wx24 = day.value;
  const errs = [two, day].filter((x) => x.status === "rejected").map((x) => x.reason.message);
  renderWxMarkers();
  renderWeather(errs);
}

// ---------- Live rain, lightning and flood alerts ----------
// Observations, not forecasts: what the rain gauges and lightning sensors recorded in the last
// few minutes, near the route (or the start, or island-wide when neither is set).
const LIGHTNING_RADIUS = 10000, RAIN_RADIUS = 3000;
state.live = { rain: null, lightning: null, flood: null, errors: [] };
state.liveSummary = null;

const newest = (records) => (records || []).reduce((a, r) => (!a || new Date(r.datetime) > new Date(a.datetime) ? r : a), null);

async function loadLive() {
  const [rain, light, flood] = await Promise.allSettled([
    wxFetch("rainfall"), wxFetch("weather?api=lightning"), wxFetch("weather/flood-alerts"),
  ]);
  const errors = [];
  if (rain.status === "fulfilled") state.live.rain = rain.value; else errors.push(`rain: ${rain.reason.message}`);
  if (light.status === "fulfilled") state.live.lightning = newest(light.value.records); else errors.push(`lightning: ${light.reason.message}`);
  if (flood.status === "fulfilled") state.live.flood = newest(flood.value.records); else errors.push(`floods: ${flood.reason.message}`);
  state.live.errors = errors;
  renderLive();
  renderBanner();
  if (live && live.isActive()) {
    state.incidents = await loadIncidents();
    live.evaluate();
  }
}

/**
 * LTA traffic incidents from the coach Worker's /incidents (only during a live session). Empty
 * when the coach isn't connected, the Worker is older or has no DataMall key, or the call fails.
 */
async function loadIncidents() {
  if (!/\/chat$/.test(CFG.COACH_URL || "")) return [];
  try {
    const r = await fetch(CFG.COACH_URL.replace(/\/chat$/, "/incidents"));
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j.incidents) ? j.incidents.filter((x) => x && typeof x.id === "string" && Array.isArray(x.p)) : [];
  } catch { return []; }
}

/** Points to check: about every 1 km along the selected route, else the start, else none (island-wide). */
function livePoints() {
  const route = state.routes[state.selected];
  if (route && state.mode !== "swim") {
    const pts = [];
    let last = -Infinity;
    for (const s of route.samples) if (s.d - last >= 1000) { pts.push(s.p); last = s.d; }
    pts.push(route.samples.at(-1).p);
    return { pts, where: "your route" };
  }
  if (state.start) return { pts: [state.start], where: state.mode === "swim" ? "your location" : "your start" };
  return { pts: [], where: "Singapore" };
}

const hhmm = (t) => (t ? new Date(t).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" }) : "");

function renderLive() {
  const box = $("#wxLive");
  const { rain, lightning, flood, errors } = state.live;
  if (!rain && !lightning && !flood) {
    box.innerHTML = errors.length ? `<p class="status error">Live readings unavailable: ${escapeHtml(errors.join("; "))}</p>` : "";
    return;
  }
  const { pts, where } = livePoints();
  const rows = [];
  const sum = { where, strikes: null, rain: null };

  if (lightning) {
    const s = L.strikesNear(lightning.item && lightning.item.readings, pts, LIGHTNING_RADIUS);
    sum.strikes = s;
    const scope = pts.length ? `within 10 km of ${where}` : "across Singapore";
    const text = s.total
      ? `${s.total} strike${s.total > 1 ? "s" : ""}${s.ground ? `, ${s.ground} to ground` : ""}${s.nearest !== null ? `, closest ${(s.nearest / 1000).toFixed(1)} km` : ""}`
      : "None";
    rows.push([s.total ? "⚡" : "✅", `Lightning ${scope}`, text, s.total > 0, `Latest reading ${hhmm(lightning.datetime)}`]);
  }
  if (rain) {
    const values = rain.readings && rain.readings[0] ? rain.readings[0].data : [];
    const r = L.rainNear(rain.stations, values, pts, RAIN_RADIUS);
    sum.rain = r;
    const fmt = (x) => `${L.rainLevel(x.value)}${x.value > 0 ? `, ${x.value} mm in 5 min` : ""}`;
    if (r.nearest) {
      rows.push([r.nearest.value > 0 ? "🌧️" : "☀️", `Rain gauge nearest ${where === "your route" ? "your start" : where} (${r.nearest.name}, ${(r.nearest.d / 1000).toFixed(1)} km)`, fmt(r.nearest), r.nearest.value > 0]);
    }
    const scope = pts.length ? `within 3 km of ${where}` : "across Singapore";
    if (r.wettest && r.wettest.value > 0 && (!r.nearest || r.wettest.name !== r.nearest.name)) {
      rows.push(["🌧️", `Wettest gauge ${scope} (${r.wettest.name})`, fmt(r.wettest), true]);
    } else if (!r.nearest || r.stations > 1) {
      const text = !r.stations ? "No gauges nearby" : r.wet ? `${r.wet} of ${r.stations} wet` : `All ${r.stations} dry`;
      rows.push([r.wet ? "🌧️" : "☀️", `Rain gauges ${scope}`, text, r.wet > 0]);
    }
  }
  if (flood) {
    const alerts = L.floodTexts(flood.item && flood.item.readings);
    rows.push([alerts.length ? "🌊" : "✅", "Flood alerts, island-wide", alerts.length ? alerts.join("; ") : "None", alerts.length > 0]);
  }

  state.liveSummary = sum;
  const stamp = rain && rain.readings && rain.readings[0] ? ` · gauges at ${hhmm(rain.readings[0].timestamp)}` : "";
  const advice = sum.strikes && sum.strikes.total
    ? `<p class="banner">⚡ Lightning nearby. Stay off the bike, out of the pool and off open ground until 30 minutes after the last strike.</p>`
    : "";
  box.innerHTML =
    `<div class="weather-block"><h3>Live now${escapeHtml(stamp)}</h3>${advice}<ul class="wx-list">` +
    rows.map(([emo, label, text, wet, title]) =>
      `<li${title ? ` title="${escapeHtml(title)}"` : ""}><span class="emo" aria-hidden="true">${emo}</span><span>${escapeHtml(label)}</span>` +
      `<span class="fc ${wet ? "wet" : ""}">${escapeHtml(text)}</span></li>`).join("") +
    `</ul>${errors.length ? `<p class="status error">Some live readings unavailable: ${escapeHtml(errors.join("; "))}</p>` : ""}</div>`;
}

function shortForecast(text) {
  return (text || "").replace(/\s*\((Day|Night)\)/, "");
}
function forecast2h() {
  const item = state.wx2 && state.wx2.items && state.wx2.items[0];
  const map = new Map();
  if (item) for (const f of item.forecasts) map.set(f.area, f.forecast);
  return { item, map };
}
/** The 2-hour forecast area closest to a point. */
function nearestArea(p) {
  let best = null, bd = Infinity;
  for (const a of (state.wx2 && state.wx2.area_metadata) || []) {
    const d = L.haversine(p, [a.label_location.longitude, a.label_location.latitude]);
    if (d < bd) { bd = d; best = a.name; }
  }
  return best;
}

function renderNow() {
  renderLive();
  const box = $("#wxNow");
  const { item, map: fc } = forecast2h();
  const rec = state.wx24 && state.wx24.records && state.wx24.records[0];
  if (!item && !rec) { box.innerHTML = ""; return; }
  const here = state.start || SG_CENTRE;
  const area = item ? nearestArea(here) : null;
  const text = area ? fc.get(area) : rec.general.forecast.text;
  const where = area ? (state.start ? `Near your start (${area})` : `${area}, central Singapore`) : "Singapore";
  const temp = rec ? ` · ${rec.general.temperature.low}–${rec.general.temperature.high}°C today` : "";
  const emoji = L.weatherEmoji(text);
  box.innerHTML =
    `<span class="big" aria-hidden="true">${emoji}</span>` +
    `<span class="what">${escapeHtml(shortForecast(text))}</span>` +
    `<span class="detail">${escapeHtml(where)}, next 2 hours${escapeHtml(temp)}</span>`;
  $("#wxHeadIcon").textContent = emoji;
}

function renderWeather(errors = []) {
  const route = state.routes[state.selected];
  const { item, map: fc } = forecast2h();
  const along = $("#wxAlong"), day = $("#wx24");
  along.innerHTML = ""; day.innerHTML = "";
  renderNow();
  if (item) {
    $("#wxUpdated").textContent = item.valid_period.text;
    if (route) {
      const names = L.areasAlong(route.samples, state.wx2.area_metadata);
      route.wetAreas = names.filter((n) => L.isWet(fc.get(n)));
      along.innerHTML =
        `<div class="weather-block"><h3>Along your route, next 2 hours</h3><ul class="wx-list">` +
        names.map((n) => {
          const t = fc.get(n) || "";
          return `<li><span class="emo" aria-hidden="true">${L.weatherEmoji(t)}</span><span>${escapeHtml(n)}</span>` +
            `<span class="fc ${L.isWet(t) ? "wet" : ""}">${escapeHtml(shortForecast(t) || "No forecast")}</span></li>`;
        }).join("") + "</ul></div>";
    } else {
      const wet = [...fc.entries()].filter(([, t]) => L.isWet(t)).map(([a]) => a);
      along.innerHTML = `<p class="hint">${wet.length ? `🌧️ Wet weather in the next 2 hours around ${escapeHtml(wet.slice(0, 6).join(", "))}${wet.length > 6 ? ` and ${wet.length - 6} more areas` : ""}.` : "☀️ No rain in the 2-hour forecast for any area."} Build a route to see the forecast along it.</p>`;
    }
  }
  const rec = state.wx24 && state.wx24.records && state.wx24.records[0];
  if (rec) {
    const g = rec.general;
    const regions = route ? [...new Set(route.samples.filter((_, i) => i % 20 === 0).map((s) => L.regionFor(s.p)))] : ["north", "south", "east", "west", "central"];
    const head = regions.map((r) => `<th>${r[0].toUpperCase() + r.slice(1)}</th>`).join("");
    const rows = rec.periods.map((p) => {
      const cells = regions.map((r) => {
        const t = p.regions[r] ? p.regions[r].text : "";
        return `<td class="${L.isWet(t) ? "wet" : ""}"><span class="emo" aria-hidden="true">${L.weatherEmoji(t)}</span>${escapeHtml(shortForecast(t))}</td>`;
      }).join("");
      return `<tr><th>${escapeHtml(p.timePeriod.text)}</th>${cells}</tr>`;
    }).join("");
    day.innerHTML =
      `<div class="weather-block"><h3>Next 24 hours${route ? ", your route's regions" : ""}</h3>` +
      `<p class="wx-general"><span>${L.weatherEmoji(g.forecast.text)} ${escapeHtml(g.forecast.text)}</span><span>🌡️ <b>${g.temperature.low}–${g.temperature.high}°C</b></span>` +
      `<span>💧 <b>${g.relativeHumidity.low}–${g.relativeHumidity.high}%</b></span><span>💨 <b>${escapeHtml(g.wind.direction)} ${g.wind.speed.low}–${g.wind.speed.high} km/h</b></span></p>` +
      `<div class="table-scroll"><table><thead><tr><th>Period</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    if (route) {
      const now = rec.periods.find((p) => new Date(p.timePeriod.end) > new Date()) || rec.periods[0];
      route.wetRegions = regions.filter((r) => now.regions[r] && L.isWet(now.regions[r].text));
    }
  }
  if (errors.length) day.insertAdjacentHTML("beforeend", `<p class="status error">Weather unavailable: ${escapeHtml(errors.join("; "))}</p>`);
  renderBanner();
}

function renderBanner() {
  const b = $("#wetBanner");
  const route = state.routes[state.selected];
  if (!route) { b.hidden = true; return; }
  const parts = [];
  if (route.wetAreas && route.wetAreas.length) parts.push(`showers or rain in the next 2 hours around ${route.wetAreas.join(", ")}`);
  if (route.wetRegions && route.wetRegions.length) parts.push(`wet weather in the current 24-hour period for the ${route.wetRegions.join(" and ")}`);
  const live = state.liveSummary;
  if (live && live.where === "your route") {
    if (live.strikes && live.strikes.total) parts.unshift(`lightning within 10 km of your route right now`);
    if (live.rain && live.rain.wettest && live.rain.wettest.value >= 0.5) parts.push(`${L.rainLevel(live.rain.wettest.value).toLowerCase()} rain falling now near ${live.rain.wettest.name}`);
  }
  b.hidden = !parts.length;
  const icon = live && live.where === "your route" && live.strikes && live.strikes.total ? "⚡" : "🌧️";
  b.textContent = parts.length ? `${icon} Weather alert: ${parts.join("; ")}.` : "";
}

// ---------- Elevation from Mapbox terrain tiles ----------
const tileCache = new Map();
const TERRAIN_Z = 14;
function terrainTile(x, y) {
  const key = `${x}/${y}`;
  if (!tileCache.has(key)) {
    tileCache.set(key, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d", { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        resolve({ size: img.width, data: g.getImageData(0, 0, img.width, img.height).data });
      };
      img.onerror = () => resolve(null);
      img.src = `https://api.mapbox.com/v4/mapbox.terrain-rgb/${TERRAIN_Z}/${x}/${y}.pngraw?access_token=${TOKEN}`;
    }));
  }
  return tileCache.get(key);
}
async function elevations(samples) {
  const pos = samples.map((s) => L.lonLatToTile(s.p[0], s.p[1], TERRAIN_Z));
  const keys = [...new Set(pos.map(([x, y]) => `${Math.floor(x)}/${Math.floor(y)}`))];
  await Promise.all(keys.map((k) => { const [x, y] = k.split("/").map(Number); return terrainTile(x, y); }));
  return Promise.all(pos.map(async ([fx, fy]) => {
    const x = Math.floor(fx), y = Math.floor(fy);
    const t = await terrainTile(x, y);
    if (!t) return NaN;
    const px = Math.min(t.size - 1, Math.floor((fx - x) * t.size));
    const py = Math.min(t.size - 1, Math.floor((fy - y) * t.size));
    const i = (py * t.size + px) * 4;
    return L.decodeTerrainRGB(t.data[i], t.data[i + 1], t.data[i + 2]);
  }));
}

// ---------- Routing ----------
async function directions(coords, profile = MODES[state.mode].profile) {
  const path = coords.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(";");
  const url = `https://api.mapbox.com/directions/v5/mapbox/${profile}/${path}?geometries=geojson&overview=full&continue_straight=true&access_token=${TOKEN}`;
  const r = await fetch(url);
  const j = await r.json();
  if (j.code !== "Ok" || !j.routes || !j.routes.length) throw new Error(j.message || j.code || `HTTP ${r.status}`);
  // Shaping waypoints often cause ride-there-and-turn-back spurs; cut them out.
  const trimmed = L.trimSpurs(j.routes[0].geometry.coordinates);
  return { coords: trimmed, distance: L.lineLength(trimmed) };
}

/**
 * Move a shaping point onto the cycling network. A point with no path nearby is usually
 * in the sea or on an island with no bike access, so search wider before giving up.
 */
function snap(p, maxDist) {
  return L.nearestPoint(state.vertexGrid, p, maxDist) || L.nearestPoint(state.vertexGrid, p, 5000) || p;
}

/** Candidate shapes. Each has a waypoint generator taking a scale in metres. */
function makeSeeds(start, end, want) {
  const seeds = [];
  const isLoop = !end || L.haversine(start, end) < 250;
  const offset = Math.random() * 60;
  if (isLoop) {
    // Sheltered runs use more shaping points, each snapped onto a covered walkway, so more of
    // the route can follow the shelter (Mapbox picks the shortest path between them).
    const n = want.shelter ? (want.distance < 15000 ? 6 : 8) : want.distance < 15000 ? 3 : want.distance < 60000 ? 4 : 5;
    for (let k = 0; k < 6; k++) {
      const b = (offset + k * 60) % 360, cw = k % 2 === 0;
      seeds.push({ label: "Loop", shape: (s) => L.loopShape(start, s, b, n, cw), end: start, hill: want.gain > 0 && k % 2 === 1 });
    }
  } else {
    const direct = L.haversine(start, end);
    if (want.distance < direct * 1.3) {
      seeds.push({ label: "Direct", shape: () => [], end, direct: true });
    }
    if (want.distance > direct * 1.2) {
      for (const side of [1, -1]) {
        for (const n of want.shelter ? [4, 5] : [2, 3]) {
          seeds.push({ label: "Detour", shape: (s) => L.arcShape(start, end, s, n, side), end, hill: want.gain > 0 && n === 3 });
        }
      }
    }
  }
  return seeds;
}

function addClimb(wps, want) {
  if (!wps.length) return { wps, climb: null };
  const cx = wps.reduce((a, p) => a + p[0], 0) / wps.length, cy = wps.reduce((a, p) => a + p[1], 0) / wps.length;
  const reach = Math.max(3000, want.distance / 3);
  const near = CLIMBS.map((c) => ({ c, d: L.haversine(c.p, [cx, cy]) })).filter((x) => x.d < reach).sort((a, b) => a.d - b.d)[0];
  if (!near) return { wps, climb: null };
  let bi = 0, bd = Infinity;
  wps.forEach((w, i) => { const d = L.haversine(w, near.c.p); if (d < bd) { bd = d; bi = i; } });
  const out = wps.slice();
  out[bi] = near.c.p;
  return { wps: out, climb: near.c.name };
}

async function runSeed(seed, start, want, onRequest) {
  if (seed.direct) {
    onRequest();
    const r = await directions([start, seed.end]);
    return { ...r, label: "Direct", climb: null };
  }
  const lengthAt = (s) => L.polyLength(start, seed.shape(s), seed.end);
  let scale = L.solveScale(lengthAt, want.distance, 1.3);
  let best = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const reach = Math.max(300, scale * 0.15);
    // Rides: snap each shaping point to the nearest preferred network (cycling paths, main roads, or both).
    const rideSnap = (p) => {
      const r = Math.max(400, scale * 0.2);
      const cands = [];
      if (want.paths) cands.push(L.nearestPoint(state.vertexGrid, p, r));
      if (want.roads && state.roads) cands.push(L.nearestPoint(state.roads.grid, p, r));
      return cands.filter(Boolean).sort((a, b) => L.haversine(p, a) - L.haversine(p, b))[0] || null;
    };
    let wps = seed.shape(scale).map((p) =>
      (want.shelter && L.nearestPoint(state.shelter.grid, p, Math.max(400, scale * 0.25))) || rideSnap(p) || snap(p, reach));
    let climb = null;
    if (seed.hill) ({ wps, climb } = addClimb(wps, want));
    onRequest();
    let r;
    try { r = await directions([start, ...wps, seed.end]); } catch {
      scale *= 0.75; // usually a waypoint Mapbox cannot reach: try a tighter shape
      continue;
    }
    const err = Math.abs(r.distance - want.distance) / want.distance;
    if (!best || err < best.err) best = { ...r, err, label: seed.label, climb };
    if (err < 0.04) break;
    scale = L.rescale(scale, want.distance, r.distance);
  }
  return best;
}

async function pool(tasks, size) {
  const results = new Array(tasks.length);
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const k = i++;
      try { results[k] = await tasks[k](); } catch { results[k] = null; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
  return results;
}

async function analyse(r, mode = state.mode) {
  const samples = L.resample(r.coords, 25);
  // For sheltered runs, "coverage" is the share under cover; otherwise the share on cycling paths.
  const sheltered = preferShelter() && !!state.shelter;
  let cov, pathCov = null, roadCov = null;
  if (sheltered) cov = L.coverage(state.shelter.segIndex, samples, 12);
  else {
    // Rides: coverage on cycling paths, and on main roads when that's preferred. "coverage" (used
    // for ranking and colour) is the share on whichever networks the rider prefers.
    const paths = L.coverage(state.segIndex, samples, 15);
    const roads = preferRoads() && state.roads ? L.coverage(state.roads.segIndex, samples, 15) : null;
    pathCov = paths.fraction;
    roadCov = roads ? roads.fraction : null;
    cov = roads ? (preferPaths() ? L.unionFlags(paths.flags, roads.flags) : roads) : paths;
  }
  const elevRaw = await elevations(samples);
  // Calibrated on known routes: ~375 m smoothing and a 5 m threshold keep flat East Coast Park
  // near zero while a Mount Faber climb still reads close to its true ~85 m.
  const elev = L.smooth(elevRaw, 15);
  const { gain, loss } = L.elevationGain(elev, 5);
  return {
    ...r, mode, sheltered, samples, elev, flags: cov.flags, coverage: cov.fraction, pathCov, roadCov,
    gain, loss, retrace: L.retraceFraction(samples), distance: samples.at(-1).d,
  };
}

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.start) return status("Set a start point first: search for a place or click the map.", true);
  clampDistance();
  if (!state.segIndex) return status("Still loading the cycling path network. Try again in a moment.", true);
  const M = MODES[state.mode];
  if (state.mode === "run" && Number.isNaN(L.parsePace($("#pace").value))) {
    return status("Enter your pace as minutes and seconds per km, for example 5:30.", true);
  }
  const want = {
    distance: Math.max(M.floor, +$("#dist").value || M.def) * 1000,
    gain: Math.max(0, +$("#gain").value || 0),
    pathWeight: M.pathWeight, // preference for the rider's chosen networks when ranking (rides only)
  };
  if (state.mode === "ride") {
    want.paths = preferPaths();
    want.roads = preferRoads();
    if (want.roads) {
      status("Loading main roads…");
      try { await loadRoads(); } catch (err) { return status(`Could not load main roads: ${err.message}`, true); }
    }
    if (!want.paths && !want.roads) want.pathWeight = 0; // no preference: rank on distance and climb only
  }
  if (preferShelter()) {
    // Runs that prefer shelter rank by the share under cover instead.
    status("Loading sheltered walkways…");
    try { await loadShelter(); } catch (err) { return status(`Could not load sheltered walkways: ${err.message}`, true); }
    want.shelter = true;
    want.pathWeight = 0.9;
  }
  const btn = $("#build");
  btn.disabled = true;
  try {
    const seeds = makeSeeds(state.start, state.end, want);
    let sent = 0;
    const maxReq = seeds.reduce((a, s) => a + (s.direct ? 1 : 3), 0);
    const tick = () => status(`Asking Mapbox for ${M.noun} routes… ${++sent} of up to ${maxReq}`);
    const raw = (await pool(seeds.map((s) => () => runSeed(s, state.start, want, tick)), 3)).filter(Boolean);
    if (!raw.length) throw new Error(`Mapbox returned no ${M.noun} routes for these points.`);
    status("Checking elevation…");
    const analysed = await Promise.all(raw.map((r) => analyse(r)));
    analysed.forEach((r) => (r.score = L.scoreRoute(r, want)));
    analysed.sort((a, b) => a.score - b.score);
    const picked = [];
    for (const r of analysed) {
      const dup = picked.some((p) => Math.abs(p.distance - r.distance) < 150 && Math.abs(p.coverage - r.coverage) < 0.02);
      if (!dup) picked.push(r);
      if (picked.length === 3) break;
    }
    state.routes = picked;
    state.want = want;
    const b = picked[0];
    const off = Math.abs(b.distance - want.distance) / want.distance;
    const notes = [off > 0.1
      ? `Closest match is ${(b.distance / 1000).toFixed(1)} km. The roads and paths here made ${(want.distance / 1000).toFixed(0)} km hard to hit exactly.`
      : `Found ${picked.length} route${picked.length > 1 ? "s" : ""}. Best match first.`];
    const maxGain = Math.max(...picked.map((r) => r.gain));
    if (want.gain > 0 && maxGain < want.gain * 0.7) {
      notes.push(`The most climbing found is ${Math.round(maxGain)} m. Singapore's climbs are short, so try a longer distance or a start nearer the south-west ridge (Kent Ridge, Mount Faber).`);
    }
    status(notes.join(" "));
    expandSection($("#results")); // new routes should be visible even if the section was collapsed
    selectRoute(0, true);
  } catch (err) {
    status(`Could not build a route: ${err.message}`, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------- Results ----------
function altFeatures() {
  return {
    type: "FeatureCollection",
    features: state.routes.map((r, i) => i === state.selected ? null : {
      type: "Feature", properties: { idx: i }, geometry: { type: "LineString", coordinates: r.coords },
    }).filter(Boolean),
  };
}
function selectedFeatures() {
  const r = state.routes[state.selected];
  if (!r) return empty();
  if (r.sheltered) {
    // Sheltered runs: covered stretches in the shelter colour, open stretches in the "off" colour.
    const features = L.flagRuns(r.samples, r.flags);
    features.forEach((f) => { f.properties.sh = f.properties.on; });
    return { type: "FeatureCollection", features };
  }
  // Other runs are drawn in one colour: the cycling-path split only matters for rides.
  const flags = r.mode === "run" ? r.flags.map(() => true) : r.flags;
  return { type: "FeatureCollection", features: L.flagRuns(r.samples, flags) };
}

function selectRoute(i, fit = false) {
  state.selected = i;
  setData("alts", altFeatures());
  setData("route", selectedFeatures());
  const r = state.routes[i];
  renderRouteList();
  renderWeather();
  renderHomeLeg();
  renderBailOuts();
  drawProfile(r);
  $("#results").hidden = false;
  if (live) live.routeChanged();
  if (fit && r) {
    const b = new mapboxgl.LngLatBounds();
    state.routes.forEach((x) => x.coords.forEach((c) => b.extend(c)));
    const mobile = window.matchMedia("(max-width: 760px)").matches;
    map.fitBounds(b, { padding: mobile ? 30 : 60, duration: 800 });
  }
}

function renderRouteList() {
  const speed = Math.max(5, +$("#speed").value || 22);
  const pace = L.parsePace($("#pace").value) || 6;
  $("#routeList").innerHTML = "";
  state.routes.forEach((r, i) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "route";
    btn.setAttribute("aria-pressed", i === state.selected ? "true" : "false");
    const km = r.distance / 1000;
    const isRun = r.mode === "run";
    const pct = Math.round(r.coverage * 100);
    const time = isRun ? L.formatDuration((km * pace) / 60) : L.formatDuration(km / speed);
    const extra = isRun
      ? `<span>at ${L.formatPace(pace)} /km</span>${r.sheltered ? `<span>${pct}% sheltered</span>` : ""}`
      : `<span>${Math.round((r.pathCov ?? r.coverage) * 100)}% on cycling paths</span>` +
        (r.roadCov != null ? `<span>${Math.round(r.roadCov * 100)}% on main roads</span>` : "");
    const showBar = !isRun || r.sheltered;
    btn.innerHTML =
      `<span class="rank">${String.fromCharCode(65 + i)}</span>` +
      `<span class="main">${km.toFixed(1)} km · ↑${Math.round(r.gain)} m</span>` +
      `<span class="sub stats"><span>${time}</span>${extra}` +
      `${r.climb ? `<span>via ${escapeHtml(r.climb)}</span>` : ""}${r.retrace > 0.15 ? `<span>${Math.round(r.retrace * 100)}% covered twice</span>` : ""}</span>` +
      (showBar ? `<span class="cov-bar${r.sheltered ? " shelter" : ""}" aria-hidden="true"><i style="width:${pct}%"></i></span>` : "");
    btn.addEventListener("click", () => selectRoute(i));
    li.appendChild(btn);
    $("#routeList").appendChild(li);
  });
}
$("#speed").addEventListener("input", () => { if (state.routes.length) renderRouteList(); renderHomeLeg(); });
$("#pace").addEventListener("input", () => { if (state.routes.length) renderRouteList(); renderHomeLeg(); });
$("#dist").addEventListener("input", () => renderHomeLeg());
$("#distR").addEventListener("input", () => renderHomeLeg());

// ---------- Ride / Run switch ----------
function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  const M = MODES[mode];
  document.querySelectorAll(".mode-btn").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode ? "true" : "false"));
  document.querySelectorAll("[data-verb]").forEach((el) => (el.textContent = M.verb));
  const swim = mode === "swim";
  $("#speedField").hidden = mode !== "ride";
  $("#paceField").hidden = mode !== "run";
  $("#shelterField").hidden = mode !== "run";
  $("#rideField").hidden = mode !== "ride";
  updateLegend();
  if (mode === "run" && $("#preferShelter").checked) { $("#lyrShelter").checked = true; syncShelterLayer(); }
  // Swim mode is a pool finder: no finish, targets or route building.
  $("#endField").hidden = swim;
  $("#targetCard").hidden = swim;
  $("#buildBox").hidden = swim;
  $("#poolsCard").hidden = !swim;
  $("#startLabel").textContent = swim ? "Your location" : "Start";
  if (swim && state.end) setPlace("end", null);
  if (swim) setPick(null);
  // Distance range and default for this activity.
  if (!swim) {
    $("#distR").max = M.rangeMax;
    $("#distR").min = M.rangeMin;
    $("#dist").min = M.floor;
    $("#dist").value = M.def;
    $("#distR").value = M.def;
  }
  // Layers follow the activity; the toggles stay available.
  $("#lyrParking").checked = mode === "ride";
  if (map.getLayer("parking")) map.setLayoutProperty("parking", "visibility", mode === "ride" ? "visible" : "none");
  $("#lyrPools").checked = swim;
  renderFacilityMarkers("pool");
  renderFacilities();
  // Routes from the other activity no longer apply.
  state.routes = [];
  state.selected = 0;
  setData("alts", altFeatures());
  setData("route", selectedFeatures());
  $("#results").hidden = true;
  status("");
  updateHint();
  updateMinDistance();
  renderWeather();
  renderHome();
  renderBailOuts();
}
document.querySelectorAll(".mode-btn").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));

function drawProfile(r) {
  const cv = $("#profile");
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 340, h = 120;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!r) return;
  const elev = r.elev.map((v) => (Number.isFinite(v) ? v : 0));
  const lo = Math.min(...elev), hi = Math.max(...elev);
  const top = Math.max(hi, lo + 20);
  const padL = 34, padB = 18, padT = 6;
  const X = (d) => padL + (d / r.distance) * (w - padL - 4);
  const Y = (v) => padT + (1 - (v - lo) / (top - lo)) * (h - padT - padB);
  g.strokeStyle = css("--line"); g.lineWidth = 1;
  g.fillStyle = css("--muted"); g.font = `11px ${css("--font-data")}`;
  g.textAlign = "right"; g.textBaseline = "middle";
  for (const v of [lo, (lo + top) / 2, top]) {
    g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(w - 4, Y(v)); g.stroke();
    g.fillText(`${Math.round(v)}`, padL - 4, Y(v));
  }
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  const km = r.distance / 1000, step = km > 60 ? 20 : km > 25 ? 10 : km > 10 ? 5 : 2;
  for (let k = 0; k <= km; k += step) g.fillText(`${k}`, X(k * 1000), h - 4);
  g.beginPath();
  g.moveTo(X(0), Y(lo));
  r.samples.forEach((s, i) => g.lineTo(X(s.d), Y(elev[i])));
  g.lineTo(X(r.distance), Y(lo));
  g.closePath();
  g.globalAlpha = 0.25; g.fillStyle = css("--brand"); g.fill(); g.globalAlpha = 1;
  g.beginPath();
  r.samples.forEach((s, i) => (i ? g.lineTo(X(s.d), Y(elev[i])) : g.moveTo(X(s.d), Y(elev[i]))));
  g.strokeStyle = css("--brand"); g.lineWidth = 2; g.stroke();
  $("#profileMeta").textContent = `↑${Math.round(r.gain)} m ↓${Math.round(r.loss)} m · ${Math.round(lo)}–${Math.round(hi)} m`;
}
window.addEventListener("resize", () => drawProfile(state.routes[state.selected]));

$("#gpx").addEventListener("click", () => {
  const r = state.routes[state.selected];
  if (!r) return;
  const name = `Cyclical ${(r.distance / 1000).toFixed(1)} km ${MODES[r.mode].verb}`;
  const blob = new Blob([L.toGPX(name, r.samples, r.elev)], { type: "application/gpx+xml" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `cyclical-${r.mode}-${(r.distance / 1000).toFixed(0)}km.gpx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
});

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------- Collapsible sections ----------
// Each side-panel card gets a chevron button. Collapsed sections are remembered per browser.
function makeCollapsible(card, i) {
  const head = card.querySelector(".card-head");
  const body = card.querySelector(".card-body");
  if (!head || !body) return;
  const key = card.id || card.getAttribute("aria-labelledby") || `card-${i}`;
  if (!body.id) body.id = `${key}-body`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chev";
  btn.setAttribute("aria-controls", body.id);
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
  head.appendChild(btn);
  const title = () => (head.querySelector("h2") ? head.querySelector("h2").textContent : "section");
  const set = (collapsed, save = true) => {
    card.classList.toggle("collapsed", collapsed);
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    btn.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} ${title()}`);
    if (save) { try { localStorage.setItem(`collapse:${key}`, collapsed ? "1" : "0"); } catch {} }
  };
  let saved = null;
  try { saved = localStorage.getItem(`collapse:${key}`); } catch {}
  set(saved === "1", false);
  btn.addEventListener("click", () => set(!card.classList.contains("collapsed")));
  // Clicking the header bar also toggles, except on its own controls.
  head.addEventListener("click", (e) => { if (!e.target.closest("button, a, input")) btn.click(); });
}
function expandSection(card) {
  if (card.classList.contains("collapsed")) card.querySelector(".chev").click();
}
document.querySelectorAll(".panel .card").forEach(makeCollapsible);

// ---------- AI Coach bridge ----------
// What the coach's tools can see and do. The model gets place names, never coordinates, and only
// whether a home is set, not where it is.
const coachOutlook = { at: 0, days: null };
async function fourDayOutlook() {
  if (coachOutlook.days && Date.now() - coachOutlook.at < 30 * 60 * 1000) return coachOutlook.days;
  const d = await wxFetch("four-day-outlook");
  const rec = (d.records || []).reduce((a, r) => (!a || new Date(r.updatedTimestamp || r.timestamp) > new Date(a.updatedTimestamp || a.timestamp) ? r : a), null);
  const days = ((rec && rec.forecasts) || []).map((f) => ({
    date: String(f.timestamp || "").slice(0, 10),
    day: f.day,
    summary: (f.forecast && (f.forecast.summary || f.forecast.text)) || "",
    temp_c: f.temperature ? `${f.temperature.low}-${f.temperature.high}` : null,
    humidity_pct: f.relativeHumidity ? `${f.relativeHumidity.low}-${f.relativeHumidity.high}` : null,
    wind: f.wind ? `${f.wind.direction} ${f.wind.speed.low}-${f.wind.speed.high} km/h` : null,
  }));
  coachOutlook.days = days;
  coachOutlook.at = Date.now();
  return days;
}

const coachApi = {
  coachUrl: CFG.COACH_URL || "",
  escapeHtml,
  isPhone,
  cachedOutlook: () => coachOutlook.days,
  context() {
    const now = new Date();
    return {
      today: now.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }),
      weekday: now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", weekday: "long" }),
      time_now: now.toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" }),
      selected_activity: state.mode,
      start: state.start ? $("#startQ").value || "set on the map" : null,
      finish: state.end ? $("#endQ").value || "set on the map" : state.start ? "same as start (loop)" : null,
      home_set: !!state.home,
      run_prefers_shelter: $("#preferShelter").checked,
      ride_prefers: { cycling_paths: $("#preferPaths").checked, main_roads: $("#preferRoads").checked },
      ride_speed_kmh: Math.max(5, +$("#speed").value || 22),
      run_pace_min_per_km: L.formatPace(L.parsePace($("#pace").value) || 6),
      route_limits: { ride_km: [MODES.ride.floor, MODES.ride.rangeMax], run_km: [MODES.run.floor, MODES.run.rangeMax], ride_climb_m: [0, 1000] },
    };
  },
  async weatherOutlook() {
    const out = {};
    try { out.four_day = await fourDayOutlook(); } catch (err) { out.four_day_error = err.message; }
    const rec = state.wx24 && state.wx24.records && state.wx24.records[0];
    if (rec) {
      out.next_24h = {
        general: rec.general.forecast.text,
        temp_c: `${rec.general.temperature.low}-${rec.general.temperature.high}`,
        periods: rec.periods.map((p) => ({ period: p.timePeriod.text, by_region: Object.fromEntries(Object.entries(p.regions).map(([k, v]) => [k, v.text])) })),
      };
    }
    const live = state.liveSummary;
    if (live) {
      out.live_now = {
        checked_near: live.where,
        lightning_strikes_within_10km: live.strikes ? live.strikes.total : null,
        wettest_gauge_nearby: live.rain && live.rain.wettest ? `${live.rain.wettest.name}: ${L.rainLevel(live.rain.wettest.value)}` : null,
      };
    }
    out.note = "No forecast exists beyond the 4-day outlook.";
    return out;
  },
  facilities(kind, limit) {
    const geo = state.facilities[kind];
    if (!geo) return { error: `The ${kind} list hasn't loaded.` };
    const from = state.start || (state.home && state.home.p);
    const rows = geo.features.map((f) => ({ f, d: from ? L.haversine(from, f.geometry.coordinates) : null }));
    if (from) rows.sort((a, b) => a.d - b.d);
    return {
      sorted_from: state.start ? "start" : state.home ? "home" : "not sorted: no start or home set",
      [kind === "gym" ? "gyms" : "pools"]: rows.slice(0, limit).map(({ f, d }) => ({
        name: f.properties.name, address: f.properties.address, km: d === null ? null : +(d / 1000).toFixed(1),
      })),
    };
  },
  buildRoute(mode, km, gain) {
    setMode(mode);
    $("#distR").max = Math.max(+$("#distR").max, km);
    $("#dist").value = km; $("#distR").value = km;
    $("#gain").value = gain; $("#gainR").value = gain;
    clampDistance();
    renderHomeLeg();
    document.querySelectorAll(".panel .card").forEach((c) => { if (c.querySelector("#startQ") || c.id === "targetCard") expandSection(c); });
    $(".panel").scrollTo({ top: 0, behavior: "smooth" });
    if (!state.start) {
      status(`Coach set up a ${km} km ${MODES[mode].noun} route. Set a start point, then press Build routes.`);
      $("#startQ").focus();
      return;
    }
    $("#form").requestSubmit();
  },
  showPools() {
    setMode("swim");
    expandSection($("#poolsCard"));
    $("#poolsCard").scrollIntoView({ behavior: "smooth", block: "start" });
  },
  showGyms() { setGymPanel(true); },
};

// ---------- Boot ----------
updateHint();
updateLegend();
if ($("#preferRoads").checked) $("#lyrRoads").checked = true;
loadData()
  .catch((err) => status(`Could not load the cycling path data: ${err.message}`, true))
  .then(() => { syncShelterLayer(); syncRoadsLayer(); }); // optional layers after the main data, when they're on
loadFacilities("pool").catch((err) => ($("#poolHint").textContent = `Could not load the pool list: ${err.message}`));
loadFacilities("gym").catch((err) => ($("#gymHint").textContent = `Could not load the gym list: ${err.message}`));
loadWeather().catch((err) => renderWeather([err.message]));
restoreHome();
loadBusStops();
coachApi.onSave = () => { if (!applyingRemote) onUserDataChange("coach"); };
const coach = initCoach(coachApi);

// Live session: what live.js can see and do in the app.
live = initLive({
  map, mapboxgl, escapeHtml,
  demo: new URLSearchParams(location.search).has("demo"),
  getRoute: () => (state.mode === "swim" ? null : state.routes[state.selected] || null),
  replaceRoute(next) { state.routes[state.selected] = next; selectRoute(state.selected); },
  finishPoint: () => state.end || state.start,
  finishName: () => (state.end ? $("#endQ").value || "your finish" : $("#startQ").value || "your start"),
  profileFor: (mode) => MODES[mode].profile,
  directions,
  analyse,
  snapToPaths: (p, maxDist) => L.nearestPoint(state.vertexGrid, p, maxDist) || p,
  areaName: (p) => nearestArea(p),
  liveData: () => ({
    lightning: state.live.lightning,
    rain: state.live.rain,
    floodTexts: state.live.flood ? L.floodTexts(state.live.flood.item && state.live.flood.item.readings) : [],
  }),
  nearestStop(p, maxDist) {
    const q = state.stopGrid && L.nearestPoint(state.stopGrid, p, maxDist);
    return q ? { p: [q[0], q[1]], code: q[2], name: stopInfo(q[2]).name } : null;
  },
  pickOnMap(kind, cb) { setPick(kind); state.pickCb = cb; },
  incidents: () => state.incidents || [],
  onSessionChange(on) {
    state.incidents = [];
    if (on) loadIncidents().then((x) => { state.incidents = x; if (live.isActive() && x.length) live.evaluate(); });
  },
  // New hazards ahead go to the coach once each (only while riding and if the coach is connected).
  onNewHazards(fresh, status) { if (live && live.isActive()) coach.liveAlert(fresh, status); },
});
// The coach's live tools and notes go through the live session.
coachApi.liveStatus = () => live.status();
coachApi.liveReroute = (hazardId, strategy, note) => live.propose(hazardId, strategy, note);
coachApi.liveNote = (text) => live.note(text);

// Accounts: what syncs to Firestore is the coach (profile, plan, chat) and home.
const account = initAccount({
  emulators: !!CFG.FIREBASE_EMULATORS,
  telegramBot: CFG.TELEGRAM_BOT || "",
  escapeHtml,
  getData() {
    const c = coach.getState();
    return { profile: c.profile, plan: c.plan, home: state.home, chat: { messages: c.messages, view: c.view, session: c.session } };
  },
  applyData({ profile, plan, home, chat }) {
    applyingRemote = true;
    try {
      if (home && Array.isArray(home.p)) setHome(home.p, home.label);
      else setHome(null);
      coach.setState({ profile, plan, ...(chat || {}) });
    } finally {
      applyingRemote = false;
    }
  },
  clearData() {
    applyingRemote = true;
    try { setHome(null); coach.reset(); } finally { applyingRemote = false; }
  },
});
onUserDataChange = (kind) => account.changed(kind);
setInterval(() => {
  const card = $("#homeCard");
  if (!document.hidden && !card.hidden && !card.classList.contains("collapsed")) refreshLive();
}, 60 * 1000);
setInterval(() => loadWeather().catch(() => {}), 10 * 60 * 1000);
loadLive().catch(() => {});
setInterval(() => { if (!document.hidden) loadLive().catch(() => {}); }, 2 * 60 * 1000);
