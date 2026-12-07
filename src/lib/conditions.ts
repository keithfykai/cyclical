// Getting home (bus stops, arrivals, taxis), live rain and lightning, flood alerts and bail-out
// points. Ported from lib.js (lines 438-605).
import { haversine } from "./geo.ts";
import type { Coord, LngLat, Sample } from "./geo.ts";
import { nearestPoint } from "./network.ts";
import type { PointGrid } from "./network.ts";

// ---------- Getting home ----------

/** One stop in data/bus-stops.json: [lng, lat, name, road]. */
export type BusStopRow = readonly [number, number, string, string?];
/** data/bus-stops.json: {code: [lng, lat, name, road]}, as written by scripts/prepare_bus_stops.py. */
export type BusStops = Record<string, BusStopRow>;

export interface NearStop {
  code: string;
  p: LngLat;
  name: string;
  road: string;
  d: number;
}

/** Bus stops within maxDist metres of p, nearest first. */
export function nearestStops(stops: BusStops | null | undefined, p: Coord, maxDist = 500, limit = 2): NearStop[] {
  const out: NearStop[] = [];
  for (const [code, s] of Object.entries(stops || {})) {
    const d = haversine(p, [s[0], s[1]]);
    if (d <= maxDist) out.push({ code, p: [s[0], s[1]], name: s[2], road: s[3] || "", d });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, limit);
}

/** How full a bus is, from the arrival feed's load code. */
export const BUS_LOAD: Record<string, string> = { SEA: "Seats", SDA: "Standing", LSD: "Packed" };

/** One service in an arrivelah response. */
export interface BusArrival {
  duration_ms?: number;
  load?: string;
  feature?: string;
}
export interface BusService {
  no: string;
  next?: BusArrival | null;
  subsequent?: BusArrival | null;
}
export interface BusRow {
  no: string;
  mins: number[];
  load: string;
  accessible: boolean;
}

/**
 * Turn an arrival feed's services into rows sorted by the next arrival.
 * Each row: { no, mins: [next, following], load, accessible }. Minutes are rounded and never negative.
 * Services with no live next bus are left out.
 */
export function nextBuses(services: readonly BusService[] | null | undefined, limit = 8): BusRow[] {
  const mins = (a: BusArrival | null | undefined): number | null =>
    a && Number.isFinite(a.duration_ms) ? Math.max(0, Math.round((a.duration_ms as number) / 60000)) : null;
  return (services || [])
    .map((s): BusRow | null => {
      const first = mins(s.next);
      if (first === null) return null;
      const second = mins(s.subsequent);
      const next = s.next as BusArrival;
      return {
        no: s.no,
        mins: second === null ? [first] : [first, second],
        load: BUS_LOAD[next.load as string] || "",
        accessible: next.feature === "WAB",
      };
    })
    .filter((r): r is BusRow => Boolean(r))
    .sort((a, b) => a.mins[0] - b.mins[0] || String(a.no).localeCompare(String(b.no), "en", { numeric: true }))
    .slice(0, limit);
}

/** Count of taxis within radius metres of p, and the distance to the closest one ([lng, lat] coords). */
export function taxisNear(coords: readonly Coord[] | null | undefined, p: Coord, radius = 1000): { count: number; nearest: number | null } {
  let count = 0, nearest = Infinity;
  for (const c of coords || []) {
    const d = haversine(p, c);
    if (d <= radius) count++;
    if (d < nearest) nearest = d;
  }
  return { count, nearest: Number.isFinite(nearest) ? nearest : null };
}

export type TaxiLevel = "Plenty" | "Good" | "Few" | "None";
export function taxiLevel(count: number): TaxiLevel {
  return count >= 30 ? "Plenty" : count >= 10 ? "Good" : count >= 1 ? "Few" : "None";
}

/** Walking minutes for a distance, at an easy post-workout 80 m per minute. */
export function walkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 80));
}

// ---------- Live rain and lightning ----------

export type RainLevel = "Dry" | "Light" | "Moderate" | "Heavy";
/** Rain level from a station's 5-minute total in mm. */
export function rainLevel(mm: number | null | undefined): RainLevel {
  const v = mm as number;
  return !(v > 0) ? "Dry" : v < 0.5 ? "Light" : v < 2 ? "Moderate" : "Heavy";
}

/** Distance in metres from p to the closest of points. */
export function minDistTo(p: Coord, points: Iterable<Coord>): number {
  let best = Infinity;
  for (const q of points) best = Math.min(best, haversine(p, q));
  return best;
}

/** A data.gov.sg rainfall station. */
export interface RainStation {
  id: string;
  name: string;
  location: { latitude: number; longitude: number };
}
export interface RainValue {
  stationId: string;
  value: number | string;
}
export interface RainRow {
  name: string;
  p: LngLat;
  value: number;
}
export interface RainNearResult {
  nearest: (RainRow & { d: number }) | null;
  wettest: RainRow | null;
  stations: number;
  wet: number;
}

