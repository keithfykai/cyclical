// Intervals.icu for signed-in accounts: their personal API key stored encrypted (like the Garmin
// key, src/garminKeys.js), and a narrow proxy to Intervals.icu's API so the browser never holds it.
// Intervals.icu brings in what the athlete has connected there: COROS, Polar, Suunto, Wahoo,
// Zwift, Huawei, Amazfit and Garmin activities, and WHOOP, Oura and others' sleep, HRV and resting
// heart rate. Planned workouts sent to its calendar can go on to Garmin, COROS, Wahoo and Zwift.
//
//   /intervals-key   GET status · PUT { apiKey } (checked with Intervals first) · DELETE
//   /intervals/<path> GET or POST on the allow-list below, always the key owner's athlete ("0")
//
// Auth is "Authorization: Firebase <ID token>", as for /garmin-key. Keys are never logged or
// returned (only their last 4 characters), and only the body, status and content type come back.

import { GarminKeyError, authenticate, decryptString, encryptString, jsonResponse, rateLimit, requireConfig } from "./garminKeys.js";

export const INTERVALS_BASE_URL = "https://intervals.icu";
export const intervalsKeyName = (uid) => `intervals:key:${uid}`;
const aad = (uid) => `intervals:${uid}`;
const MAX_KEY_CHARS = 200;
const MAX_POST_CHARS = 200_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Intervals.icu sits behind Cloudflare, which can challenge unnamed clients.
const UA = "Cyclical/1.0 (+https://cyclical-ten.vercel.app)";

/**
 * The allow-list, matched on the whole path. Queries are checked too: only these names, and
 * dates as YYYY-MM-DD. `athlete/0` is always the key owner.
 */
export const INTERVALS_ROUTES = Object.freeze([
  { method: "GET", path: "/api/v1/athlete/0", query: [] },
  { method: "GET", path: "/api/v1/athlete/0/activities", query: ["oldest", "newest", "limit", "fields"], need: ["oldest"] },
  { method: "GET", path: "/api/v1/athlete/0/wellness", query: ["oldest", "newest", "fields"] },
  { method: "GET", path: "/api/v1/athlete/0/events", query: ["oldest", "newest", "category"], need: ["oldest", "newest"] },
  // Planned workouts: upserted on our own external_id, so sending again updates rather than duplicates.
  { method: "POST", path: "/api/v1/athlete/0/events/bulk", query: ["upsert", "upsertOnUid", "updatePlanApplied"] },
]);

/** The route for `method path?search`, or null. Rejects unknown params, bad dates and odd paths. */
export function intervalsRoute(method, path, search) {
  if (typeof path !== "string" || /[%\\]/.test(path) || path.includes("//") || path.length > 120) return null;
  const route = INTERVALS_ROUTES.find((r) => r.method === String(method).toUpperCase() && r.path === path);
  if (!route) return null;
  const params = new URLSearchParams(search || "");
  for (const [k, v] of params) {
    if (!route.query.includes(k)) return null;
    if ((k === "oldest" || k === "newest") && !DATE.test(v)) return null;
    if (k === "limit" && !/^\d{1,4}$/.test(v)) return null;
    if (k === "fields" && !/^[A-Za-z0-9_,]{1,500}$/.test(v)) return null;
    if ((k === "upsert" || k === "upsertOnUid" || k === "updatePlanApplied") && !/^(true|false)$/.test(v)) return null;
    if (k === "category" && !/^[A-Z_,]{1,60}$/.test(v)) return null;
  }
  if ((route.need || []).some((k) => !params.get(k))) return null;
  return route;
}

const basic = (key) => `Basic ${btoa(`API_KEY:${key}`)}`;

async function upstream(path, search, init, key, fetchImpl) {
  return fetchImpl(`${INTERVALS_BASE_URL}${path}${search || ""}`, {
    ...init,
    redirect: "manual",
    headers: { authorization: basic(key), accept: "application/json", "user-agent": UA, ...(init.body ? { "content-type": "application/json" } : {}) },
    signal: AbortSignal.timeout(20_000),
  });
}

function corsFor(cors, methods) {
  return cors ? { ...cors, "access-control-allow-methods": methods, "access-control-allow-headers": "authorization, content-type", vary: "Origin" } : null;
}

async function storedKey(env, uid) {
  const raw = await env.GARMIN_KV.get(intervalsKeyName(uid));
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw);
    return { rec, key: await decryptString(env.GARMIN_KEY_SECRET, rec, aad(uid)) };
  } catch {
    return null;
  }
}

const status = (rec) => (rec && typeof rec.last4 === "string"
  ? { connected: true, last4: rec.last4, athlete: rec.athlete || null, savedAt: rec.savedAt }
  : { connected: false });

