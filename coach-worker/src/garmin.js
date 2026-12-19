// Garmin Connect Personal API passthrough for the training module.
//
// Garmin's API host rejects browser CORS preflights (403), so the browser calls
// {worker}/garmin/<path> and this forwards the request to personal.connectapi.garmin.com.
// It is deliberately narrow:
//   - only the exact endpoints the app uses (an allow-list matched on whole path segments),
//   - activity-file downloads may follow one redirect, and only to https on garmin.com,
//   - only POST for the token exchange and GET for everything else,
//   - only the Authorization and Accept headers go upstream; only the body, status and
//     content-type come back,
//   - the API key and bearer token are never logged, stored or echoed in an error.
// With "Authorization: Firebase <ID token>" the Worker uses the account's stored, encrypted key
// instead (src/garminKeys.js); the browser then never holds the key or a Garmin token.
// Requests must come from an allowed origin (the same ALLOWED_ORIGINS as the coach).

import { isFirebaseAuth } from "./firebaseAuth.js";
import { GarminKeyError, authenticate, forgetToken, getGarminToken, jsonResponse, rateLimit, requireConfig } from "./garminKeys.js";

export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
export const GARMIN_TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVITY_ID = /^[1-9]\d{0,19}$/;
export const GARMIN_DOWNLOAD_PATH = "/download-service/files/activity";

/**
 * The allow-list. `exact` paths take only a query string; `dated` paths take exactly two
 * YYYY-MM-DD segments ({start}/{end}) after the prefix; `id` paths take exactly one positive
 * integer segment (an activity id).
 */
export const GARMIN_ROUTES = Object.freeze([
  { method: "POST", path: GARMIN_TOKEN_PATH, kind: "exact" },
  { method: "GET", path: "/activitylist-service/activities/search/activities", kind: "exact" },
  { method: "GET", path: "/metrics-service/metrics/maxmet/daily", kind: "dated" },
  { method: "GET", path: "/hrv-service/hrv/daily", kind: "dated" },
  { method: "GET", path: "/sleep-service/sleep/dailySleepSummariesByDate", kind: "exact" },
  { method: "GET", path: "/wellness-service/wellness/bodyBattery/reports/daily", kind: "exact" },
  { method: "GET", path: "/usersummary-service/v2/dailysummaries", kind: "exact" },
  { method: "GET", path: "/usersummary-service/stats/stress/daily", kind: "dated" },
  { method: "GET", path: "/usersummary-service/stats/steps/daily", kind: "dated" },
  { method: "GET", path: "/biometric-service/heartRateZones/v2", kind: "exact" },
  { method: "GET", path: "/userprofile-service/userprofile/settings", kind: "exact" },
  // One day's heart rate (resting HR when the daily summaries leave it out): ?date=YYYY-MM-DD.
  { method: "GET", path: "/wellness-service/wellness/dailyHeartRate", kind: "exact" },
  // Original activity file (ZIP holding a .fit) for splits and the GPS track.
  { method: "GET", path: GARMIN_DOWNLOAD_PATH, kind: "id" },
]);

/**
 * Is `method path` (the upstream path, without the /garmin prefix or query) on the allow-list?
 * Rejects traversal (`..`, `.`), encoded characters, empty segments and anything not listed.
 */
export function isAllowedGarminPath(method, path) {
  if (typeof path !== "string" || typeof method !== "string") return false;
  if (!path.startsWith("/") || path.length > 200) return false;
  // No percent-encoding, backslashes or doubled slashes: the allowed paths need none of them.
  if (/[%\\]/.test(path) || path.includes("//")) return false;
  const segs = path.slice(1).split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return false;
  const m = method.toUpperCase();
  for (const r of GARMIN_ROUTES) {
    if (r.method !== m) continue;
    if (r.kind === "exact" && path === r.path) return true;
    if (r.kind === "dated" && path.startsWith(r.path + "/")) {
      const rest = path.slice(r.path.length + 1).split("/");
      if (rest.length === 2 && rest.every((d) => DATE.test(d))) return true;
    }
    if (r.kind === "id" && path.startsWith(r.path + "/")) {
      const rest = path.slice(r.path.length + 1).split("/");
      if (rest.length === 1 && ACTIVITY_ID.test(rest[0])) return true;
    }
  }
  return false;
}

/** The upstream path for a worker pathname like /garmin/hrv-service/..., or null. */
export function garminUpstreamPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/garmin/")) return null;
  return pathname.slice("/garmin".length);
}

/** Preflight and response CORS headers: the coach's, plus the Authorization header. */
export function garminCors(cors) {
  return cors ? { ...cors, "access-control-allow-headers": "authorization, accept, content-type" } : null;
}

/**
 * Handle /garmin and /garmin/* requests. `cors` is corsHeaders(origin, env.ALLOWED_ORIGINS)
 * (null when the origin isn't allowed). `fetchImpl` is injectable for tests.
 *
 * Three ways to authenticate:
 *   - "Bearer <garmin jwt>" and "ApiKey <key>" (token exchange) pass straight through.
 *   - "Firebase <ID token>" (stored-key mode): the Worker verifies the token, uses the account's
 *     stored key (src/garminKeys.js) to get a Garmin token, and forwards with that instead.
 * `env` and `deps` ({ authFetch, now }) are only needed for stored-key mode.
 */
