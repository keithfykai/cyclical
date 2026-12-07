// Spatial indexes over the cycling path network (and any other point set), coverage and spur
// trimming. Ported from lib.js (lines 67-228).
import { PROJ, haversine, resample } from "./geo.ts";
import type { Coord, LngLat, Sample } from "./geo.ts";

export function cellKey(ix: number, iy: number): number { return ix * 100003 + iy; }

/** A projected segment [x1, y1, x2, y2] in metres. */
export type ProjectedSegment = [number, number, number, number];
export interface SegmentIndex {
  grid: Map<number, ProjectedSegment[]>;
  cell: number;
}

/** Index line segments in a grid of `cell` metres for fast "is this point on a cycling path" checks. */
export function buildSegmentIndex(lines: readonly (readonly Coord[])[], cell = 50): SegmentIndex {
  const grid = new Map<number, ProjectedSegment[]>();
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [x1, y1] = PROJ.fwd(line[i - 1]);
      const [x2, y2] = PROJ.fwd(line[i]);
      const seg: ProjectedSegment = [x1, y1, x2, y2];
      const ix0 = Math.floor(Math.min(x1, x2) / cell), ix1 = Math.floor(Math.max(x1, x2) / cell);
      const iy0 = Math.floor(Math.min(y1, y2) / cell), iy1 = Math.floor(Math.max(y1, y2) / cell);
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iy = iy0; iy <= iy1; iy++) {
          const k = cellKey(ix, iy);
          let arr = grid.get(k);
          if (!arr) grid.set(k, (arr = []));
          arr.push(seg);
        }
      }
    }
  }
  return { grid, cell };
}

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx - px, cy = y1 + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

export function nearSegment(index: SegmentIndex, p: Coord, tol: number): boolean {
  const [x, y] = PROJ.fwd(p);
  const r = Math.ceil(tol / index.cell);
  const ix = Math.floor(x / index.cell), iy = Math.floor(y / index.cell);
  for (let i = ix - r; i <= ix + r; i++) {
    for (let j = iy - r; j <= iy + r; j++) {
      const arr = index.grid.get(cellKey(i, j));
      if (!arr) continue;
      for (const s of arr) if (distToSegment(x, y, s[0], s[1], s[2], s[3]) <= tol) return true;
    }
  }
  return false;
}

/** Share of samples within `tol` metres of a cycling path, plus a per-sample flag. */
export function coverage(index: SegmentIndex, samples: readonly Sample[], tol = 15): { fraction: number; flags: boolean[] } {
  const flags = samples.map((s) => nearSegment(index, s.p, tol));
  const on = flags.filter(Boolean).length;
  return { fraction: samples.length ? on / samples.length : 0, flags };
}

export interface FlagRunFeature {
  type: "Feature";
  properties: { on: boolean };
  geometry: { type: "LineString"; coordinates: LngLat[] };
}

/** Group consecutive samples with the same flag into LineString features. */
export function flagRuns(samples: readonly Sample[], flags: readonly boolean[]): FlagRunFeature[] {
  const feats: { on: boolean; coords: LngLat[] }[] = [];
  let cur: { on: boolean; coords: LngLat[] } | null = null;
  for (let i = 0; i < samples.length; i++) {
    const f = flags[i];
    if (!cur || cur.on !== f) {
      if (cur) cur.coords.push(samples[i].p); // join runs without gaps
      cur = { on: f, coords: [samples[i].p] };
      feats.push(cur);
    } else cur.coords.push(samples[i].p);
  }
  return feats
    .filter((r) => r.coords.length > 1)
    .map((r) => ({ type: "Feature", properties: { on: r.on }, geometry: { type: "LineString", coordinates: r.coords } }));
}