/** /intervals-key: GET status, PUT { apiKey } (Intervals must accept it first), DELETE. */
export async function handleIntervalsKey(request, env, cors, deps = {}) {
  const headers = corsFor(cors, "GET, PUT, DELETE, OPTIONS");
  if (!headers) return jsonResponse({ error: "origin_not_allowed" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!["GET", "PUT", "DELETE"].includes(request.method)) return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  try {
    requireConfig(env);
    const uid = await authenticate(request, env, deps);
    if (request.method === "GET") {
      const raw = await env.GARMIN_KV.get(intervalsKeyName(uid));
      return jsonResponse(status(raw ? JSON.parse(raw) : null), 200, headers);
    }
    if (request.method === "DELETE") {
      await env.GARMIN_KV.delete(intervalsKeyName(uid));
      return jsonResponse({ connected: false }, 200, headers);
    }
    await rateLimit(env, uid);
    const text = await request.text().catch(() => "");
    if (text.length > 2000) throw new GarminKeyError(400, "key_too_long");
    let key = "";
    try { key = String(JSON.parse(text).apiKey || "").trim(); } catch { throw new GarminKeyError(400, "bad_request"); }
    if (!key) throw new GarminKeyError(400, "missing_key");
    if (key.length > MAX_KEY_CHARS || !/^[\x21-\x7e]+$/.test(key)) throw new GarminKeyError(400, "bad_request");
    // Intervals must accept the key before anything is stored.
    let res;
    try {
      res = await upstream("/api/v1/athlete/0", "", { method: "GET" }, key, deps.fetchImpl || fetch);
    } catch {
      throw new GarminKeyError(502, "intervals_unreachable");
    }
    if (res.status === 401 || res.status === 403) throw new GarminKeyError(422, "key_rejected");
    if (!res.ok) throw new GarminKeyError(502, "intervals_error");
    const me = await res.json().catch(() => ({}));
    const athlete = { id: typeof me.id === "string" ? me.id.slice(0, 20) : null, name: typeof me.name === "string" ? me.name.slice(0, 60) : null };
    const sealed = await encryptString(env.GARMIN_KEY_SECRET, key, aad(uid));
    const rec = { v: 1, ...sealed, last4: key.slice(-4), athlete, savedAt: deps.now ? deps.now() : Date.now() };
    await env.GARMIN_KV.put(intervalsKeyName(uid), JSON.stringify(rec));
    return jsonResponse(status(rec), 200, headers);
  } catch (err) {
    // Not logged: it could carry the key.
    if (err instanceof GarminKeyError) return jsonResponse({ error: err.code }, err.status, headers);
    return jsonResponse({ error: "server_error" }, 500, headers);
  }
}

/** /intervals/<path>: the allow-listed Intervals.icu API, with the account's stored key. */
export async function handleIntervals(request, env, cors, deps = {}) {
  const headers = corsFor(cors, "GET, POST, OPTIONS");
  if (!headers) return jsonResponse({ error: "origin_not_allowed" }, 403);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/intervals(?=\/)/, "");
  if (request.method === "OPTIONS") {
    const ok = INTERVALS_ROUTES.some((r) => r.path === path);
    return new Response(null, { status: ok ? 204 : 404, headers: ok ? headers : {} });
  }
  const route = intervalsRoute(request.method, path, url.search);
  if (!route) return jsonResponse({ error: "not_found" }, 404, headers);
  try {
    requireConfig(env);
    const uid = await authenticate(request, env, deps);
    await rateLimit(env, uid);
    const found = await storedKey(env, uid);
    if (!found) return jsonResponse({ error: "no_intervals_key" }, 404, headers);
    let body;
    if (route.method === "POST") {
      body = await request.text();
      if (body.length > MAX_POST_CHARS) return jsonResponse({ error: "too_large" }, 413, headers);
      try { if (!Array.isArray(JSON.parse(body))) throw new Error(); } catch { return jsonResponse({ error: "bad_request" }, 400, headers); }
    }
    let res;
    try {
      res = await upstream(path, url.search, { method: route.method, ...(body ? { body } : {}) }, found.key, deps.fetchImpl || fetch);
    } catch {
      return jsonResponse({ error: "intervals_unreachable" }, 502, headers);
    }
    if (res.status === 401 || res.status === 403) return jsonResponse({ error: "key_rejected" }, 422, headers);
    if (res.status >= 300 && res.status < 400) return jsonResponse({ error: "intervals_error" }, 502, headers);
    return new Response(res.body, {
      status: res.status,
      headers: { ...headers, "content-type": res.headers.get("content-type") || "application/json", "cache-control": "no-store" },
    });
  } catch (err) {
    if (err instanceof GarminKeyError) return jsonResponse({ error: err.code }, err.status, headers);
    return jsonResponse({ error: "server_error" }, 500, headers);
  }
}
