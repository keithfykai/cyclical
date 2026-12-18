// The planner's imperative actions, read from and written to the store synchronously (so the coach's
// buildRoute can set the mode and target and build in the same tick). Ports app.js setPlace,
// setPick, clampDistance, updateMinDistance, status, the form submit, selectRoute, setMode,
// setGymPanel and the coachApi facilities/buildRoute/showPools/showGyms.
import { openView } from "../../app/views.ts";
import mapboxgl from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import type {
  FacilitiesResult, FacilityKind, Mode, PickKind, PlannerService, Route, RouteMode, Want,
} from "../../app/types.ts";
import { MODES } from "../../app/constants.ts";
import { appRefs, getAppState, getService, setAppState, updateSlice } from "../../app/store.ts";
import { expandSection } from "../../shared/Card.tsx";
import { isPhone } from "../../shared/html.ts";
import { coordLabel, reverseGeocode } from "../../shared/places.ts";
import { errorMessage, loadRoads, loadShelter } from "./data.ts";
import { setLocal } from "./plannerStore.ts";
import { analyse, directions, makeSeeds, pickTop, pool, preferPaths, preferRoads, preferShelter, runSeed, seedAttempts } from "./routing.ts";
import { climbNote, lapCount, lapLabel, repeatLaps } from "./longRide.ts";

// ---------- Status line ----------
export function status(text: string, error = false): void {
  setAppState({ status: { text, error } });
}

// ---------- Places ----------
export function setPlace(kind: "start" | "end", p: LngLat | null, label?: string): void {
  if (!p) {
    setAppState({ [kind]: null });
    void updateMinDistance();
    return;
  }
  setAppState({ [kind]: { p, label: label || coordLabel(p) } });
  if (!label) {
    reverseGeocode(p).then((name) => {
      const cur = getAppState()[kind];
      if (name && cur && cur.p === p) setAppState({ [kind]: { p, label: name } });
    });
  }
  void updateMinDistance();
}

/** What the next map click sets. cb is called with the point for "obstacle" (the live session). */
export function setPick(kind: PickKind | null, cb?: (p: LngLat) => void): void {
  setAppState({ pick: kind });
  if (cb) appRefs.pickCb = cb;
  const map = appRefs.map;
  if (map) map.getCanvas().style.cursor = kind ? "crosshair" : "";
}

/** A map click outside the parking and alternative-route layers (app.js 169-182). */
export function onMapClick(p: LngLat): void {
  const s = getAppState();
  if (s.pick === "obstacle") {
    const cb = appRefs.pickCb;
    appRefs.pickCb = null;
    setPick(null);
    if (cb) cb(p);
    return;
  }
  if (s.pick === "home") {
    // New: lets another module ask for home on the map; conditions owns home.
    setPick(null);
    getService("conditions")?.setHome(p);
    return;
  }
  // Start and finish are picked only while the Routes section is open, so a click on the map
  // while browsing activities doesn't quietly set a route start.
  if (s.view !== "routes") return;
  if (s.pick === "end") { setPlace("end", p); setPick(null); }
  else if (s.pick === "start" || !s.start) { setPlace("start", p); setPick(null); }
}

