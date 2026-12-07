// Live session: progress, hazards ahead, detours. Ported from lib.js (lines 607-802).
import { bearing, haversine, offsetPoint } from "./geo.ts";
import type { Coord, LngLat, Sample } from "./geo.ts";
import { strikesNear } from "./conditions.ts";
import type { LightningReading, RainStation, RainValue } from "./conditions.ts";

export interface Progress {
  idx: number;
  d: number;
  off: number;
  onRoute: boolean;
}

/**
 * Where a rider is along a route. Searches forward from the last matched sample (with a little
 * slack backwards), so a loop or a retraced stretch never makes progress jump. A fix more than
 * `maxOff` metres from the route is off-route: progress stays where it was.
 * samples: [{ p, d }]; pos: [lng, lat]. Returns { idx, d, off, onRoute }.
 */
export function trackProgress(
  samples: readonly Sample[] | null | undefined,
  pos: Coord | null | undefined,
  lastIdx = 0,
  { ahead = 1500, back = 100, maxOff = 60 }: { ahead?: number; back?: number; maxOff?: number } = {},
): Progress {
  if (!samples || !samples.length || !pos) return { idx: 0, d: 0, off: Infinity, onRoute: false };
  const i0 = Math.min(Math.max(0, lastIdx | 0), samples.length - 1);
  const d0 = samples[i0].d;
  let best: { idx: number; off: number } | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.d < d0 - back) continue;
    if (s.d > d0 + ahead) break;
    const off = haversine(pos, s.p);
    if (!best || off < best.off) best = { idx: i, off };
  }
  if (!best || best.off > maxOff) return { idx: i0, d: d0, off: best ? best.off : Infinity, onRoute: false };
  const idx = Math.max(i0, best.idx); // never go backwards
  return { idx, d: samples[idx].d, off: best.off, onRoute: true };
}

/** The samples from `fromIdx` up to `lookahead` metres further along. */
export function samplesAhead(samples: readonly Sample[] | null | undefined, fromIdx: number, lookahead: number): Sample[] {
  const out: Sample[] = [];
  if (!samples || !samples.length) return out;
  const i0 = Math.min(Math.max(0, fromIdx | 0), samples.length - 1);
  const limit = samples[i0].d + lookahead;
  for (let i = i0; i < samples.length && samples[i].d <= limit; i++) out.push(samples[i]);
  return out;
}

/** The sample in `list` closest to p, with its distance: { s, off }, or null. */
function closestSample(list: readonly Sample[], p: Coord): { s: Sample; off: number } | null {
  let best: { s: Sample; off: number } | null = null;
  for (const s of list) {
    const off = haversine(p, s.p);
    if (!best || off < best.off) best = { s, off };
  }
  return best;
}

export const HAZARD_RULES = {
  lightningRadius: 10000, // NEA's 10 km rule: no detour gets out of it, so the answer is to stop
  heavyRainMm: 2,         // a gauge's 5-minute total at or above this is heavy rain
  rainRadius: 2000,       // a heavy gauge this close to the route ahead counts
  obstacleRadius: 60,     // a reported obstacle or LTA incident this close to the route ahead blocks it
};
export type HazardRules = typeof HAZARD_RULES;

export type HazardKind = "lightning" | "obstacle" | "incident" | "rain" | "flood";
export type HazardSeverity = "stop" | "avoid" | "caution";
export interface Hazard {
  id: string;
  kind: HazardKind;
  severity: HazardSeverity;
  aheadM: number | null;
  p: LngLat | null;
  label: string;
}
/** A rider-reported obstacle or an LTA incident: anything with an id, a point and a label. */
export interface PointHazard {
  id: string | number;
  p: LngLat;
  label?: string;
  [extra: string]: unknown;
}
export interface HazardsAheadInput {
  samples?: readonly Sample[] | null;
  fromIdx?: number;
  pos?: Coord | null;
  lookahead?: number;
  lightning?: readonly LightningReading[] | null;
  rain?: { stations?: readonly RainStation[] | null; values?: readonly RainValue[] | null } | null;
  obstacles?: readonly PointHazard[] | null;
  incidents?: readonly PointHazard[] | null;
  floods?: readonly string[] | null;
  areaNames?: readonly (string | null | undefined)[] | null;
}

