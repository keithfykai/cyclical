// Pure geometry helpers. No DOM or network access here, so everything can be unit-tested.
// Ported from lib.js (lines 1-65, 198-279).

/** A [lon, lat] point produced by these helpers. */
export type LngLat = [number, number];
/** Any [lon, lat, ...] array accepted as input (extra fields, such as a bus stop code, are ignored). */
export type Coord = readonly number[] | readonly [number, number, ...unknown[]];
/** A sample along a line: the point and the cumulative distance in metres. */
export interface Sample {
  p: LngLat;
  d: number;
}

export const EARTH_R = 6371008.8;
export const toRad = (d: number): number => (d * Math.PI) / 180;
export const toDeg = (r: number): number => (r * 180) / Math.PI;

/** Great-circle distance in metres between two [lon, lat] points. */
export function haversine(a: Coord, b: Coord): number {
  const la1 = toRad(a[1]), la2 = toRad(b[1]);
  const dLa = la2 - la1, dLo = toRad(b[0] - a[0]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Projector {
  fwd: (p: Coord) => LngLat;
  inv: (q: Coord) => LngLat;
}

/** Local equirectangular projection in metres, accurate enough across Singapore. */
export function makeProjector(lat0 = 1.35): Projector {
  // Same sphere as haversine() so the two never disagree.
  const ky = (EARTH_R * Math.PI) / 180;
  const kx = ky * Math.cos(toRad(lat0));
  return {
    fwd: (p) => [p[0] * kx, p[1] * ky],
    inv: (q) => [q[0] / kx, q[1] / ky],
  };
}
export const PROJ = makeProjector();

export function lineLength(coords: readonly Coord[]): number {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

/** Point at `meters` from `p` along compass `bearingDeg` (planar, fine at city scale). */
export function offsetPoint(p: Coord, bearingDeg: number, meters: number): LngLat {
  const [x, y] = PROJ.fwd(p);
  const b = toRad(bearingDeg);
  return PROJ.inv([x + Math.sin(b) * meters, y + Math.cos(b) * meters]);
}

export function bearing(a: Coord, b: Coord): number {
  const [x1, y1] = PROJ.fwd(a), [x2, y2] = PROJ.fwd(b);
  return (toDeg(Math.atan2(x2 - x1, y2 - y1)) + 360) % 360;
}

/** Resample a polyline every `step` metres. Returns [{p, d}] with cumulative distance d. */
export function resample(coords: readonly Coord[], step: number): Sample[] {
  const out: Sample[] = [];
  if (!coords.length) return out;
  out.push({ p: coords[0] as LngLat, d: 0 });
  let total = 0, next = step;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i];
    const seg = haversine(a, b);
    while (seg > 0 && next <= total + seg) {
      const t = (next - total) / seg;
      out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d: next });
      next += step;
    }
    total += seg;
  }
  const last = coords[coords.length - 1];
  if (out[out.length - 1].d < total - 1e-6) out.push({ p: last as LngLat, d: total });
  return out;
}

// ---------- Waypoint shapes ----------

/** Waypoints on a circle that passes through `start`. Scale = circle radius in metres. */
export function loopShape(start: Coord, radius: number, bearingDeg: number, n: number, clockwise = true): LngLat[] {
  const centre = offsetPoint(start, bearingDeg, radius);
  const back = (bearingDeg + 180) % 360;
  const pts: LngLat[] = [];
  for (let i = 1; i <= n; i++) {
    const a = back + (clockwise ? 1 : -1) * (360 * i) / (n + 1);
    pts.push(offsetPoint(centre, a, radius));
  }
  return pts;
}

/** Waypoints on one side of an ellipse whose foci are `start` and `end`. Scale = semi-minor axis in metres. */
export function arcShape(start: Coord, end: Coord, semiMinor: number, n: number, side = 1): LngLat[] {
  const mid: LngLat = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const c = haversine(start, end) / 2;
  const a = Math.sqrt(c * c + semiMinor * semiMinor);
  const axis = bearing(start, end);
  const pts: LngLat[] = [];
  for (let i = 1; i <= n; i++) {
    const t = Math.PI * (1 - i / (n + 1)); // from the start side to the end side
    const along = a * Math.cos(t); // t = PI is the start side (negative along the start->end axis)
    const across = side * semiMinor * Math.sin(t);
    pts.push(offsetPoint(offsetPoint(mid, axis, along), axis + 90, across));
  }
  return pts;
}

/** Straight-line length of start -> waypoints -> end. */
export function polyLength(start: Coord, wps: readonly Coord[], end: Coord): number {
  return lineLength([start, ...wps, end]);
}

/** Find the shape scale whose straight-line length times `circuity` matches `target` metres. */
export function solveScale(lengthAt: (scale: number) => number, target: number, circuity = 1.3, lo = 50, hi = 200000): number {
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (lengthAt(mid) * circuity < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Adjust a shape scale after routing so the next attempt lands closer to the target distance. */
export function rescale(scale: number, target: number, actual: number, damping = 0.9): number {
  if (!actual) return scale;
  const f = Math.pow(target / actual, damping);
  return scale * Math.max(0.5, Math.min(2, f));
}