export function locate(): void {
  if (!navigator.geolocation) return status("Your browser cannot share its location.", true);
  status("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const p: LngLat = [pos.coords.longitude, pos.coords.latitude];
      setPlace("start", p);
      appRefs.map?.flyTo({ center: p, zoom: 14 });
      status("");
    },
    (err) => status(`Could not get your location: ${err.message}`, true),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

// ---------- Minimum distance for point-to-point routes ----------
// With a finish set, the target can't be shorter than the shortest route between the two.
let minToken = 0;
/** The longest target the builder takes, in km (the distance box's max). */
export const MAX_TARGET_KM = 200;

export function clampDistance(): void {
  const s = getAppState();
  const M = MODES[s.mode];
  if (M.floor === undefined) return; // swim: no distance
  const min = Math.max(M.floor, s.minDistanceKm || 0);
  const max = Math.max(MAX_TARGET_KM, min);
  if (!(s.target.distanceKm >= min)) updateSlice("target", { distanceKm: min });
  else if (s.target.distanceKm > max) updateSlice("target", { distanceKm: max });
}

export async function updateMinDistance(): Promise<void> {
  const token = ++minToken;
  const s0 = getAppState();
  const M = MODES[s0.mode];
  if (s0.mode === "swim") { setLocal({ distNote: null }); return; }
  const start = s0.start, end = s0.end;
  if (!start || !end) {
    setAppState({ minDistanceKm: null });
    setLocal({ distNote: null });
    return;
  }
  setLocal({ distNote: `Working out the shortest ${M.noun} route between your start and finish…` });
  let km: number, how: string;
  try {
    km = (await directions([start.p, end.p])).distance / 1000;
    how = `the shortest ${M.noun} route between your start and finish`;
  } catch {
    km = L.haversine(start.p, end.p) / 1000;
    how = `the straight-line distance between your start and finish (no ${M.noun} route was found)`;
  }
  if (token !== minToken) return; // the points or activity changed while we were waiting
  const min = Math.max(M.floor ?? 0, Math.ceil(km));
  setAppState((s) => ({
    minDistanceKm: min,
    target: s.target.sliderMaxKm < min ? { ...s.target, sliderMaxKm: Math.ceil(min / 10) * 10 } : s.target,
  }));
  clampDistance();
  setLocal({ distNote: `Minimum ${min} km: ${how}. Set more to add a detour.` });
}

// ---------- Results ----------
export function selectRoute(i: number, fit = false): void {
  setAppState({ selected: i });
  const s = getAppState();
  const r = s.routes[i];
  getService("live")?.routeChanged();
  const map = appRefs.map;
  if (fit && r && map) {
    const b = new mapboxgl.LngLatBounds();
    s.routes.forEach((x) => x.coords.forEach((c) => b.extend(c)));
    map.fitBounds(b, { padding: isPhone() ? 30 : 60, duration: 800 });
  }
}

export function replaceRoute(next: Route): void {
  const s = getAppState();
  if (!s.routes[s.selected]) return;
  const routes = s.routes.slice();
  routes[s.selected] = next;
  setAppState({ routes });
  selectRoute(s.selected);
}

// ---------- Build routes (the form submit) ----------
const distanceOff = (r: Route, want: Want): number => Math.abs(r.distance - want.distance) / want.distance;

export async function buildRoutes(): Promise<void> {
  if (!getAppState().start) return status("Set a start point first: search for a place or click the map.", true);
  clampDistance();
  const s = getAppState();
  const startPlace = s.start;
  if (!startPlace) return;
  if (!appRefs.segIndex) return status("Still loading the cycling path network. Try again in a moment.", true);
  if (s.mode === "swim") return;
  const mode: RouteMode = s.mode;
  const M = MODES[mode];
  if (mode === "run" && Number.isNaN(L.parsePace(s.prefs.paceText))) {
    return status("Enter your pace as minutes and seconds per km, for example 5:30.", true);
  }
  const floor = M.floor ?? 0;
  const want: Want = {
    distance: Math.max(floor, s.target.distanceKm || (M.def ?? 0)) * 1000,
    gain: Math.max(0, s.target.gainM || 0),
    pathWeight: M.pathWeight ?? 0, // preference for the rider's chosen networks when ranking (rides only)
  };
  if (mode === "ride") {
    want.paths = preferPaths();
    want.roads = preferRoads();
    if (want.roads) {
      status("Loading main roads…");
      try { await loadRoads(); } catch (err) { return status(`Could not load main roads: ${errorMessage(err)}`, true); }
    }
    if (!want.paths && !want.roads) want.pathWeight = 0; // no preference: rank on distance and climb only
  }
  if (preferShelter()) {
    // Runs that prefer shelter rank by the share under cover instead.
    status("Loading sheltered walkways…");
    try { await loadShelter(); } catch (err) { return status(`Could not load sheltered walkways: ${errorMessage(err)}`, true); }
    want.shelter = true;
    want.pathWeight = 0.9;
  }
  setAppState({ building: true });
  setLocal({ resultNote: null });
  try {
    const start = startPlace.p;
    const seeds = makeSeeds(start, s.end ? s.end.p : null, want);
    // Long loop rides also get a lap option: a shorter loop ridden 2 or 3 times fits inside
    // Singapore far more easily than one big loop.
    const isLoop = seeds.every((sd) => sd.label === "Loop");
    const laps = mode === "ride" && isLoop ? lapCount(want.distance) : 0;
    const lapWant: Want = { ...want, distance: want.distance / Math.max(1, laps), gain: want.gain / Math.max(1, laps) };
    const lapSeeds = laps ? makeSeeds(start, null, lapWant).filter((_, k) => k === 0 || k === 2 || k === 3) : [];
    let sent = 0, left = 0;
    const maxReq = seeds.reduce((a, sd) => a + (sd.direct ? 1 : seedAttempts(want)), 0) + lapSeeds.length * seedAttempts(lapWant);
    const tick = () => status(`Asking Mapbox for ${M.noun} routes… ${++sent} of up to ${maxReq}`);
    const onLeave = () => { left++; };
    const results = await pool([
      ...seeds.map((sd) => () => runSeed(sd, start, want, tick, onLeave)),
      ...lapSeeds.map((sd) => () => runSeed(sd, start, lapWant, tick, onLeave)),
    ], 3);
    const found = <T,>(xs: (T | null)[]) => xs.filter((r): r is T => !!r);
    const raw = found(results.slice(0, seeds.length));
    const lapRaw = found(results.slice(seeds.length));
    if (!raw.length && !lapRaw.length) {
      throw new Error(left
        ? `every ${M.noun} route Mapbox found left Singapore or went onto Jurong Island. Try a shorter distance, or ride laps of a shorter loop.`
        : `Mapbox returned no ${M.noun} routes for these points.`);
    }
    status("Checking elevation…");
    const analysed = await Promise.all(raw.map((r) => analyse(r)));
    analysed.forEach((r) => (r.score = L.scoreRoute(r, want)));
    analysed.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
    const picked = pickTop(analysed);
    let lapRoute: Route | null = null;
    if (lapRaw.length) {
      const lapsAnalysed = await Promise.all(lapRaw.map((r) => analyse(r)));
      lapsAnalysed.forEach((r) => (r.score = L.scoreRoute(r, lapWant)));
      lapsAnalysed.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
      lapRoute = repeatLaps(lapsAnalysed[0], laps);
      lapRoute.score = L.scoreRoute(lapRoute, want);
    }
    // The lap option goes first when it lands clearly nearer the target, otherwise last.
    const lapFirst = !!lapRoute && (!picked.length || distanceOff(lapRoute, want) < distanceOff(picked[0], want) - 0.05);
    if (lapRoute) { if (lapFirst) picked.unshift(lapRoute); else picked.push(lapRoute); }
    // New routes should be visible even if the section was collapsed. Expanded before the routes
    // land so the elevation profile is first drawn into a visible canvas (the original expanded
    // the card before selectRoute drew it).
    expandSection("results");
    setAppState({ routes: picked, want, selected: 0 });
    const b = picked[0];
    const off = distanceOff(b, want);
    const singles = picked.length - (lapRoute ? 1 : 0);
    const notes = [off > 0.1
      ? `Closest match is ${(b.distance / 1000).toFixed(1)} km. The roads and paths here made ${(want.distance / 1000).toFixed(0)} km hard to hit exactly.`
      : singles && !lapFirst
        ? `Found ${singles} route${singles > 1 ? "s" : ""}. Best match first.`
        : ""];
    if (lapRoute) {
      notes.push(!singles
        ? `No single loop that long stays inside Singapore, so here it is as ${lapLabel(lapRoute)}.`
        : lapFirst
          ? `Best match: ${lapLabel(lapRoute)}. One loop that long doesn't fit well inside Singapore.`
          : `The last option rides ${lapLabel(lapRoute)}, which keeps a long ride inside Singapore.`);
    }
    if (left && singles) notes.push("Routes that crossed into Malaysia or onto Jurong Island were left out.");
    const top = picked.reduce((a, r) => (r.gain > a.gain ? r : a), picked[0]);
    const climbing = climbNote(want.gain, top.gain, start, top.climb);
    if (climbing) setLocal({ resultNote: climbing });
    else if (want.gain > 0 && top.gain < want.gain * 0.7) {
      notes.push(`The most climbing found is ${Math.round(top.gain)} m. Singapore's climbs are short, so try a longer distance or a start nearer the south-west ridge (Kent Ridge, Mount Faber).`);
    }
    status(notes.filter(Boolean).join(" "));
    selectRoute(0, true);
  } catch (err) {
    status(`Could not build a route: ${errorMessage(err)}`, true);
  } finally {
    setAppState({ building: false });
  }
}

// ---------- Ride / Run / Swim switch ----------
export function setMode(mode: Mode): void {
  const s = getAppState();
  if (mode === s.mode) return;
  const M = MODES[mode];
  const swim = mode === "swim";
  setAppState({ mode });
  if (mode === "run" && s.prefs.preferShelter) {
    updateSlice("layers", { shelter: true });
    // app.js syncShelterLayer(): (re)load, also retrying after an earlier failure.
    loadShelter().catch((err) => status(`Could not load sheltered walkways: ${errorMessage(err)}`, true));
  }
  // Swim mode is a pool finder: no finish, targets or route building.
  if (swim && s.end) setPlace("end", null);
  if (swim) setPick(null);
  // Distance range and default for this activity.
  if (!swim) updateSlice("target", { distanceKm: M.def as number, sliderMaxKm: M.rangeMax as number });
  // Layers follow the activity; the toggles stay available.
  updateSlice("layers", { parking: mode === "ride", pools: swim });
  // Routes from the other activity no longer apply.
  setAppState({ routes: [], selected: 0 });
  status("");
  void updateMinDistance();
}

// ---------- Gyms ----------
export function setGymPanel(open: boolean): void {
  setAppState({ gymPanelOpen: open });
  if (open) updateSlice("layers", { gyms: true });
}

// ---------- The service other modules use ----------
function facilities(kind: FacilityKind, limit: number): FacilitiesResult {
  const s = getAppState();
  const geo = s.facilities[kind];
  if (!geo) return { error: `The ${kind} list hasn't loaded.` };
  const from = s.start ? s.start.p : s.home ? s.home.p : null;
  const rows = geo.features.map((f) => ({ f, d: from ? L.haversine(from, f.geometry.coordinates) : null }));
  if (from) rows.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
  const list = rows.slice(0, limit).map(({ f, d }) => ({
    name: f.properties.name, address: f.properties.address, km: d === null ? null : +(d / 1000).toFixed(1),
  }));
  return {
    sorted_from: s.start ? "start" : s.home ? "home" : "not sorted: no start or home set",
    ...(kind === "gym" ? { gyms: list } : { pools: list }),
  };
}

/** After the cards re-render (expanded or shown), run a DOM step such as focus or scroll. */
const afterRender = (fn: () => void) => { window.setTimeout(fn, 50); };

function buildRoute(mode: RouteMode, km: number, gain: number): void {
  openView("routes");
  setMode(mode);
  setAppState((s) => ({ target: { ...s.target, sliderMaxKm: Math.max(s.target.sliderMaxKm, km), distanceKm: km, gainM: gain } }));
  clampDistance();
  expandSection("h-where");
  expandSection("targetCard");
  document.querySelector(".panel")?.scrollTo({ top: 0, behavior: "smooth" });
  if (!getAppState().start) {
    status(`Coach set up a ${km} km ${MODES[mode].noun} route. Set a start point, then press Build routes.`);
    afterRender(() => document.getElementById("startQ")?.focus());
    return;
  }
  void buildRoutes();
}

export const plannerService: PlannerService = {
  setMode,
  buildRoute,
  showPools() {
    openView("routes");
    setMode("swim");
    expandSection("poolsCard");
    afterRender(() => document.getElementById("poolsCard")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  },
  showGyms() { openView("routes"); setGymPanel(true); },
  facilities,
  directions,
  analyse,
  selectRoute,
  replaceRoute,
  snapToPaths(p, maxDist) {
    const q = appRefs.vertexGrid && L.nearestPoint(appRefs.vertexGrid, p, maxDist);
    return q ? [q[0], q[1]] : p;
  },
  setPick,
  setStatus: status,
  profileFor: (mode) => MODES[mode].profile as "cycling" | "walking",
};