/**
 * Hazards on the route ahead of the rider, most urgent first.
 * - Lightning within 10 km of the rider or the route ahead: severity "stop" (shelter, never a detour).
 * - Reported obstacles and LTA incidents on the route ahead: severity "avoid" (a detour can help).
 * - Heavy rain at a gauge near the route ahead: severity "caution" (shorten or head home).
 * - Flood alerts whose text names an area the route passes: severity "caution". Best effort:
 *   NEA's flood-alert text format isn't documented, so many alerts won't match an area.
 * Returns [{ id, kind, severity, aheadM, p, label }]; `id` is stable so callers can tell new from old.
 */
export function hazardsAhead({
  samples, fromIdx = 0, pos = null, lookahead = 5000,
  lightning = null, rain = null, obstacles = [], incidents = [], floods = [], areaNames = [],
}: HazardsAheadInput = {}, rules: HazardRules = HAZARD_RULES): Hazard[] {
  const ahead = samplesAhead(samples, fromIdx, lookahead);
  if (!ahead.length) return [];
  const here = (pos || ahead[0].p) as LngLat;
  const d0 = ahead[0].d;
  const out: Hazard[] = [];

  if (lightning && lightning.length) {
    const pts = [here, ...ahead.filter((_, i) => i % 40 === 0).map((s) => s.p)];
    const s = strikesNear(lightning, pts, rules.lightningRadius);
    if (s.total) {
      out.push({
        id: "lightning", kind: "lightning", severity: "stop", aheadM: 0, p: here,
        label: `${s.total} lightning strike${s.total > 1 ? "s" : ""} within 10 km${s.nearest !== null ? `, closest ${(s.nearest / 1000).toFixed(1)} km` : ""}`,
      });
    }
  }

  const blockers: (PointHazard & { kind: "obstacle" | "incident" })[] = [
    ...(obstacles || []).map((o) => ({ ...o, kind: "obstacle" as const })),
    ...(incidents || []).map((o) => ({ ...o, kind: "incident" as const })),
  ];
  for (const o of blockers) {
    if (!o || !Array.isArray(o.p)) continue;
    const c = closestSample(ahead, o.p);
    if (!c || c.off > rules.obstacleRadius) continue;
    out.push({
      id: `${o.kind}:${o.id}`, kind: o.kind, severity: "avoid", aheadM: Math.max(0, c.s.d - d0), p: o.p,
      label: o.label || (o.kind === "incident" ? "Traffic incident" : "Obstacle"),
    });
  }

  if (rain && rain.stations) {
    const byId = new Map((rain.values || []).map((v) => [v.stationId, +v.value || 0]));
    for (const st of rain.stations) {
      const mm = byId.get(st.id) as number;
      if (!(mm >= rules.heavyRainMm) || !st.location) continue;
      const p: LngLat = [st.location.longitude, st.location.latitude];
      const c = closestSample(ahead, p);
      if (!c || c.off > rules.rainRadius) continue;
      out.push({
        id: `rain:${st.id}`, kind: "rain", severity: "caution", aheadM: Math.max(0, c.s.d - d0), p,
        label: `Heavy rain, ${mm} mm in 5 min at ${st.name}`,
      });
    }
  }

  const names = [...new Set((areaNames || []).filter(Boolean))] as string[];
  for (const text of floods || []) {
    const t = String(text || "").toLowerCase();
    const area = names.find((n) => t.includes(String(n).toLowerCase()));
    if (!area) continue;
    out.push({ id: `flood:${area}`, kind: "flood", severity: "caution", aheadM: null, p: null, label: `Flood alert mentions ${area}: ${String(text).slice(0, 140)}` });
  }

  const rank: Record<HazardSeverity, number> = { stop: 0, avoid: 1, caution: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.aheadM ?? 1e9) - (b.aheadM ?? 1e9));
}

export interface DetourCandidate {
  via: LngLat;
  rejoinIdx: number;
  side: "right" | "left";
  offset: number;
}

/**
 * Ways around a point hazard on the route ahead: for each side and offset, a via point beside the
 * hazard, plus where to leave and rejoin the original route. The caller routes
 * rider → via → rejoin with Mapbox, rejects any result passing within `clearance` of the hazard,
 * then keeps the original route from `rejoinIdx` on.
 * Returns [{ via, rejoinIdx, side, offset }], nearest offsets first.
 */
