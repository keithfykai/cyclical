// Garmin Connect Personal API passthrough for the training module.
//
// Garmin's API host rejects browser CORS preflights (403), so the browser calls
// {worker}/garmin/<path> and this forwards the request to personal.connectapi.garmin.com.
// It is deliberately narrow:
//   - only the exact endpoints the app uses (an allow-list matched on whole path segments),
//   - only POST for the token exchange and GET for everything else,
//   - only the Authorization and Accept headers go upstream; only the body, status and
//     content-type come back,
//   - the API key and bearer token are never logged, stored or echoed in an error.
// Requests must come from an allowed origin (the same ALLOWED_ORIGINS as the coach).

export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
export const GARMIN_TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The allow-list. `exact` paths take only a query string; `dated` paths take exactly two
 * YYYY-MM-DD segments ({start}/{end}) after the prefix.
 */
export const GARMIN_ROUTES = Object.freeze([
  { method: "POST", path: GARMIN_TOKEN_PATH, kind: "exact" },
  { method: "GET", path: "/activitylist-service/activities/search/activities", kind: "exact" },
  { method: "GET", path: "/metrics-service/metrics/maxmet/daily", kind: "dated" },
  { method: "GET", path: "/hrv-service/hrv/daily", kind: "dated" },
  { method: "GET", path: "/sleep-service/sleep/dailySleepSummariesByDate", kind: "exact" },
  { method: "GET", path: "/wellness-service/wellness/bodyBattery/reports/daily", kind: "exact" },
  { method: "GET", path: "/usersummary-service/v2/dailysummaries", kind: "exact" },
  { method: "GET", path: "/biometric-service/heartRateZones/v2", kind: "exact" },
  { method: "GET", path: "/userprofile-service/userprofile/settings", kind: "exact" },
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
 */
export async function handleGarmin(request, cors, fetchImpl = fetch) {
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

  const fwd = {};
  const auth = request.headers.get("authorization");
  const accept = request.headers.get("accept");
  if (auth) fwd.authorization = auth;
  if (accept) fwd.accept = accept;

  let res;
  try {
    res = await fetchImpl(GARMIN_BASE_URL + upstream + url.search, {
      method: request.method,
      headers: fwd,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // Deliberately no details: they could echo the request.
    return plain("Garmin could not be reached.", 502, headers);
  }
  const out = { ...headers, "cache-control": "no-store" };
  const type = res.headers.get("content-type");
  if (type) out["content-type"] = type;
  // A redirect would point the browser somewhere we haven't vetted: report it as an error.
  const status = res.status >= 300 && res.status < 400 ? 502 : res.status;
  return new Response(status === 502 && res.status !== 502 ? null : res.body, { status, headers: out });
}

function plain(text, status, headers = {}) {
  return new Response(text, { status, headers: { "content-type": "text/plain", ...headers } });
}