/** Share of the route that rides back over itself (out-and-back spurs). */
export function retraceFraction(samples: readonly Sample[], tol = 12, minGap = 400): number {
  const cell = 30, grid = new Map<number, number[]>();
  const pts = samples.map((s) => PROJ.fwd(s.p));
  pts.forEach((q, i) => {
    const k = cellKey(Math.floor(q[0] / cell), Math.floor(q[1] / cell));
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(i);
  });
  let hits = 0;
  pts.forEach((q, i) => {
    const ix = Math.floor(q[0] / cell), iy = Math.floor(q[1] / cell);
    let found = false;
    for (let a = ix - 1; a <= ix + 1 && !found; a++) {
      for (let b = iy - 1; b <= iy + 1 && !found; b++) {
        for (const j of grid.get(cellKey(a, b)) || []) {
          if (Math.abs(samples[j].d - samples[i].d) < minGap) continue;
          if (Math.hypot(pts[j][0] - q[0], pts[j][1] - q[1]) <= tol) { found = true; break; }
        }
      }
    }
    if (found) hits++;
  });
  return samples.length ? hits / samples.length : 0;
}

/**
 * Remove out-and-back spurs: places where the route rides to a point and turns straight back
 * the same way (typical at shaping waypoints). Start and end points are always kept.
 */
export function trimSpurs(coords: readonly Coord[], step = 10, tol = 15, minLen = 40): LngLat[] {
  const pts = resample(coords, step).map((s) => s.p);
  if (pts.length < 5) return coords as LngLat[];
  const out: { p: LngLat; i: number }[] = [{ p: pts[0], i: 0 }];
  let i = 1;
  while (i < pts.length) {
    let cut: { k: number; resume: number } | null = null;
    for (const off of [0, 1]) { // tip on a sample, or between two samples
      let k = 1;
      while (i - k >= 0 && i + off + k < pts.length - 1 && haversine(pts[i - k], pts[i + off + k]) < tol) k++;
      k--;
      if (k * step >= minLen && (!cut || k > cut.k)) cut = { k, resume: i + off + k };
    }
    if (cut) {
      const keepTo = i - cut.k; // last kept original index
      while (out.length > 1 && out[out.length - 1].i > keepTo) out.pop();
      out.push({ p: pts[cut.resume], i: cut.resume });
      i = cut.resume + 1;
    } else {
      out.push({ p: pts[i], i });
      i++;
    }
  }
  return out.map((o) => o.p);
}

// ---------- Network vertices for snapping waypoints ----------

/** A point stored in a grid: [lng, lat] plus any extra fields (a bus stop's code, for example). */
export type GridPoint = readonly [number, number, ...(string | number)[]];
export interface PointGrid<T extends GridPoint = GridPoint> {
  grid: Map<number, T[]>;
  cell: number;
}

export function buildPointGrid<T extends GridPoint>(points: Iterable<T>, cell = 200): PointGrid<T> {
  const grid = new Map<number, T[]>();
  for (const p of points) {
    const [x, y] = PROJ.fwd(p);
    const k = cellKey(Math.floor(x / cell), Math.floor(y / cell));
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(p);
  }
  return { grid, cell };
}

/** Nearest indexed point to p within maxDist metres, or null. */
export function nearestPoint<T extends GridPoint>(pg: PointGrid<T>, p: Coord, maxDist: number): T | null {
  const [x, y] = PROJ.fwd(p);
  const r = Math.ceil(maxDist / pg.cell);
  const ix = Math.floor(x / pg.cell), iy = Math.floor(y / pg.cell);
  let best: T | null = null, bd = maxDist;
  for (let i = ix - r; i <= ix + r; i++) {
    for (let j = iy - r; j <= iy + r; j++) {
      for (const q of pg.grid.get(cellKey(i, j)) || []) {
        const [qx, qy] = PROJ.fwd(q);
        const d = Math.hypot(qx - x, qy - y);
        if (d < bd) { bd = d; best = q; }
      }
    }
  }
  return best;
}

/** Samples on either of two networks: { flags, fraction }. Either list may be null. */
export function unionFlags(a: readonly boolean[] | null | undefined, b: readonly boolean[] | null | undefined): { flags: boolean[]; fraction: number } {
  const base = a || b || [];
  const flags = base.map((_, i) => !!((a && a[i]) || (b && b[i])));
  return { flags, fraction: flags.length ? flags.filter(Boolean).length / flags.length : 0 };
}
