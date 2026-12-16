// Singapore's border, so the route builder never sends a ride across the Causeway or the Second
// Link into Malaysia (border control, passports), or onto restricted Jurong Island.
// Pure: no DOM or network access.
import { haversine } from "./geo.ts";
import type { Coord, LngLat } from "./geo.ts";

/**
 * Simplified outline of Singapore's main territory, [lon, lat], clockwise from the south-west.
 * From the OpenStreetMap country boundary (relation 536780, © OpenStreetMap contributors, ODbL),
 * simplified to ~55 m and rounded to 4 decimals. The north edge follows the middle of the Johor
 * Strait, so Johor Bahru, the north end of the Causeway and Gelang Patah fall outside, while
 * Woodlands, Kranji, Sembawang, Pulau Ubin and Pulau Tekong fall inside. The south and east edges
 * run out to sea (territorial waters), which is harmless: there are no roads there. Checked
 * against every LTA bus stop, cycling path and main road the app ships: only the three bus stops
 * at JB Checkpoint and JB Sentral fall outside.
 */
export const SG_BOUNDARY: readonly LngLat[] = [
  [103.5656, 1.1957], [103.6603, 1.1873], [103.7408, 1.1266], [103.806, 1.1698],
  [103.8265, 1.1803], [103.8601, 1.1951], [103.9185, 1.2182], [104.0298, 1.257],
  [104.1306, 1.2678], [104.0864, 1.3469], [104.0814, 1.3576], [104.0838, 1.3686],
  [104.0932, 1.394], [104.0932, 1.4061], [104.0915, 1.4126], [104.0892, 1.4177],
  [104.0777, 1.4313], [104.0714, 1.4356], [104.0407, 1.4466], [104.0222, 1.4422],
  [103.9999, 1.4277], [103.9929, 1.425], [103.9799, 1.4244], [103.9725, 1.4225],
  [103.9668, 1.4222], [103.9607, 1.4244], [103.9525, 1.4254], [103.9425, 1.4278],
  [103.9377, 1.4305], [103.9334, 1.4304], [103.92, 1.4274], [103.8982, 1.4284],
  [103.8861, 1.4351], [103.8682, 1.4565], [103.8587, 1.4629], [103.8342, 1.473],
  [103.8126, 1.4788], [103.8034, 1.477], [103.7709, 1.4534], [103.7604, 1.4489],
  [103.7448, 1.451], [103.7389, 1.4552], [103.7283, 1.46], [103.7138, 1.4579],
  [103.7034, 1.4509], [103.697, 1.4441], [103.6922, 1.441], [103.6821, 1.4374],
  [103.6729, 1.4284], [103.6684, 1.4161], [103.6633, 1.4106], [103.6565, 1.4005],
  [103.652, 1.3872], [103.6462, 1.374], [103.6164, 1.3216], [103.6033, 1.2829],
  [103.6016, 1.2804], [103.5774, 1.2636],
];

const BBOX = SG_BOUNDARY.reduce(
  (b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
  [Infinity, Infinity, -Infinity, -Infinity],
);

/**
 * Jurong Island: a restricted petrochemical island (security checkpoint, pass needed), reached
 * by a causeway from Jurong Pier, whose roads are in the main-road network. A rough hull of the
 * island from OpenStreetMap; its north edge stops short of the mainland across the channel.
 */
export const JURONG_ISLAND: readonly LngLat[] = [
  [103.652, 1.268], [103.668, 1.222], [103.692, 1.238], [103.715, 1.256], [103.742, 1.272],
  [103.73, 1.283], [103.722, 1.2925], [103.7, 1.2925], [103.684, 1.2905], [103.659, 1.2775],
];

/** Even-odd ray casting. */
function inPolygon(p: Coord, ring: readonly LngLat[]): boolean {
  const x = p[0], y = p[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is this [lon, lat] point in Singapore? */
export function inSingapore(p: Coord): boolean {
  if (p[0] < BBOX[0] || p[0] > BBOX[2] || p[1] < BBOX[1] || p[1] > BBOX[3]) return false;
  return inPolygon(p, SG_BOUNDARY);
}

/** Somewhere a training ride can go: in Singapore and not on restricted Jurong Island. */
export function rideable(p: Coord): boolean {
  return inSingapore(p) && !inPolygon(p, JURONG_ISLAND);
}

/** Does any point of this line leave Singapore? */
export function routeLeavesSingapore(coords: readonly Coord[]): boolean {
  return coords.some((c) => !inSingapore(c));
}

/** Does any point of this line leave Singapore or enter Jurong Island? */
export function routeOffLimits(coords: readonly Coord[]): boolean {
  return coords.some((c) => !rideable(c));
}

/**
 * Move a shaping point that is off limits (outside Singapore or on Jurong Island) towards
 * `anchor` (usually the start) until it is rideable, then `margin` metres further, so it lands
 * clear of the border rather than on the line. Rideable points come back unchanged. If the
 * anchor is off limits too, the anchor is returned.
 */
export function pullInside(p: LngLat, anchor: LngLat, margin = 600): LngLat {
  if (rideable(p)) return p;
  if (!rideable(anchor)) return anchor;
  const at = (t: number): LngLat => [p[0] + (anchor[0] - p[0]) * t, p[1] + (anchor[1] - p[1]) * t];
  // t = 0 is p (off limits), t = 1 the anchor (rideable): find the last crossing into rideable
  // ground by stepping back from the anchor, then refine it by bisection.
  const steps = 40;
  let lo = 0, hi = 1;
  for (let k = steps - 1; k >= 0; k--) {
    if (!rideable(at(k / steps))) { lo = k / steps; hi = (k + 1) / steps; break; }
  }
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2;
    if (rideable(at(mid))) hi = mid; else lo = mid;
  }
  const total = haversine(p, anchor);
  const t = total > 0 ? Math.min(1, hi + margin / total) : 1;
  const q = at(t);
  return rideable(q) ? q : at(hi);
}