export function detourCandidates(
  samples: readonly Sample[],
  fromIdx: number,
  hazardP: Coord,
  { offsets = [350, 700, 1200], rejoinAfter = 600 }: { offsets?: readonly number[]; rejoinAfter?: number } = {},
): DetourCandidate[] {
  const ahead = samplesAhead(samples, fromIdx, Infinity);
  const c = closestSample(ahead, hazardP);
  if (!c) return [];
  const hi = samples.indexOf(c.s);
  let rejoinIdx = samples.length - 1;
  for (let i = hi; i < samples.length; i++) if (samples[i].d >= c.s.d + rejoinAfter) { rejoinIdx = i; break; }
  const prev = samples[Math.max(0, hi - 2)].p, next = samples[Math.min(samples.length - 1, hi + 2)].p;
  const heading = bearing(prev, next);
  const out: DetourCandidate[] = [];
  for (const offset of offsets) {
    for (const side of [90, -90]) {
      out.push({ via: offsetPoint(hazardP, heading + side, offset), rejoinIdx, side: side > 0 ? "right" : "left", offset });
    }
  }
  return out;
}

/** Closest distance in metres from p to a polyline's vertices (dense lines only, e.g. Mapbox output). */
export function minDistToLine(coords: readonly Coord[] | null | undefined, p: Coord): number {
  let best = Infinity;
  for (const q of coords || []) best = Math.min(best, haversine(p, q));
  return best;
}

/**
 * How close a line comes to p, for a line that may start near p (a rider reporting an obstacle
 * just ahead). Leading points within `radius` are ignored while they keep moving away from p
 * (turning back is fine); approaching p inside the radius counts. Returns metres.
 */
export function clearanceFrom(coords: readonly Coord[] | null | undefined, p: Coord, radius: number): number {
  const list = coords || [];
  let i = 0;
  let prev = -Infinity;
  for (; i < list.length; i++) {
    const d = haversine(p, list[i]);
    if (d >= radius) break;
    if (d < prev - 5) return minDistToLine(list.slice(i), p); // heading towards it
    prev = Math.max(prev, d);
  }
  return minDistToLine(list.slice(i), p);
}

/** A detour's coordinates followed by the original route's samples from `rejoinIdx` on. */
export function spliceDetour(detourCoords: readonly Coord[], samples: readonly Sample[], rejoinIdx: number): Coord[] {
  const rest = samples.slice(Math.max(0, rejoinIdx)).map((s) => s.p);
  return [...detourCoords, ...rest];
}

export interface LiveStatusInput {
  active?: boolean;
  mode?: string;
  doneM?: number;
  remainingM?: number;
  onRoute?: boolean;
  hazards?: readonly Hazard[];
  proposal?: { kind: string; summary: string } | null;
  finishName?: string;
}
export type LiveStatusForModel =
  | { active: false; note: string }
  | {
      active: true;
      activity: string | undefined;
      done_km: number;
      remaining_km: number;
      on_route: boolean;
      finish: string;
      hazards_ahead: { id: string; kind: HazardKind; severity: HazardSeverity; ahead_km: number | null; what: string }[];
      pending_proposal: { kind: string; summary: string } | null;
    };

/** What the coach may see of the live session: names and distances, never coordinates. */
export function liveStatusForModel({ active, mode, doneM, remainingM, onRoute, hazards = [], proposal = null, finishName = "" }: LiveStatusInput = {}): LiveStatusForModel {
  if (!active) return { active: false, note: "No live session. The athlete starts one with Start session on a built route." };
  return {
    active: true,
    activity: mode,
    done_km: +((doneM as number) / 1000).toFixed(1),
    remaining_km: +((remainingM as number) / 1000).toFixed(1),
    on_route: !!onRoute,
    finish: finishName || "the finish",
    hazards_ahead: hazards.map((h) => ({
      id: h.id, kind: h.kind, severity: h.severity,
      ahead_km: h.aheadM === null || h.aheadM === undefined ? null : +(h.aheadM / 1000).toFixed(1),
      what: h.label,
    })),
    pending_proposal: proposal ? { kind: proposal.kind, summary: proposal.summary } : null,
  };
}
