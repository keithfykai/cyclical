/**
 * FIT parsing for Garmin's original activity files. Port of run_bro
 * src/services/garmin/garminFitParser.ts (unchanged logic). No network here, so it is
 * unit-testable; the download + parse entry point is garminFit.ts.
 *
 * Detailed run data (GPS route + 1 km splits) from Garmin's original
 * activity file.
 *
 * The activity search list only carries summaries, so for recent runs we
 * download the original upload (GET /download-service/files/activity/{id},
 * normally a ZIP holding one .fit) and derive splits/route from the FIT
 * record messages.
 *
 * Pure JS only so it runs under Hermes: fflate (unzip) + @garmin/fitsdk
 * (Garmin's official FIT decoder; Uint8Array/DataView based, no Buffer/fs).
 */

import { unzipSync } from 'fflate';
import { Decoder, Stream } from '@garmin/fitsdk';
import type { RoutePoint, Split } from './types.ts';

/** Upper bound for stored route points (keeps the IndexedDB record small). */
export const MAX_ROUTE_POINTS = 1500;
/** A trailing partial split shorter than this is dropped. */
const MIN_PARTIAL_SPLIT_M = 100;
/** Gaps longer than this (paused timer) don't weight the split's average HR. */
const MAX_HR_WEIGHT_SEC = 30;
const SEMICIRCLE_TO_DEG = 180 / 2 ** 31;

/** The subset of a decoded FIT record message we use (profile units). */
export interface FitRecord {
  timestamp?: Date | number;
  positionLat?: number;      // semicircles
  positionLong?: number;     // semicircles
  altitude?: number;         // m
  enhancedAltitude?: number; // m
  heartRate?: number;        // bpm
  cadence?: number;          // rpm (per leg for running)
  fractionalCadence?: number;
  power?: number;            // W
  distance?: number;         // m, cumulative
}

export interface FitActivityDetails {
  splits: Split[];
  routePoints: RoutePoint[];
  /** Fastest full 1 km split, sec/km. */
  bestPace?: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function timeMs(t: FitRecord['timestamp']): number | null {
  if (t instanceof Date) return t.getTime();
  return finite(t) ? t : null;
}

// ─── Container handling ─────────────────────────────────────────────────────

function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

function isFit(b: Uint8Array): boolean {
  // ".FIT" signature at bytes 8–11 of the file header.
  return b.length >= 12 && b[8] === 0x2e && b[9] === 0x46 && b[10] === 0x49 && b[11] === 0x54;
}

/** Return the FIT bytes from a Garmin download (ZIP with a .fit, or a bare .fit). */
export function extractFitBytes(bytes: Uint8Array): Uint8Array {
  if (isFit(bytes)) return bytes;
  if (!isZip(bytes)) throw new Error('Garmin activity file is neither a ZIP nor a FIT file');
  const files = unzipSync(bytes, { filter: (f) => /\.fit$/i.test(f.name) });
  const name = Object.keys(files).find((n) => isFit(files[n]));
  if (!name) throw new Error('No .fit file in the Garmin activity download');
  return files[name];
}

/** Decode a FIT file and return its record messages and sport. */
export function decodeFit(fitBytes: Uint8Array): { records: FitRecord[]; sport?: string } {
  const decoder = new Decoder(Stream.fromByteArray(fitBytes));
  if (!decoder.isFIT()) throw new Error('Not a FIT file');
  const { messages, errors } = decoder.read({ convertDateTimesToDates: true });
  const records = (messages.recordMesgs ?? []) as unknown as FitRecord[];
  if (!records.length) {
    throw new Error(errors.length ? `FIT decode failed: ${errors[0].message}` : 'FIT file has no records');
  }
  const sport = (messages.sessionMesgs?.[0] as { sport?: unknown } | undefined)?.sport ?? (messages.sportMesgs?.[0] as { sport?: unknown } | undefined)?.sport;
  return { records, sport: typeof sport === 'string' ? sport : undefined };
}

// ─── Records → splits / route ───────────────────────────────────────────────

interface Pt { t: number; d?: number; alt?: number; hr?: number }

function toPoints(records: FitRecord[]): Pt[] {
  const pts: Pt[] = [];
  for (const r of records) {
    const t = timeMs(r.timestamp);
    if (t == null) continue;
    const alt = finite(r.enhancedAltitude) ? r.enhancedAltitude : finite(r.altitude) ? r.altitude : undefined;
    pts.push({
      t: t / 1000,
      d: finite(r.distance) ? r.distance : undefined,
      alt,
      hr: finite(r.heartRate) && r.heartRate > 0 ? r.heartRate : undefined,
    });
  }
  return pts.sort((a, b) => a.t - b.t);
}

/**
 * 1 km splits from cumulative record distance, matching the old Strava
 * `splits_metric` mapping: elapsed time, time-weighted HR, and `elevation` as
 * the net altitude change over the split (what vo2Segments uses for grade).
 */
export function buildSplits(records: FitRecord[], splitMeters = 1000): Split[] {
  const pts = toPoints(records).filter((p) => p.d != null) as (Pt & { d: number })[];
  if (pts.length < 2) return [];

  const splits: Split[] = [];
  let startT = pts[0].t;
  let startD = pts[0].d;
  let startAlt = pts[0].alt;
  let lastAlt = pts[0].alt;
  let hrSum = 0;
  let hrSec = 0;
  let boundary = startD + splitMeters;

  const push = (endT: number, endD: number, endAlt: number | undefined) => {
    const distM = endD - startD;
    const duration = endT - startT;
    if (distM <= 0 || duration <= 0) return;
    const distKm = distM / 1000;
    splits.push({
      splitNumber: splits.length + 1,
      distance: Math.round(distKm * 100) / 100,
      duration: Math.round(duration),
      pace: Math.round(duration / distKm),
      ...(hrSec > 0 ? { avgHeartRate: Math.round(hrSum / hrSec) } : {}),
      ...(startAlt != null && endAlt != null ? { elevation: Math.round(endAlt - startAlt) } : {}),
    });
  };

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dt = b.t - a.t;
    const aAlt = a.alt ?? lastAlt;
    if (b.alt != null) lastAlt = b.alt;
    if (dt <= 0) continue;
    const hrWeight = Math.min(dt, MAX_HR_WEIGHT_SEC) / dt; // fraction of dt counted for HR
    let segT = a.t; // portion of [a,b] not yet attributed to a split
    const hr = b.hr ?? a.hr;

    // A single interval may cross several boundaries (e.g. a GPS jump).
    while (b.d >= boundary && b.d > a.d) {
      const f = (boundary - a.d) / (b.d - a.d);
      const crossT = a.t + f * dt;
      const crossAlt = aAlt != null && b.alt != null ? aAlt + f * (b.alt - aAlt) : b.alt ?? aAlt;
      if (hr != null) {
        hrSum += hr * (crossT - segT) * hrWeight;
        hrSec += (crossT - segT) * hrWeight;
      }
      push(crossT, boundary, crossAlt);
      startT = crossT;
      startD = boundary;
      startAlt = crossAlt;
      hrSum = 0;
      hrSec = 0;
      segT = crossT;
      boundary += splitMeters;
    }
    if (hr != null) {
      hrSum += hr * (b.t - segT) * hrWeight;
      hrSec += (b.t - segT) * hrWeight;
    }
  }

