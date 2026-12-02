// Pure geometry, scoring and formatting helpers. No DOM or network access here,
// so everything in this file can be unit-tested with `node --test tests/`.

const EARTH_R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

/** Great-circle distance in metres between two [lon, lat] points. */
export function haversine(a, b) {
  const la1 = toRad(a[1]), la2 = toRad(b[1]);
  const dLa = la2 - la1, dLo = toRad(b[0] - a[0]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local equirectangular projection in metres, accurate enough across Singapore. */
export function makeProjector(lat0 = 1.35) {
  // Same sphere as haversine() so the two never disagree.
  const ky = (EARTH_R * Math.PI) / 180;
  const kx = ky * Math.cos(toRad(lat0));
  return {
    fwd: (p) => [p[0] * kx, p[1] * ky],
    inv: (q) => [q[0] / kx, q[1] / ky],
  };
}
const PROJ = makeProjector();

export function lineLength(coords) {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

/** Point at `meters` from `p` along compass `bearingDeg` (planar, fine at city scale). */
export function offsetPoint(p, bearingDeg, meters) {
  const [x, y] = PROJ.fwd(p);
  const b = toRad(bearingDeg);
  return PROJ.inv([x + Math.sin(b) * meters, y + Math.cos(b) * meters]);
}

export function bearing(a, b) {
  const [x1, y1] = PROJ.fwd(a), [x2, y2] = PROJ.fwd(b);
  return (toDeg(Math.atan2(x2 - x1, y2 - y1)) + 360) % 360;
}

/** Resample a polyline every `step` metres. Returns [{p, d}] with cumulative distance d. */
export function resample(coords, step) {
  const out = [];
  if (!coords.length) return out;
  out.push({ p: coords[0], d: 0 });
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
  if (out[out.length - 1].d < total - 1e-6) out.push({ p: last, d: total });
  return out;
}

// ---------- Spatial index of cycling path segments ----------

function cellKey(ix, iy) { return ix * 100003 + iy; }

/** Index line segments in a grid of `cell` metres for fast "is this point on a cycling path" checks. */
export function buildSegmentIndex(lines, cell = 50) {
  const grid = new Map();
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [x1, y1] = PROJ.fwd(line[i - 1]);
      const [x2, y2] = PROJ.fwd(line[i]);
      const seg = [x1, y1, x2, y2];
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

export function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx - px, cy = y1 + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

export function nearSegment(index, p, tol) {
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
export function coverage(index, samples, tol = 15) {
  const flags = samples.map((s) => nearSegment(index, s.p, tol));
  const on = flags.filter(Boolean).length;
  return { fraction: samples.length ? on / samples.length : 0, flags };
}

/** Group consecutive samples with the same flag into LineString features. */
export function flagRuns(samples, flags) {
  const feats = [];
  let cur = null;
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
export function retraceFraction(samples, tol = 12, minGap = 400) {
  const cell = 30, grid = new Map();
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
export function trimSpurs(coords, step = 10, tol = 15, minLen = 40) {
  const pts = resample(coords, step).map((s) => s.p);
  if (pts.length < 5) return coords;
  const out = [{ p: pts[0], i: 0 }];
  let i = 1;
  while (i < pts.length) {
    let cut = null;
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

export function buildPointGrid(points, cell = 200) {
  const grid = new Map();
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
export function nearestPoint(pg, p, maxDist) {
  const [x, y] = PROJ.fwd(p);
  const r = Math.ceil(maxDist / pg.cell);
  const ix = Math.floor(x / pg.cell), iy = Math.floor(y / pg.cell);
  let best = null, bd = maxDist;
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

// ---------- Waypoint shapes ----------

/** Waypoints on a circle that passes through `start`. Scale = circle radius in metres. */
export function loopShape(start, radius, bearingDeg, n, clockwise = true) {
  const centre = offsetPoint(start, bearingDeg, radius);
  const back = (bearingDeg + 180) % 360;
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const a = back + (clockwise ? 1 : -1) * (360 * i) / (n + 1);
    pts.push(offsetPoint(centre, a, radius));
  }
  return pts;
}

/** Waypoints on one side of an ellipse whose foci are `start` and `end`. Scale = semi-minor axis in metres. */
export function arcShape(start, end, semiMinor, n, side = 1) {
  const mid = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const c = haversine(start, end) / 2;
  const a = Math.sqrt(c * c + semiMinor * semiMinor);
  const axis = bearing(start, end);
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = Math.PI * (1 - i / (n + 1)); // from the start side to the end side
    const along = a * Math.cos(t); // t = PI is the start side (negative along the start->end axis)
    const across = side * semiMinor * Math.sin(t);
    pts.push(offsetPoint(offsetPoint(mid, axis, along), axis + 90, across));
  }
  return pts;
}

/** Straight-line length of start -> waypoints -> end. */
export function polyLength(start, wps, end) {
  return lineLength([start, ...wps, end]);
}

/** Find the shape scale whose straight-line length times `circuity` matches `target` metres. */
export function solveScale(lengthAt, target, circuity = 1.3, lo = 50, hi = 200000) {
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (lengthAt(mid) * circuity < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Adjust a shape scale after routing so the next attempt lands closer to the target distance. */
export function rescale(scale, target, actual, damping = 0.9) {
  if (!actual) return scale;
  const f = Math.pow(target / actual, damping);
  return scale * Math.max(0.5, Math.min(2, f));
}

// ---------- Route seeds ----------

/**
 * Candidate shapes for the route builder. Each seed has a waypoint generator `shape(scale)`
 * taking a scale in metres, and the point the route must finish at. A finish within 250 m
 * of the start is built as a loop that still ends at that finish.
 */
export function makeSeeds(start, end, want, offset = Math.random() * 60) {
  const seeds = [];
  const isLoop = !end || haversine(start, end) < 250;
  if (isLoop) {
    const finish = end || start;
    const n = want.distance < 15000 ? 3 : want.distance < 60000 ? 4 : 5;
    for (let k = 0; k < 6; k++) {
      const b = (offset + k * 60) % 360, cw = k % 2 === 0;
      seeds.push({ label: "Loop", shape: (s) => loopShape(start, s, b, n, cw), end: finish, hill: want.gain > 0 && k % 2 === 1 });
    }
  } else {
    const direct = haversine(start, end);
    if (want.distance < direct * 1.3) {
      seeds.push({ label: "Direct", shape: () => [], end, direct: true });
    }
    if (want.distance > direct * 1.2) {
      for (const side of [1, -1]) {
        for (const n of [2, 3]) {
          seeds.push({ label: "Detour", shape: (s) => arcShape(start, end, s, n, side), end, hill: want.gain > 0 && n === 3 });
        }
      }
    }
  }
  return seeds;
}

/**
 * Swap the waypoint nearest a known climb for the climb itself, if a climb lies within
 * reach (3 km, or a third of the target distance) of the waypoints' centre.
 */
export function addClimb(wps, want, climbs) {
  if (!wps.length) return { wps, climb: null };
  const cx = wps.reduce((a, p) => a + p[0], 0) / wps.length, cy = wps.reduce((a, p) => a + p[1], 0) / wps.length;
  const reach = Math.max(3000, want.distance / 3);
  const near = climbs.map((c) => ({ c, d: haversine(c.p, [cx, cy]) })).filter((x) => x.d < reach).sort((a, b) => a.d - b.d)[0];
  if (!near) return { wps, climb: null };
  let bi = 0, bd = Infinity;
  wps.forEach((w, i) => { const d = haversine(w, near.c.p); if (d < bd) { bd = d; bi = i; } });
  const out = wps.slice();
  out[bi] = near.c.p;
  return { wps: out, climb: near.c.name };
}

// ---------- Elevation ----------

export function decodeTerrainRGB(r, g, b) {
  return -10000 + (r * 65536 + g * 256 + b) * 0.1;
}

/** Fractional Web Mercator tile coordinates for [lon, lat] at zoom z. */
export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const la = toRad(lat);
  const y = ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n;
  return [x, y];
}

/** Centred moving average. */
export function smooth(values, window = 5) {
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
export function elevationGain(elev, threshold = 3) {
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

/**
 * Lower is better. Distance matters most, then climbing (when a target is set),
 * then time on official cycling paths, then out-and-back repeats.
 */
export function scoreRoute(r, want) {
  const distErr = Math.abs(r.distance - want.distance) / want.distance;
  const gainErr = want.gain > 0 ? Math.abs(r.gain - want.gain) / Math.max(want.gain, 40) : 0;
  const pathPenalty = (1 - r.coverage) * want.pathWeight;
  return distErr * 3 + gainErr * 1.2 + pathPenalty * 1.2 + (r.retrace || 0) * 1.0;
}

// ---------- Weather ----------

const REGION_CENTRES = {
  central: [103.82, 1.35],
  north: [103.82, 1.43],
  south: [103.82, 1.28],
  east: [103.94, 1.35],
  west: [103.7, 1.35],
};

/** Which 24-hour forecast region (north/south/east/west/central) a point belongs to. */
export function regionFor(p) {
  let best = "central", bd = Infinity;
  for (const [name, c] of Object.entries(REGION_CENTRES)) {
    const d = haversine(p, c);
    if (d < bd) { bd = d; best = name; }
  }
  return best;
}

/** Names of 2-hour forecast areas the route passes, in riding order. */
export function areasAlong(samples, areas, every = 500) {
  const out = [];
  let lastD = -Infinity;
  for (const s of samples) {
    if (s.d - lastD < every) continue;
    lastD = s.d;
    let best = null, bd = Infinity;
    for (const a of areas) {
      const d = haversine(s.p, [a.label_location.longitude, a.label_location.latitude]);
      if (d < bd) { bd = d; best = a.name; }
    }
    if (best && !out.includes(best)) out.push(best);
  }
  return out;
}

export function isWet(text) {
  return /thunder|shower|rain|storm|drizzle/i.test(text || "");
}

/** Emoji for an NEA forecast description, e.g. "Partly Cloudy (Day)" or "Thundery Showers". */
export function weatherEmoji(text) {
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
export function parsePace(text) {
  const s = String(text || "").trim();
  const m = s.match(/^(\d{1,2}):([0-5]?\d)$/);
  const v = m ? +m[1] + +m[2] / 60 : /^\d+(\.\d+)?$/.test(s) ? +s : NaN;
  return v >= 2 && v <= 20 ? v : NaN;
}

/** Format minutes per km as "m:ss". */
export function formatPace(minPerKm) {
  let m = Math.floor(minPerKm), s = Math.round((minPerKm - m) * 60);
  if (s === 60) { m++; s = 0; }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatDuration(hours) {
  const m = Math.round(hours * 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}

function esc(s) {
  return String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
}

export function toGPX(name, samples, elev) {
  const pts = samples
    .map((s, i) => {
      const e = elev && Number.isFinite(elev[i]) ? `<ele>${elev[i].toFixed(1)}</ele>` : "";
      return `<trkpt lat="${s.p[1].toFixed(6)}" lon="${s.p[0].toFixed(6)}">${e}</trkpt>`;
    })
    .join("\n      ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="iloveyou3000man" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
      ${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
