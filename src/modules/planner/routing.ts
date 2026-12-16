// Elevation from Mapbox terrain tiles and routing (app.js 1179-1352): Mapbox Directions with spur
// trimming, shaping waypoints snapped to the preferred network, resize-and-retry, and analyse().
import * as L from "../../lib/index.ts";
import type { Coord, LngLat, Sample } from "../../lib/index.ts";
import type { DirectionsProfile, RawRoute, Route, RouteMode, Want } from "../../app/types.ts";
import { CFG } from "../../config.ts";
import { CLIMBS, MODES } from "../../app/constants.ts";
import { appRefs, getAppState } from "../../app/store.ts";
import { pullInside, routeOffLimits } from "../../lib/border.ts";

// ---------- Elevation from Mapbox terrain tiles ----------
interface TerrainTile { size: number; data: Uint8ClampedArray }
const tileCache = new Map<string, Promise<TerrainTile | null>>();
const TERRAIN_Z = 14;

function terrainTile(x: number, y: number): Promise<TerrainTile | null> {
  const key = `${x}/${y}`;
  let t = tileCache.get(key);
  if (!t) {
    t = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) { resolve(null); return; }
        g.drawImage(img, 0, 0);
        resolve({ size: img.width, data: g.getImageData(0, 0, img.width, img.height).data });
      };
      img.onerror = () => resolve(null);
      img.src = `https://api.mapbox.com/v4/mapbox.terrain-rgb/${TERRAIN_Z}/${x}/${y}.pngraw?access_token=${CFG.MAPBOX_TOKEN}`;
    });
    tileCache.set(key, t);
  }
  return t;
}