  const last = pts[pts.length - 1];
  if (last.d - startD >= MIN_PARTIAL_SPLIT_M) push(last.t, last.d, last.alt ?? lastAlt);
  return splits;
}

/** Evenly spaced indices (always keeping first and last) so the result has ≤ max points. */
function downsample<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(items[Math.round((i * (items.length - 1)) / (max - 1))]);
  return out;
}

/**
 * GPS route from FIT records. Records without a position (indoor runs, GPS
 * dropouts) are skipped. Running cadence in FIT is per leg, so it is doubled
 * to steps/min to match Activity.avgCadence.
 */
export function buildRoutePoints(
  records: FitRecord[],
  options: { maxPoints?: number; cadenceMultiplier?: number } = {},
): RoutePoint[] {
  const mult = options.cadenceMultiplier ?? 2;
  const pts: RoutePoint[] = [];
  for (const r of records) {
    const t = timeMs(r.timestamp);
    if (t == null || !finite(r.positionLat) || !finite(r.positionLong)) continue;
    const latitude = r.positionLat * SEMICIRCLE_TO_DEG;
    const longitude = r.positionLong * SEMICIRCLE_TO_DEG;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) continue;
    const alt = finite(r.enhancedAltitude) ? r.enhancedAltitude : finite(r.altitude) ? r.altitude : undefined;
    const p: RoutePoint = {
      latitude: Math.round(latitude * 1e6) / 1e6,
      longitude: Math.round(longitude * 1e6) / 1e6,
      timestamp: t,
    };
    if (alt != null) p.altitude = Math.round(alt * 10) / 10;
    if (finite(r.heartRate) && r.heartRate > 0) p.heartRate = r.heartRate;
    if (finite(r.cadence) && r.cadence > 0) {
      p.cadence = Math.round((r.cadence + (finite(r.fractionalCadence) ? r.fractionalCadence : 0)) * mult);
    }
    if (finite(r.power) && r.power > 0) p.power = r.power;
    pts.push(p);
  }
  pts.sort((a, b) => a.timestamp - b.timestamp);
  return downsample(pts, options.maxPoints ?? MAX_ROUTE_POINTS);
}

export function detailsFromRecords(records: FitRecord[], sport?: string): FitActivityDetails {
  const splits = buildSplits(records);
  const cadenceMultiplier = sport && /cycl|bik/i.test(sport) ? 1 : 2;
  const routePoints = buildRoutePoints(records, { cadenceMultiplier });
  const full = splits.filter((s) => s.distance >= 0.99 && s.pace > 0);
  const bestPace = full.length ? Math.min(...full.map((s) => s.pace)) : undefined;
  return { splits, routePoints, ...(bestPace ? { bestPace } : {}) };
}

/** Parse a Garmin original-file download (ZIP or bare FIT) into splits + route. */
export function parseActivityFile(bytes: Uint8Array): FitActivityDetails {
  const { records, sport } = decodeFit(extractFitBytes(bytes));
  return detailsFromRecords(records, sport);
}