/**
 * Live rain near some points ([lng, lat], e.g. a start or samples along a route).
 * Returns the station nearest the first point and the wettest station within radius of any point.
 * With no points, `nearest` is null and `wettest` is island-wide.
 */
export function rainNear(
  stations: readonly RainStation[] | null | undefined,
  values: readonly RainValue[] | null | undefined,
  points: readonly Coord[] | null | undefined,
  radius = 3000,
): RainNearResult {
  const byId = new Map((values || []).map((v) => [v.stationId, +v.value || 0]));
  const rows: RainRow[] = (stations || [])
    .filter((s) => byId.has(s.id))
    .map((s) => ({ name: s.name, p: [s.location.longitude, s.location.latitude], value: byId.get(s.id) as number }));
  const pts = points || [];
  let nearest: (RainRow & { d: number }) | null = null;
  if (pts.length) {
    for (const r of rows) {
      const d = haversine(pts[0], r.p);
      if (!nearest || d < nearest.d) nearest = { ...r, d };
    }
  }
  const pool = pts.length ? rows.filter((r) => minDistTo(r.p, pts) <= radius) : rows;
  const wettest = pool.reduce<RainRow | null>((a, r) => (!a || r.value > a.value ? r : a), null);
  return { nearest, wettest, stations: pool.length, wet: pool.filter((r) => r.value > 0).length };
}

/** A lightning reading: coordinates may be numbers or decimal strings. */
export interface LightningReading {
  location?: { latitude?: number | string; longitude?: number | string } | null;
  type?: string;
  text?: string;
  datetime?: string;
}

/**
 * Lightning strikes within radius of any point. Readings carry location.latitude/longitude
 * (numbers or decimal strings) and type "G" (cloud-to-ground) or "C" (cloud-to-cloud).
 * With no points, every strike counts. `nearest` is metres to the closest strike, or null.
 */
export function strikesNear(
  readings: readonly LightningReading[] | null | undefined,
  points?: readonly Coord[] | null,
  radius = 10000,
): { total: number; ground: number; nearest: number | null } {
  let total = 0, ground = 0;
  let nearest: number | null = null;
  const pts = points || [];
  for (const r of readings || []) {
    const lat = parseFloat(String(r && r.location && r.location.latitude));
    const lng = parseFloat(String(r && r.location && r.location.longitude));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const d = pts.length ? minDistTo([lng, lat], pts) : 0;
    if (d > radius) continue;
    total++;
    const t = String(r.type || r.text || "");
    if (t === "G" || /ground/i.test(t)) ground++;
    if (pts.length && (nearest === null || d < nearest)) nearest = d;
  }
  return { total, ground, nearest };
}

/** Short text for each flood alert, from whichever descriptive field a reading carries. */
export function floodTexts(readings: readonly unknown[] | null | undefined): string[] {
  const pick = (r: unknown): string => {
    if (!r || typeof r !== "object") return "";
    const o = r as Record<string, unknown>;
    for (const k of ["headline", "description", "areaDesc", "text", "location", "name"]) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    const area = o.area as Record<string, unknown> | undefined;
    if (area && typeof area.areaDesc === "string") return area.areaDesc.trim();
    return "";
  };
  return (readings || []).map((r) => pick(r) || "Flood alert");
}

// ---------- Bail-out points ----------

/** A bus stop in a point grid: [lng, lat, code]. */
export type StopPoint = readonly [number, number, string];
export interface BailOut {
  code: string;
  p: LngLat;
  d: number;
  off: number;
}

/**
 * Bus stops spaced along a route, for cutting a session short.
 * samples: [{ p, d }] along the route; grid: buildPointGrid over [lng, lat, code] stop points.
 * Every `every` metres, picks the stop closest to the route within `window` of that distance
 * (preferring stops near the target distance), at most `maxOff` metres off the route.
 * Skips the last `skipEnd` metres, where the finish is close anyway, and never repeats a stop.
 * Returns [{ code, p, d, off }], d being the distance along the route in metres.
 */
export function bailOuts(
  samples: readonly Sample[] | null | undefined,
  grid: PointGrid<StopPoint> | null | undefined,
  { every = 3000, maxOff = 300, skipEnd = 1000 }: { every?: number; maxOff?: number; skipEnd?: number } = {},
): BailOut[] {
  if (!samples || samples.length < 2 || !grid) return [];
  const total = samples[samples.length - 1].d;
  const win = every * 0.4;
  const used = new Set<string>();
  const out: BailOut[] = [];
  for (let t = every; t < total - skipEnd; t += every) {
    let best: (BailOut & { score: number }) | null = null;
    for (const s of samples) {
      if (Math.abs(s.d - t) > win) continue;
      const q = nearestPoint(grid, s.p, maxOff);
      if (!q || used.has(q[2])) continue;
      const off = haversine(s.p, q);
      const score = off + Math.abs(s.d - t) * 0.1;
      if (!best || score < best.score) best = { code: q[2], p: [q[0], q[1]], d: s.d, off, score };
    }
    if (best) {
      used.add(best.code);
      out.push({ code: best.code, p: best.p, d: best.d, off: best.off });
    }
  }
  return out;
}