export async function elevations(samples: readonly Sample[]): Promise<number[]> {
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

// ---------- Preferences (app.js preferShelter / preferPaths / preferRoads) ----------
export const preferShelter = (): boolean => { const s = getAppState(); return s.mode === "run" && s.prefs.preferShelter; };
export const preferPaths = (): boolean => { const s = getAppState(); return s.mode === "ride" && s.prefs.preferPaths; };
export const preferRoads = (): boolean => { const s = getAppState(); return s.mode === "ride" && s.prefs.preferRoads; };

// ---------- Routing ----------
interface DirectionsResponse {
  code?: string;
  message?: string;
  routes?: { geometry: { coordinates: LngLat[] } }[];
}

/** Mapbox Directions with spur trimming. Throws on errors. */
export async function directions(coords: readonly Coord[], profile?: DirectionsProfile): Promise<RawRoute> {
  const prof = profile ?? MODES[getAppState().mode].profile;
  if (!prof) throw new Error("No route profile for this activity");
  const path = coords.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(";");
  const url = `https://api.mapbox.com/directions/v5/mapbox/${prof}/${path}?geometries=geojson&overview=full&continue_straight=true&access_token=${CFG.MAPBOX_TOKEN}`;
  const r = await fetch(url);
  const j = (await r.json()) as DirectionsResponse;
  if (j.code !== "Ok" || !j.routes || !j.routes.length) throw new Error(j.message || j.code || `HTTP ${r.status}`);
  // Shaping waypoints often cause ride-there-and-turn-back spurs; cut them out.
  const trimmed = L.trimSpurs(j.routes[0].geometry.coordinates);
  return { coords: trimmed, distance: L.lineLength(trimmed) };
}

/**
 * Move a shaping point onto the cycling network. A point with no path nearby is usually
 * in the sea or on an island with no bike access, so search wider before giving up.
 */
export function snap(p: LngLat, maxDist: number): LngLat {
  const g = appRefs.vertexGrid;
  if (!g) return p;
  const q = L.nearestPoint(g, p, maxDist) || L.nearestPoint(g, p, 5000);
  return q ? [q[0], q[1]] : p;
}

export interface Seed {
  label: "Loop" | "Direct" | "Detour";
  shape: (scale: number) => LngLat[];
  end: LngLat;
  hill?: boolean;
  direct?: boolean;
}

/** Candidate shapes. Each has a waypoint generator taking a scale in metres. */
export function makeSeeds(start: LngLat, end: LngLat | null, want: Want, random: () => number = Math.random): Seed[] {
  const seeds: Seed[] = [];
  const isLoop = !end || L.haversine(start, end) < 250;
  const offset = random() * 60;
  if (isLoop || !end) {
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

export function addClimb(wps: LngLat[], want: Want): { wps: LngLat[]; climb: string | null } {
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

const asLngLat = (q: { readonly 0: number; readonly 1: number } | null | undefined): LngLat | null => (q ? [q[0], q[1]] : null);

/** onLeave is called for each Mapbox route thrown away for leaving Singapore (or entering Jurong Island). */
export async function runSeed(seed: Seed, start: LngLat, want: Want, onRequest: () => void, onLeave: () => void = () => {}): Promise<RawRoute | null> {
  if (seed.direct) {
    onRequest();
    const r = await directions([start, seed.end]);
    if (routeOffLimits(r.coords)) { onLeave(); return null; }
    return { ...r, label: "Direct", climb: null };
  }
  const lengthAt = (s: number) => L.polyLength(start, seed.shape(s), seed.end);
  let scale = L.solveScale(lengthAt, want.distance, 1.3);
  let best: RawRoute | null = null;
  for (let attempt = 0; attempt < seedAttempts(want); attempt++) {
    const reach = Math.max(300, scale * 0.15);
    // Rides: snap each shaping point to the nearest preferred network (cycling paths, main roads, or both).
    const rideSnap = (p: LngLat): LngLat | null => {
      const r = Math.max(400, scale * 0.2);
      const cands: (LngLat | null)[] = [];
      if (want.paths && appRefs.vertexGrid) cands.push(asLngLat(L.nearestPoint(appRefs.vertexGrid, p, r)));
      if (want.roads && appRefs.roads) cands.push(asLngLat(L.nearestPoint(appRefs.roads.vertexGrid, p, r)));
      return cands.filter((c): c is LngLat => !!c).sort((a, b) => L.haversine(p, a) - L.haversine(p, b))[0] || null;
    };
    const shelterSnap = (p: LngLat): LngLat | null =>
      want.shelter && appRefs.shelter ? asLngLat(L.nearestPoint(appRefs.shelter.vertexGrid, p, Math.max(400, scale * 0.25))) : null;
    // Shaping points over the Johor Strait (or on Jurong Island) are pulled back towards the start.
    let wps = seed.shape(scale).map((p) => pullInside(p, start)).map((p) => shelterSnap(p) || rideSnap(p) || snap(p, reach));
    let climb: string | null = null;
    if (seed.hill) ({ wps, climb } = addClimb(wps, want));
    onRequest();
    let r: RawRoute;
    try { r = await directions([start, ...wps, seed.end]); } catch {
      scale *= 0.75; // usually a waypoint Mapbox cannot reach: try a tighter shape
      continue;
    }
    if (routeOffLimits(r.coords)) {
      onLeave();
      scale *= 0.8; // crossed into Malaysia or Jurong Island: never offer it, try a tighter shape
      continue;
    }
    const err = Math.abs(r.distance - want.distance) / want.distance;
    if (!best || err < (best.err ?? Infinity)) best = { ...r, err, label: seed.label, climb };
    if (err < 0.04) break;
    scale = L.rescale(scale, want.distance, r.distance);
  }
  return best;
}

/** Routing attempts per seed: long rides get one more, as they rarely land on target first time. */
export const seedAttempts = (want: Pick<Want, "distance">): number => (want.distance > 60000 ? 4 : 3);

/** Run async tasks with at most `size` in flight; failures become null. */
export async function pool<T>(tasks: (() => Promise<T>)[], size: number): Promise<(T | null)[]> {
  const results: (T | null)[] = new Array(tasks.length);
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

export async function analyse(r: RawRoute, mode: RouteMode = getAppState().mode as RouteMode): Promise<Route> {
  const samples = L.resample(r.coords, 25);
  // For sheltered runs, "coverage" is the share under cover; otherwise the share on cycling paths.
  const sheltered = preferShelter() && !!appRefs.shelter;
  let cov: { fraction: number; flags: boolean[] };
  let pathCov: number | null = null, roadCov: number | null = null;
  if (sheltered && appRefs.shelter) cov = L.coverage(appRefs.shelter.segIndex, samples, 12);
  else {
    // Rides: coverage on cycling paths, and on main roads when that's preferred. "coverage" (used
    // for ranking and colour) is the share on whichever networks the rider prefers.
    const paths = appRefs.segIndex ? L.coverage(appRefs.segIndex, samples, 15) : { fraction: 0, flags: samples.map(() => false) };
    const roads = preferRoads() && appRefs.roads ? L.coverage(appRefs.roads.segIndex, samples, 15) : null;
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
    gain, loss, retrace: L.retraceFraction(samples), distance: samples[samples.length - 1].d,
  };
}

/** Keep the best three, skipping near-duplicates (within 150 m and 2 points of coverage). */
export function pickTop(sorted: readonly Route[]): Route[] {
  const picked: Route[] = [];
  for (const r of sorted) {
    const dup = picked.some((p) => Math.abs(p.distance - r.distance) < 150 && Math.abs(p.coverage - r.coverage) < 0.02);
    if (!dup) picked.push(r);
    if (picked.length === 3) break;
  }
  return picked;
}
