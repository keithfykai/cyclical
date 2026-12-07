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
import { analyse, directions, makeSeeds, pickTop, pool, preferPaths, preferRoads, preferShelter, runSeed } from "./routing.ts";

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

export function clampDistance(): void {
  const s = getAppState();
  const M = MODES[s.mode];
  if (M.floor === undefined) return; // swim: no distance
  const min = Math.max(M.floor, s.minDistanceKm || 0);
  if (!(s.target.distanceKm >= min)) updateSlice("target", { distanceKm: min });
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
  try {
    const start = startPlace.p;
    const seeds = makeSeeds(start, s.end ? s.end.p : null, want);
    let sent = 0;
    const maxReq = seeds.reduce((a, sd) => a + (sd.direct ? 1 : 3), 0);
    const tick = () => status(`Asking Mapbox for ${M.noun} routes… ${++sent} of up to ${maxReq}`);
    const raw = (await pool(seeds.map((sd) => () => runSeed(sd, start, want, tick)), 3))
      .filter((r): r is NonNullable<typeof r> => !!r);
    if (!raw.length) throw new Error(`Mapbox returned no ${M.noun} routes for these points.`);
    status("Checking elevation…");
    const analysed = await Promise.all(raw.map((r) => analyse(r)));
    analysed.forEach((r) => (r.score = L.scoreRoute(r, want)));
    analysed.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
    const picked = pickTop(analysed);
    // New routes should be visible even if the section was collapsed. Expanded before the routes
    // land so the elevation profile is first drawn into a visible canvas (the original expanded
    // the card before selectRoute drew it).
    expandSection("results");
    setAppState({ routes: picked, want, selected: 0 });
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
  showGyms() { setGymPanel(true); },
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
