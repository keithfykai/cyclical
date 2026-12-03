// LTA DataMall traffic incidents for the live session (GET /incidents). Off unless the
// LTA_ACCOUNT_KEY secret is set: then it returns { enabled: false, incidents: [] }.
// The key stays here; the browser gets only the incidents, cached for two minutes.

const DATAMALL_URL = "https://datamall2.mytransport.sg/ltaodataservice/TrafficIncidents";
const CACHE_SECONDS = 120;
// Slow traffic doesn't block a bike or a runner; everything else on the route might.
const SKIP_TYPES = new Set(["Heavy Traffic"]);
// Singapore's bounding box, to drop bad coordinates.
const SG = { minLon: 103.55, maxLon: 104.1, minLat: 1.15, maxLat: 1.48 };

/** DataMall's reply → [{ id, type, label, p: [lon, lat] }]. Pure, so it can be tested. */
export function parseIncidents(raw, limit = 200) {
  const rows = raw && Array.isArray(raw.value) ? raw.value : [];
  const out = [];
  for (const r of rows) {
    const lat = +r.Latitude, lon = +r.Longitude;
    const type = typeof r.Type === "string" ? r.Type.trim() : "";
    if (!type || SKIP_TYPES.has(type)) continue;
    if (!(lon >= SG.minLon && lon <= SG.maxLon && lat >= SG.minLat && lat <= SG.maxLat)) continue;
    // Messages look like "(3/12)14:05 Accident on PIE (towards Changi) after Adam Rd Exit."
    const msg = typeof r.Message === "string" ? r.Message.replace(/^\(\d+\/\d+\)\s*\d{1,2}:\d{2}\s*/, "").trim() : "";
    out.push({
      // A hash, not the coordinates: hazard ids are shown to the coach's model.
      id: `lta-${hash(`${type}:${lat.toFixed(5)},${lon.toFixed(5)}`)}`,
      type,
      label: (msg || type).slice(0, 140),
      p: [lon, lat],
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** FNV-1a, 32-bit, as 8 hex digits: a short stable id. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// A per-isolate memo in case the edge cache isn't available, so DataMall is asked at most
// once every CACHE_SECONDS per isolate.
let memo = { at: 0, body: null };

/** The /incidents response body. `fetchImpl` and `now` are injectable for tests. */
export async function incidentsBody(env, fetchImpl = fetch, now = Date.now()) {
  if (!env.LTA_ACCOUNT_KEY) return { enabled: false, incidents: [] };
  if (memo.body && now - memo.at < CACHE_SECONDS * 1000) return memo.body;
  const res = await fetchImpl(DATAMALL_URL, {
    headers: { AccountKey: env.LTA_ACCOUNT_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`DataMall returned ${res.status}`);
  memo = { at: now, body: { enabled: true, incidents: parseIncidents(await res.json()) } };
  return memo.body;
}

export { CACHE_SECONDS };