export async function handleGarmin(request, cors, fetchImpl = fetch, env = undefined, deps = {}) {
  const headers = garminCors(cors);
  if (!headers) return plain("This site is not allowed to use the Garmin proxy.", 403);
  const url = new URL(request.url);
  const upstream = garminUpstreamPath(url.pathname);
  if (request.method === "OPTIONS") {
    // Preflight: only for paths we would forward (any method on the list).
    const ok = upstream && GARMIN_ROUTES.some((r) => isAllowedGarminPath(r.method, upstream));
    return new Response(null, { status: ok ? 204 : 404, headers: ok ? headers : {} });
  }
  if (!upstream || !isAllowedGarminPath(request.method, upstream)) return plain("Not found", 404, headers);

  const auth = request.headers.get("authorization");
  const accept = request.headers.get("accept");
  if (isFirebaseAuth(auth)) return storedKeyProxy(request, upstream, url.search, accept, headers, fetchImpl, env, deps);
  // The old passthrough (a Garmin token or key sent by the browser) is retired: it let anyone
  // with an allowed Origin header use this Worker as a relay. Only signed-in accounts sync now.
  return plain("Sign in to sync Garmin.", 401, headers);
}

/** One upstream call, following one vetted redirect for activity-file downloads. */
async function forward(upstream, search, method, fwd, accept, fetchImpl) {
  let res = await fetchImpl(GARMIN_BASE_URL + upstream + search, {
    method,
    headers: fwd,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  // Activity files may be served from a signed URL elsewhere on Garmin's domain. Follow one
  // such redirect, without the Authorization header (a signed URL doesn't need it).
  if (isRedirect(res.status) && upstream.startsWith(GARMIN_DOWNLOAD_PATH + "/")) {
    const next = safeGarminRedirect(res.headers.get("location"), GARMIN_BASE_URL + upstream);
    if (next) {
      res = await fetchImpl(next, {
        method: "GET",
        headers: accept ? { accept } : {},
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
    }
  }
  return res;
}

/** The browser's copy of an upstream response: body, status and content-type only. */
function toClient(res, headers) {
  const out = { ...headers, "cache-control": "no-store" };
  const type = res.headers.get("content-type");
  if (type) out["content-type"] = type;
  // A redirect would point the browser somewhere we haven't vetted: report it as an error.
  const status = isRedirect(res.status) ? 502 : res.status;
  return new Response(status === 502 && res.status !== 502 ? null : res.body, { status, headers: out });
}

/**
 * Stored-key mode: verify the Firebase ID token, get a Garmin token from the account's stored
 * key, and forward with "Authorization: Bearer <garmin token>". The Firebase token never goes
 * upstream, and the token exchange path is refused (the browser must never get a Garmin token).
 */
async function storedKeyProxy(request, upstream, search, accept, headers, fetchImpl, env, deps) {
  if (request.method !== "GET" || upstream === GARMIN_TOKEN_PATH) return jsonResponse({ error: "not_found" }, 404, headers);
  const keyDeps = { ...deps, fetchImpl };
  let uid, minted;
  try {
    requireConfig(env);
    uid = await authenticate(request, env, keyDeps);
    await rateLimit(env, uid);
    minted = await getGarminToken(env, uid, keyDeps);
  } catch (err) {
    // Deliberately not logged: it could carry a key or a token.
    if (err instanceof GarminKeyError) return jsonResponse({ error: err.code }, err.status, headers);
    return jsonResponse({ error: "server_error" }, 500, headers);
  }
  const call = (token) => {
    const fwd = { authorization: `Bearer ${token}` };
    if (accept) fwd.accept = accept;
    return forward(upstream, search, "GET", fwd, accept, fetchImpl);
  };
  let res;
  try {
    res = await call(minted.token);
    // A cached token Garmin no longer accepts: mint a fresh one once and retry.
    if (res.status === 401 && minted.cached) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      await forgetToken(env, uid);
      minted = await getGarminToken(env, uid, keyDeps, { fresh: true });
      res = await call(minted.token);
    }
  } catch (err) {
    if (err instanceof GarminKeyError) return jsonResponse({ error: err.code }, err.status, headers);
    // Deliberately no details: they could echo the request.
    return jsonResponse({ error: "garmin_unavailable" }, 502, headers);
  }
  return toClient(res, headers);
}

const isRedirect = (status) => status >= 300 && status < 400;

/**
 * The absolute https URL a download redirect points to, if it stays on garmin.com or a
 * subdomain of it; otherwise null.
 */
export function safeGarminRedirect(location, base) {
  if (!location) return null;
  let u;
  try {
    u = new URL(location, base);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  return host === "garmin.com" || host.endsWith(".garmin.com") ? u.href : null;
}

function plain(text, status, headers = {}) {
  return new Response(text, { status, headers: { "content-type": "text/plain", ...headers } });
}
