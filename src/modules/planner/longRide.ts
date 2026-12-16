// Pure helpers for long rides in a small country: lap options when one big loop won't fit inside
// Singapore, and an honest note when the climbing target is out of reach.
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import type { Route } from "../../app/types.ts";
import { CLIMBS } from "../../app/constants.ts";

/** Loop rides longer than this (metres) also get a lap option. */
export const LAPS_FROM_M = 90000;
/** The longest single lap we aim for, in metres: 150 km is 2 x 75, 200 km is 3 x 67. */
const MAX_LAP_M = 75000;

/** How many laps to offer for a loop of `targetM` metres: 0 for none, otherwise 2 or 3. */
export function lapCount(targetM: number): number {
  if (!(targetM > LAPS_FROM_M)) return 0;
  return Math.min(3, Math.max(2, Math.ceil(targetM / MAX_LAP_M)));
}

/**
 * One analysed lap repeated `n` times: totals (distance, climbing, time) multiply, and samples,
 * elevation and coordinates repeat, so the elevation profile, the live session and the GPX all
 * cover the whole ride. Coverage and retrace are a lap's, since every lap is the same.
 */
export function repeatLaps(lap: Route, n: number): Route {
  if (n <= 1 || !lap.samples.length) return lap;
  const lapD = lap.samples[lap.samples.length - 1].d;
  // Each lap after the first skips its first point, which repeats the previous lap's last.
  const rep = <T,>(xs: readonly T[], map: (x: T, k: number) => T = (x) => x): T[] => {
    const out: T[] = [];
    for (let k = 0; k < n; k++) xs.forEach((x, i) => { if (k === 0 || i > 0) out.push(map(x, k)); });
    return out;
  };
  return {
    ...lap,
    coords: rep(lap.coords),
    samples: rep(lap.samples, (s, k) => ({ p: s.p, d: s.d + k * lapD })),
    elev: rep(lap.elev),
    flags: rep(lap.flags),
    distance: lapD * n,
    gain: lap.gain * n,
    loss: lap.loss * n,
    laps: n,
  };
}

/** Rough climbing per repeat (metres, bottom to top) of the climbs in CLIMBS. */
export const CLIMB_REPEAT_GAIN: Readonly<Record<string, number>> = {
  "Mount Faber Road": 70,
  "South Buona Vista Road": 45,
  "Rifle Range Road": 50,
  "Old Upper Thomson Road": 35,
  "Mandai Road": 30,
  "Bukit Batok": 40,
};
const DEFAULT_REPEAT_GAIN = 40;

/** The climb in CLIMBS nearest to a point. */
export function nearestClimb(p: LngLat): string {
  return CLIMBS.map((c) => ({ name: c.name, d: L.haversine(c.p, p) })).sort((a, b) => a.d - b.d)[0].name;
}

/**
 * When the best route climbs under 60% of the target, suggest hill repeats to make up the rest,
 * on the climb the route already uses, or else the one nearest the start. Null otherwise.
 */
export function climbNote(targetGain: number, bestGain: number, start: LngLat, via?: string | null): string | null {
  if (!(targetGain > 0) || bestGain >= targetGain * 0.6) return null;
  const climb = via && CLIMB_REPEAT_GAIN[via] ? via : nearestClimb(start);
  const per = CLIMB_REPEAT_GAIN[climb] ?? DEFAULT_REPEAT_GAIN;
  const missing = targetGain - Math.max(0, bestGain);
  const lo = Math.max(1, Math.round(missing / (per * 1.15)));
  const hi = Math.max(lo + 1, Math.ceil(missing / (per * 0.85)));
  return `The most climbing found is ${Math.round(bestGain)} m. Add ${lo}–${hi} repeats of ${climb} (about ${per} m each) to reach your climbing target.`;
}

/** The label for a lap option: "2 laps of 75.0 km". */
export function lapLabel(r: Pick<Route, "distance" | "laps">): string | null {
  const n = r.laps ?? 1;
  return n > 1 ? `${n} laps of ${(r.distance / n / 1000).toFixed(1)} km` : null;
}
