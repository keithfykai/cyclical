// Elevation, scoring, forecast-area helpers, formatting and GPX export.
// Ported from lib.js (lines 281-436).
import { haversine, toRad } from "./geo.ts";
import type { Coord, LngLat, Sample } from "./geo.ts";

// ---------- Elevation ----------

export function decodeTerrainRGB(r: number, g: number, b: number): number {
  return -10000 + (r * 65536 + g * 256 + b) * 0.1;
}

/** Fractional Web Mercator tile coordinates for [lon, lat] at zoom z. */
export function lonLatToTile(lon: number, lat: number, z: number): LngLat {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const la = toRad(lat);
  const y = ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n;
  return [x, y];
}

/** Centred moving average. */
export function smooth(values: readonly number[], window = 5): number[] {
  const h = Math.floor(window / 2);
  return values.map((_, i) => {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(values.length - 1, i + h); j++) {
      if (Number.isFinite(values[j])) { s += values[j]; c++; }
    }
    return c ? s / c : values[i];
  });
}

/** Climb and descent with a hysteresis threshold so sensor-style noise is not counted. */
export function elevationGain(elev: readonly number[], threshold = 3): { gain: number; loss: number } {
  let gain = 0, loss = 0;
  let ref = elev.find(Number.isFinite);
  if (ref === undefined) return { gain: 0, loss: 0 };
  for (const v of elev) {
    if (!Number.isFinite(v)) continue;
    if (v - ref >= threshold) { gain += v - ref; ref = v; }
    else if (ref - v >= threshold) { loss += ref - v; ref = v; }
  }
  return { gain, loss };
}

// ---------- Scoring ----------

export interface ScoreInput {
  distance: number;
  gain: number;
  coverage: number;
  retrace?: number;
}
export interface ScoreTarget {
  distance: number;
  gain: number;
  pathWeight: number;
}

/**
 * Lower is better. Distance matters most, then climbing (when a target is set),
 * then time on official cycling paths, then out-and-back repeats.
 */
export function scoreRoute(r: ScoreInput, want: ScoreTarget): number {
  const distErr = Math.abs(r.distance - want.distance) / want.distance;
  const gainErr = want.gain > 0 ? Math.abs(r.gain - want.gain) / Math.max(want.gain, 40) : 0;
  const pathPenalty = (1 - r.coverage) * want.pathWeight;
  return distErr * 3 + gainErr * 1.2 + pathPenalty * 1.2 + (r.retrace || 0) * 1.0;
}

// ---------- Weather ----------

export type Region = "central" | "north" | "south" | "east" | "west";

const REGION_CENTRES: Record<Region, LngLat> = {
  central: [103.82, 1.35],
  north: [103.82, 1.43],
  south: [103.82, 1.28],
  east: [103.94, 1.35],
  west: [103.7, 1.35],
};

/** Which 24-hour forecast region (north/south/east/west/central) a point belongs to. */
export function regionFor(p: Coord): Region {
  let best: Region = "central", bd = Infinity;
  for (const [name, c] of Object.entries(REGION_CENTRES) as [Region, LngLat][]) {
    const d = haversine(p, c);
    if (d < bd) { bd = d; best = name; }
  }
  return best;
}

/** A 2-hour forecast area from data.gov.sg (area_metadata). */
export interface ForecastArea {
  name: string;
  label_location: { latitude: number; longitude: number };
}

/** Names of 2-hour forecast areas the route passes, in riding order. */
export function areasAlong(samples: readonly Sample[], areas: readonly ForecastArea[], every = 500): string[] {
  const out: string[] = [];
  let lastD = -Infinity;
  for (const s of samples) {
    if (s.d - lastD < every) continue;
    lastD = s.d;
    let best: string | null = null, bd = Infinity;
    for (const a of areas) {
      const d = haversine(s.p, [a.label_location.longitude, a.label_location.latitude]);
      if (d < bd) { bd = d; best = a.name; }
    }
    if (best && !out.includes(best)) out.push(best);
  }
  return out;
}

export function isWet(text: string | null | undefined): boolean {
  return /thunder|shower|rain|storm|drizzle/i.test(text || "");
}

/** Emoji for an NEA forecast description, e.g. "Partly Cloudy (Day)" or "Thundery Showers". */
export function weatherEmoji(text: string | null | undefined): string {
  const t = (text || "").toLowerCase();
  const night = /night/.test(t);
  if (!t) return "❔";
  if (/thunder|storm/.test(t)) return "⛈️";
  if (/heavy (rain|showers)/.test(t)) return "🌧️";
  if (/shower|light rain|drizzle|passing/.test(t)) return "🌦️";
  if (/rain/.test(t)) return "🌧️";
  if (/haz|mist|fog/.test(t)) return "🌫️";
  if (/wind/.test(t)) return "💨";
  if (/partly cloudy/.test(t)) return night ? "☁️" : "⛅";
  if (/cloudy|overcast/.test(t)) return "☁️";
  if (/fair|sunny|clear|warm/.test(t)) return night ? "🌙" : "☀️";
  return "🌤️";
}

// ---------- Formatting & export ----------

/** Parse a running pace like "5:30" (min:sec per km) or "5.5" into minutes per km. NaN if invalid. */
export function parsePace(text: unknown): number {
  const s = String(text || "").trim();
  const m = s.match(/^(\d{1,2}):([0-5]?\d)$/);
  const v = m ? +m[1] + +m[2] / 60 : /^\d+(\.\d+)?$/.test(s) ? +s : NaN;
  return v >= 2 && v <= 20 ? v : NaN;
}

/** Format minutes per km as "m:ss". */
export function formatPace(minPerKm: number): string {
  let m = Math.floor(minPerKm), s = Math.round((minPerKm - m) * 60);
  if (s === 60) { m++; s = 0; }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatDuration(hours: number): string {
  const m = Math.round(hours * 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}

const ESC: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" };
function esc(s: unknown): string {
  return String(s).replace(/[<>&"]/g, (c) => ESC[c]);
}

export function toGPX(name: string, samples: readonly Sample[], elev?: readonly number[] | null): string {
  const pts = samples
    .map((s, i) => {
      const e = elev && Number.isFinite(elev[i]) ? `<ele>${elev[i].toFixed(1)}</ele>` : "";
      return `<trkpt lat="${s.p[1].toFixed(6)}" lon="${s.p[0].toFixed(6)}">${e}</trkpt>`;
    })
    .join("\n      ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Cyclical" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
      ${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
