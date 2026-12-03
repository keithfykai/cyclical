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

// ---------- Getting home ----------

/**
 * Bus stops within maxDist metres of p, nearest first.
 * `stops` is {code: [lng, lat, name, road]}, as written by scripts/prepare_bus_stops.py.
 */
export function nearestStops(stops, p, maxDist = 500, limit = 2) {
  const out = [];
  for (const [code, s] of Object.entries(stops || {})) {
    const d = haversine(p, [s[0], s[1]]);
    if (d <= maxDist) out.push({ code, p: [s[0], s[1]], name: s[2], road: s[3] || "", d });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, limit);
}

/** How full a bus is, from the arrival feed's load code. */
export const BUS_LOAD = { SEA: "Seats", SDA: "Standing", LSD: "Packed" };

/**
 * Turn an arrival feed's services into rows sorted by the next arrival.
 * Each row: { no, mins: [next, following], load, accessible }. Minutes are rounded and never negative.
 * Services with no live next bus are left out.
 */
export function nextBuses(services, limit = 8) {
  const mins = (a) => (a && Number.isFinite(a.duration_ms) ? Math.max(0, Math.round(a.duration_ms / 60000)) : null);
  return (services || [])
    .map((s) => {
      const first = mins(s.next);
      if (first === null) return null;
      const second = mins(s.subsequent);
      return {
        no: s.no,
        mins: second === null ? [first] : [first, second],
        load: BUS_LOAD[s.next.load] || "",
        accessible: s.next.feature === "WAB",
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.mins[0] - b.mins[0] || String(a.no).localeCompare(String(b.no), "en", { numeric: true }))
    .slice(0, limit);
}

/** Count of taxis within radius metres of p, and the distance to the closest one ([lng, lat] coords). */
export function taxisNear(coords, p, radius = 1000) {
  let count = 0, nearest = Infinity;
  for (const c of coords || []) {
    const d = haversine(p, c);
    if (d <= radius) count++;
    if (d < nearest) nearest = d;
  }
  return { count, nearest: Number.isFinite(nearest) ? nearest : null };
}

export function taxiLevel(count) {
  return count >= 30 ? "Plenty" : count >= 10 ? "Good" : count >= 1 ? "Few" : "None";
}

/** Walking minutes for a distance, at an easy post-workout 80 m per minute. */
export function walkMinutes(meters) {
  return Math.max(1, Math.round(meters / 80));
}

// ---------- Live rain and lightning ----------

/** Rain level from a station's 5-minute total in mm. */
export function rainLevel(mm) {
  return !(mm > 0) ? "Dry" : mm < 0.5 ? "Light" : mm < 2 ? "Moderate" : "Heavy";
}

/** Distance in metres from p to the closest of points. */
export function minDistTo(p, points) {
  let best = Infinity;
  for (const q of points) best = Math.min(best, haversine(p, q));
  return best;
}

/**
 * Live rain near some points ([lng, lat], e.g. a start or samples along a route).
 * stations: [{ id, name, location: { latitude, longitude } }]; values: [{ stationId, value }].
 * Returns the station nearest the first point and the wettest station within radius of any point.
 * With no points, `nearest` is null and `wettest` is island-wide.
 */
export function rainNear(stations, values, points, radius = 3000) {
  const byId = new Map((values || []).map((v) => [v.stationId, +v.value || 0]));
  const rows = (stations || [])
    .filter((s) => byId.has(s.id))
    .map((s) => ({ name: s.name, p: [s.location.longitude, s.location.latitude], value: byId.get(s.id) }));
  const pts = points || [];
  let nearest = null;
  if (pts.length) {
    for (const r of rows) {
      const d = haversine(pts[0], r.p);
      if (!nearest || d < nearest.d) nearest = { ...r, d };
    }
  }
  const pool = pts.length ? rows.filter((r) => minDistTo(r.p, pts) <= radius) : rows;
  const wettest = pool.reduce((a, r) => (!a || r.value > a.value ? r : a), null);
  return { nearest, wettest, stations: pool.length, wet: pool.filter((r) => r.value > 0).length };
}

/**
 * Lightning strikes within radius of any point. Readings carry location.latitude/longitude
 * (numbers or decimal strings) and type "G" (cloud-to-ground) or "C" (cloud-to-cloud).
 * With no points, every strike counts. `nearest` is metres to the closest strike, or null.
 */
export function strikesNear(readings, points, radius = 10000) {
  let total = 0, ground = 0, nearest = null;
  const pts = points || [];
  for (const r of readings || []) {
    const lat = parseFloat(r && r.location && r.location.latitude);
    const lng = parseFloat(r && r.location && r.location.longitude);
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
export function floodTexts(readings) {
  const pick = (r) => {
    if (!r || typeof r !== "object") return "";
    for (const k of ["headline", "description", "areaDesc", "text", "location", "name"]) {
      if (typeof r[k] === "string" && r[k].trim()) return r[k].trim();
    }
    if (r.area && typeof r.area.areaDesc === "string") return r.area.areaDesc.trim();
    return "";
  };
  return (readings || []).map((r) => pick(r) || "Flood alert");
}

// ---------- Bail-out points ----------

/**
 * Bus stops spaced along a route, for cutting a session short.
 * samples: [{ p, d }] along the route; grid: buildPointGrid over [lng, lat, code] stop points.
 * Every `every` metres, picks the stop closest to the route within `window` of that distance
 * (preferring stops near the target distance), at most `maxOff` metres off the route.
 * Skips the last `skipEnd` metres, where the finish is close anyway, and never repeats a stop.
 * Returns [{ code, p, d, off }], d being the distance along the route in metres.
 */
export function bailOuts(samples, grid, { every = 3000, maxOff = 300, skipEnd = 1000 } = {}) {
  if (!samples || samples.length < 2 || !grid) return [];
  const total = samples.at(-1).d;
  const win = every * 0.4;
  const used = new Set();
  const out = [];
  for (let t = every; t < total - skipEnd; t += every) {
    let best = null;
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

// ---------- Live session: progress, hazards ahead, detours ----------

/**
 * Where a rider is along a route. Searches forward from the last matched sample (with a little
 * slack backwards), so a loop or a retraced stretch never makes progress jump. A fix more than
 * `maxOff` metres from the route is off-route: progress stays where it was.
 * samples: [{ p, d }]; pos: [lng, lat]. Returns { idx, d, off, onRoute }.
 */
export function trackProgress(samples, pos, lastIdx = 0, { ahead = 1500, back = 100, maxOff = 60 } = {}) {
  if (!samples || !samples.length || !pos) return { idx: 0, d: 0, off: Infinity, onRoute: false };
  const i0 = Math.min(Math.max(0, lastIdx | 0), samples.length - 1);
  const d0 = samples[i0].d;
  let best = null;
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
export function samplesAhead(samples, fromIdx, lookahead) {
  const out = [];
  if (!samples || !samples.length) return out;
  const i0 = Math.min(Math.max(0, fromIdx | 0), samples.length - 1);
  const limit = samples[i0].d + lookahead;
  for (let i = i0; i < samples.length && samples[i].d <= limit; i++) out.push(samples[i]);
  return out;
}

/** The sample in `list` closest to p, with its distance: { s, off }, or null. */
function closestSample(list, p) {
  let best = null;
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
} = {}, rules = HAZARD_RULES) {
  const ahead = samplesAhead(samples, fromIdx, lookahead);
  if (!ahead.length) return [];
  const here = pos || ahead[0].p;
  const d0 = ahead[0].d;
  const out = [];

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

  const blockers = [
    ...(obstacles || []).map((o) => ({ ...o, kind: "obstacle" })),
    ...(incidents || []).map((o) => ({ ...o, kind: "incident" })),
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
      const mm = byId.get(st.id);
      if (!(mm >= rules.heavyRainMm) || !st.location) continue;
      const p = [st.location.longitude, st.location.latitude];
      const c = closestSample(ahead, p);
      if (!c || c.off > rules.rainRadius) continue;
      out.push({
        id: `rain:${st.id}`, kind: "rain", severity: "caution", aheadM: Math.max(0, c.s.d - d0), p,
        label: `Heavy rain, ${mm} mm in 5 min at ${st.name}`,
      });
    }
  }

  const names = [...new Set((areaNames || []).filter(Boolean))];
  for (const text of floods || []) {
    const t = String(text || "").toLowerCase();
    const area = names.find((n) => t.includes(String(n).toLowerCase()));
    if (!area) continue;
    out.push({ id: `flood:${area}`, kind: "flood", severity: "caution", aheadM: null, p: null, label: `Flood alert mentions ${area}: ${String(text).slice(0, 140)}` });
  }

  const rank = { stop: 0, avoid: 1, caution: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.aheadM ?? 1e9) - (b.aheadM ?? 1e9));
}

/**
 * Ways around a point hazard on the route ahead: for each side and offset, a via point beside the
 * hazard, plus where to leave and rejoin the original route. The caller routes
 * rider → via → rejoin with Mapbox, rejects any result passing within `clearance` of the hazard,
 * then keeps the original route from `rejoinIdx` on.
 * Returns [{ via, rejoinIdx, side, offset }], nearest offsets first.
 */
export function detourCandidates(samples, fromIdx, hazardP, { offsets = [350, 700, 1200], rejoinAfter = 600 } = {}) {
  const ahead = samplesAhead(samples, fromIdx, Infinity);
  const c = closestSample(ahead, hazardP);
  if (!c) return [];
  const hi = samples.indexOf(c.s);
  let rejoinIdx = samples.length - 1;
  for (let i = hi; i < samples.length; i++) if (samples[i].d >= c.s.d + rejoinAfter) { rejoinIdx = i; break; }
  const prev = samples[Math.max(0, hi - 2)].p, next = samples[Math.min(samples.length - 1, hi + 2)].p;
  const heading = bearing(prev, next);
  const out = [];
  for (const offset of offsets) {
    for (const side of [90, -90]) {
      out.push({ via: offsetPoint(hazardP, heading + side, offset), rejoinIdx, side: side > 0 ? "right" : "left", offset });
    }
  }
  return out;
}

/** Closest distance in metres from p to a polyline's vertices (dense lines only, e.g. Mapbox output). */
export function minDistToLine(coords, p) {
  let best = Infinity;
  for (const q of coords || []) best = Math.min(best, haversine(p, q));
  return best;
}

/**
 * How close a line comes to p, for a line that may start near p (a rider reporting an obstacle
 * just ahead). Leading points within `radius` are ignored while they keep moving away from p
 * (turning back is fine); approaching p inside the radius counts. Returns metres.
 */
export function clearanceFrom(coords, p, radius) {
  let i = 0;
  let prev = -Infinity;
  for (; i < (coords || []).length; i++) {
    const d = haversine(p, coords[i]);
    if (d >= radius) break;
    if (d < prev - 5) return minDistToLine(coords.slice(i), p); // heading towards it
    prev = Math.max(prev, d);
  }
  return minDistToLine(coords.slice(i), p);
}

/** A detour's coordinates followed by the original route's samples from `rejoinIdx` on. */
export function spliceDetour(detourCoords, samples, rejoinIdx) {
  const rest = samples.slice(Math.max(0, rejoinIdx)).map((s) => s.p);
  return [...detourCoords, ...rest];
}

/** What the coach may see of the live session: names and distances, never coordinates. */
export function liveStatusForModel({ active, mode, doneM, remainingM, onRoute, hazards = [], proposal = null, finishName = "" } = {}) {
  if (!active) return { active: false, note: "No live session. The athlete starts one with Start session on a built route." };
  return {
    active: true,
    activity: mode,
    done_km: +(doneM / 1000).toFixed(1),
    remaining_km: +(remainingM / 1000).toFixed(1),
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

// ---------- AI Coach: profile, plans and message text ----------

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const clampNum = (v, lo, hi) => (Number.isFinite(+v) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, +v)) : undefined);
const cut = (s, n) => (typeof s === "string" ? s.trim().slice(0, n) : undefined);
const isoDate = (s) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined);
const dayName = (s) => {
  const t = typeof s === "string" ? s.trim().toLowerCase() : "";
  return DAYS.find((d) => d.toLowerCase() === t || d.slice(0, 3).toLowerCase() === t);
};

/** Merge an update from the coach into a saved athlete profile, keeping only known, sane fields. */
export const RACE_TYPES = ["sprint", "olympic", "70.3", "ironman", "none"];
export const SWIM_LEVELS = ["beginner", "intermediate", "strong"];
export const EXPERIENCE = ["first_triathlon", "some_races", "experienced"];
/** Training approaches the athlete can pick; the coach follows the chosen one's rules. */
export const METHODOLOGIES = ["polarised", "classic", "maf", "time_crunched", "norwegian"];
export const WEEKDAYS = DAYS;

/** "m:ss" for a pace between lo and hi minutes, or undefined. */
const paceText = (v, lo, hi) => {
  const s = String(v ?? "").trim();
  const m = s.match(/^(\d{1,2}):([0-5]\d)$/);
  const n = m ? +m[1] + +m[2] / 60 : NaN;
  return n >= lo && n <= hi ? `${+m[1]}:${m[2]}` : undefined;
};

/**
 * Merge an update (from the coach or the profile form) into a saved athlete profile, keeping only
 * known, sane fields. An empty string or null for a field clears it.
 */
export function normalizeProfile(saved, update) {
  const out = { ...(saved || {}) };
  const u = update || {};
  const set = (k, v) => {
    if (u[k] === "" || u[k] === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  };
  const oneOf = (k, list) => set(k, list.includes(u[k]) ? u[k] : undefined);
  set("name", cut(u.name, 60) || undefined);
  set("race_name", cut(u.race_name, 80) || undefined);
  oneOf("race_type", RACE_TYPES);
  set("race_date", isoDate(u.race_date));
  set("race_location", cut(u.race_location, 80) || undefined);
  set("race_url", typeof u.race_url === "string" && /^https:\/\/[^\s"<>]+$/.test(u.race_url.trim()) ? u.race_url.trim().slice(0, 300) : undefined);
  set("goal", cut(u.goal, 120) || undefined);
  oneOf("experience", EXPERIENCE);
  oneOf("methodology", METHODOLOGIES);
  set("age", clampNum(u.age, 14, 90));
  set("weekly_hours", clampNum(u.weekly_hours, 1, 40));
  set("long_ride_km", clampNum(u.long_ride_km, 0, 400));
  set("long_run_km", clampNum(u.long_run_km, 0, 60));
  oneOf("swim_level", SWIM_LEVELS);
  set("rest_day", dayName(u.rest_day));
  if (Array.isArray(u.long_days)) {
    const days = [...new Set(u.long_days.map(dayName).filter(Boolean))];
    if (days.length) out.long_days = days; else delete out.long_days;
  }
  set("ftp_w", clampNum(u.ftp_w, 50, 600));
  set("run_threshold_pace", paceText(u.run_threshold_pace, 2.5, 12));
  set("swim_css_per_100m", paceText(u.swim_css_per_100m, 0.75, 5));
  set("max_hr", clampNum(u.max_hr, 120, 230));
  if (typeof u.indoor_trainer === "boolean") out.indoor_trainer = u.indoor_trainer;
  set("injuries", cut(u.injuries, 300) || undefined);
  set("notes", cut(u.notes, 400) || undefined);
  return out;
}

/** Weeks to race day and the training phase: base, build, peak, taper, race_week or done. */
export function trainingPhase(raceDate, today) {
  if (!isoDate(raceDate) || !isoDate(today)) return null;
  const days = Math.round((Date.parse(raceDate) - Date.parse(today)) / 86400000);
  if (days < 0) return { days, weeks: 0, phase: "done" };
  const weeks = Math.floor(days / 7);
  const phase = days < 7 ? "race_week" : weeks < 2 ? "taper" : weeks < 8 ? "peak" : weeks < 16 ? "build" : "base";
  return { days, weeks, phase };
}

/** How much of a plan is done: { done, total } over sessions that aren't rest days. */
export function planProgress(plan) {
  const work = ((plan && plan.sessions) || []).filter((x) => x.sport !== "rest");
  return { done: work.filter((x) => x.done).length, total: work.length };
}

/**
 * What the coach is told at the start of every request: the saved profile, the race countdown and
 * the current plan with which sessions are done (past, unticked sessions count as not done).
 */
export function coachContext(profile, plan, today) {
  const p = profile && Object.keys(profile).length ? profile : null;
  const ctx = { today, profile: p };
  const ph = p && trainingPhase(p.race_date, today);
  if (ph) ctx.race_countdown = ph;
  if (plan && Array.isArray(plan.sessions) && plan.sessions.length) {
    ctx.current_plan = {
      title: plan.title,
      focus: plan.focus || "",
      sessions: plan.sessions.map((x) => {
        const status = x.done ? "done" : x.date < today ? "not done" : x.date === today ? "today" : "upcoming";
        const keep = { date: x.date, sport: x.sport, title: x.title, status };
        for (const k of ["distance_km", "ride_km", "run_km", "swim_m", "elevation_m", "duration_min", "intensity"]) if (x[k] !== undefined) keep[k] = x[k];
        return keep;
      }),
    };
  }
  return ctx;
}

export const PLAN_SPORTS = ["ride", "run", "swim", "brick", "strength", "rest"];
const PLAN_LIMITS = { ride: [3, 150], run: [1, 50], elevation: [0, 1000], swim: [100, 10000] };

/**
 * Check a plan from the coach. Sessions are sorted by date, unknown sports dropped and
 * distances kept to what the app can build. Returns { plan, warnings }.
 */
export function normalizePlan(raw) {
  const warnings = [];
  const r = raw || {};
  const sessions = [];
  for (const s of Array.isArray(r.sessions) ? r.sessions.slice(0, 14) : []) {
    if (!s || !PLAN_SPORTS.includes(s.sport) || !isoDate(s.date)) { warnings.push("Skipped a session with no valid sport or date."); continue; }
    const out = { date: s.date, sport: s.sport, title: cut(s.title, 80) || s.sport };
    const opt = (k, v) => { if (v !== undefined) out[k] = v; };
    opt("time_of_day", ["early_morning", "morning", "evening", "any"].includes(s.time_of_day) ? s.time_of_day : undefined);
    opt("intensity", cut(s.intensity, 20));
    if (s.sport !== "rest" && +s.duration_min > 0) opt("duration_min", clampNum(s.duration_min, 5, 600));
    opt("details", cut(s.details, 600));
    if (s.done === true) out.done = true;
    const km = (v, [lo, hi], what) => {
      const n = clampNum(v, lo, hi);
      if (n !== undefined && n !== +v) warnings.push(`${what} on ${s.date} changed from ${v} to ${n} km to fit the route builder.`);
      return n;
    };
    if (s.sport === "ride" || s.sport === "run") opt("distance_km", km(s.distance_km, PLAN_LIMITS[s.sport], s.sport === "ride" ? "Ride" : "Run"));
    if (s.sport === "ride" || s.sport === "brick") opt("elevation_m", clampNum(s.elevation_m, ...PLAN_LIMITS.elevation));
    if (s.sport === "brick") {
      opt("ride_km", km(s.ride_km, PLAN_LIMITS.ride, "Brick ride"));
      opt("run_km", km(s.run_km, PLAN_LIMITS.run, "Brick run"));
    }
    if (s.sport === "swim") opt("swim_m", clampNum(s.swim_m, ...PLAN_LIMITS.swim));
    sessions.push(out);
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return {
    plan: {
      title: cut(r.title, 80) || "Your training week",
      week_start: isoDate(r.week_start) || (sessions[0] && sessions[0].date) || "",
      focus: cut(r.focus, 240) || "",
      sessions,
    },
    warnings,
  };
}

/**
 * What a session's Build button does: build a route ({ action: "route", mode, km, gain }),
 * a brick's two legs, show pools, show gyms, or nothing for rest days.
 */
export function sessionActions(s) {
  if (!s) return [];
  const gain = Math.round(s.elevation_m || 0);
  if ((s.sport === "ride" || s.sport === "run") && s.distance_km) {
    return [{ action: "route", mode: s.sport, km: Math.round(s.distance_km), gain: s.sport === "ride" ? gain : 0, label: "Build this route" }];
  }
  if (s.sport === "brick") {
    const out = [];
    if (s.ride_km) out.push({ action: "route", mode: "ride", km: Math.round(s.ride_km), gain, label: "Build ride leg" });
    if (s.run_km) out.push({ action: "route", mode: "run", km: Math.round(s.run_km), gain: 0, label: "Build run leg" });
    return out;
  }
  if (s.sport === "swim") return [{ action: "pools", label: "Find a pool" }];
  if (s.sport === "strength") return [{ action: "gyms", label: "Find a gym" }];
  return [];
}

/** Coach text to HTML: escaped, with **bold**, line breaks and "- " bullet lists. */
export function coachText(text) {
  const escape = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const inline = (s) => escape(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const out = [];
  let list = null;
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    const m = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) { (list = list || []).push(`<li>${inline(m[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    if (line.trim()) out.push(`<p>${inline(line.replace(/^#+\s*/, ""))}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("");
}

// ---------- Accounts: Firebase errors and Firestore documents ----------

/** A short, human message for a Firebase Auth error code, or null when nothing should be shown. */
export function authErrorMessage(code) {
  const m = {
    "auth/invalid-credential": "That email and password don’t match an account.",
    "auth/wrong-password": "That email and password don’t match an account.",
    "auth/user-not-found": "That email and password don’t match an account.",
    "auth/invalid-email": "That email address doesn’t look right.",
    "auth/missing-password": "Enter your password.",
    "auth/email-already-in-use": "There’s already an account with that email. Sign in instead.",
    "auth/weak-password": "Use a password of at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
    "auth/network-request-failed": "Can’t reach the sign-in service. Check your connection.",
    "auth/popup-blocked": "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.",
    "auth/account-exists-with-different-credential": "That email already signs in another way. Use email and password, or the method you used before.",
    "auth/operation-not-allowed": "This sign-in method isn’t turned on for the app yet.",
    "auth/unauthorized-domain": "This website isn’t on the app’s list of allowed sign-in domains yet.",
    "auth/user-disabled": "This account has been disabled.",
  };
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return null;
  return m[code] || "Sign-in didn’t work. Try again.";
}

const plain = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

/** The users/{uid} fields a browser writes. Others (telegram, set by the coach Worker) are kept. */
export const USER_DOC_FIELDS = ["profile", "plan", "home", "updatedAt"];

/** How long a Telegram link code works. firestore.rules allows at most 15 minutes. */
export const TELEGRAM_LINK_MINUTES = 14;

/** A one-time Telegram link code: 22 base64url characters (16 random bytes). */
export function telegramLinkCode(bytes = crypto.getRandomValues(new Uint8Array(16))) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The users/{uid} document body (without updatedAt): only the synced fields, no undefined values. */
export function userDocData({ profile, plan, home } = {}) {
  return {
    profile: profile && typeof profile === "object" ? plain(profile) : {},
    plan: plan && typeof plan === "object" ? plain(plan) : null,
    home: home && Array.isArray(home.p) && home.p.length === 2 ? { p: home.p.map(Number), label: String(home.label || "").slice(0, 200) } : null,
  };
}

/**
 * The coach chat as one JSON string for users/{uid}/coach/chat, kept under maxChars by dropping
 * the oldest turns (messages restart at a user message, like the coach itself does).
 */
export function chatDocData({ messages = [], view = [], session = "" } = {}, maxChars = 800000) {
  let m = messages.slice(), v = view.slice();
  for (;;) {
    const data = JSON.stringify({ messages: m, view: v, session });
    if (data.length <= maxChars || (!m.length && !v.length)) return data.length <= maxChars ? data : JSON.stringify({ messages: [], view: [], session });
    m = m.slice(Math.ceil(m.length / 4));
    while (m.length && m[0].role !== "user") m.shift();
    v = v.slice(Math.ceil(v.length / 4));
  }
}

/** Read a chat document's string back; bad or missing data gives empty lists. */
export function parseChatDoc(data) {
  try {
    const j = JSON.parse(data);
    return { messages: Array.isArray(j.messages) ? j.messages : [], view: Array.isArray(j.view) ? j.view : [], session: typeof j.session === "string" ? j.session : "" };
  } catch {
    return { messages: [], view: [], session: "" };
  }
}

// ---------- AI Coach: changing a saved plan, photos in the chat ----------

/**
 * Apply the coach's changes to a saved plan: each update replaces the session on its date (or adds
 * the date). Other days, and their done ticks, are kept. Returns { plan, changes, warnings }, where
 * changes is [{ date, from, to }] with the old and new titles.
 */
export function mergePlanSessions(plan, updates) {
  const { plan: clean, warnings } = normalizePlan({ sessions: updates });
  const sessions = ((plan && plan.sessions) || []).map((x) => ({ ...x }));
  const changes = [];
  for (const u of clean.sessions) {
    const i = sessions.findIndex((x) => x.date === u.date);
    changes.push({ date: u.date, from: i >= 0 ? sessions[i].title : null, to: u.sport === "rest" ? `Rest: ${u.title}` : u.title });
    if (i >= 0) sessions[i] = u; else sessions.push(u);
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return { plan: { ...(plan || { title: "Your training week", focus: "" }), sessions }, changes, warnings };
}

/** Tick or untick the session on a date. Returns the new plan, or null when no session is on it. */
export function setSessionDone(plan, date, done) {
  if (!plan || !Array.isArray(plan.sessions)) return null;
  const i = plan.sessions.findIndex((x) => x.date === date && x.sport !== "rest");
  if (i < 0) return null;
  const sessions = plan.sessions.map((x, j) => {
    if (j !== i) return x;
    const y = { ...x };
    if (done) y.done = true; else delete y.done;
    return y;
  });
  return { ...plan, sessions };
}

/**
 * Replace photos in past user messages with a short note, so stored and resent history stays small.
 * The coach already described each photo in its reply.
 */
export function stripImages(messages) {
  return (messages || []).map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    const text = m.content.filter((p) => p.type === "text").map((p) => p.text).join("\n");
    const n = m.content.filter((p) => p.type === "image_url").length;
    return { role: "user", content: `${text}${n ? `\n[${n} photo${n > 1 ? "s" : ""} shared earlier; see the coach's reply about ${n > 1 ? "them" : "it"}]` : ""}`.trim() };
  });
}

/** Samples on either of two networks: { flags, fraction }. Either list may be null. */
export function unionFlags(a, b) {
  const base = a || b || [];
  const flags = base.map((_, i) => !!((a && a[i]) || (b && b[i])));
  return { flags, fraction: flags.length ? flags.filter(Boolean).length / flags.length : 0 };
}
