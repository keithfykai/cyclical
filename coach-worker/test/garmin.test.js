import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedGarminPath, garminUpstreamPath, handleGarmin, safeGarminRedirect, GARMIN_TOKEN_PATH, GARMIN_BASE_URL } from "../src/garmin.js";

const CORS = { "access-control-allow-origin": "https://keithfykai.github.io", "access-control-allow-headers": "content-type", vary: "Origin" };

test("allow-list accepts exactly the endpoints the app uses", () => {
  assert.equal(isAllowedGarminPath("POST", GARMIN_TOKEN_PATH), true);
  assert.equal(isAllowedGarminPath("GET", "/activitylist-service/activities/search/activities"), true);
  assert.equal(isAllowedGarminPath("GET", "/metrics-service/metrics/maxmet/daily/2026-11-01/2026-11-28"), true);
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/2026-11-01/2026-11-28"), true);
  assert.equal(isAllowedGarminPath("GET", "/sleep-service/sleep/dailySleepSummariesByDate"), true);
  assert.equal(isAllowedGarminPath("GET", "/wellness-service/wellness/bodyBattery/reports/daily"), true);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/v2/dailysummaries"), true);
  assert.equal(isAllowedGarminPath("GET", "/biometric-service/heartRateZones/v2"), true);
  assert.equal(isAllowedGarminPath("GET", "/userprofile-service/userprofile/settings"), true);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/123456789"), true);
});

test("allow-list rejects other paths, methods and tricks", () => {
  // Wrong method.
  assert.equal(isAllowedGarminPath("GET", GARMIN_TOKEN_PATH), false);
  assert.equal(isAllowedGarminPath("POST", "/usersummary-service/v2/dailysummaries"), false);
  assert.equal(isAllowedGarminPath("DELETE", "/biometric-service/heartRateZones/v2"), false);
  // Not on the list (run_bro has these, the proxy doesn't).
  assert.equal(isAllowedGarminPath("GET", "/activity-service/activity/123"), false);
  // Activity downloads: one positive integer id, GET only.
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/0"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/-1"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/12a"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/1/2"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/activity/../123"), false);
  assert.equal(isAllowedGarminPath("POST", "/download-service/files/activity/123"), false);
  assert.equal(isAllowedGarminPath("GET", "/download-service/files/tcx/123"), false);
  // Daily stress and steps take two dates (allowed since the home page needs them).
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/stats/stress/daily/2026-11-01/2026-11-02"), true);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/stats/steps/daily/2026-11-01/2026-11-02"), true);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/stats/stress/daily/2026-11-01"), false);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/stats/hydration/daily/2026-11-01/2026-11-02"), false);
  // Raw prefix matches that aren't whole segments, or extra segments.
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/v2/dailysummariesX"), false);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/v2/dailysummaries/extra"), false);
  assert.equal(isAllowedGarminPath("GET", "/biometric-service/heartRateZones/v2/"), false);
  // Dated endpoints need exactly two ISO dates.
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily"), false);
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/2026-11-01"), false);
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/2026-11-01/2026-11-02/x"), false);
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/2026-11-01/latest"), false);
  // Traversal and encoding.
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/../../userprofile-service/x"), false);
  assert.equal(isAllowedGarminPath("GET", "/hrv-service/hrv/daily/%2e%2e/2026-11-02"), false);
  assert.equal(isAllowedGarminPath("GET", "//usersummary-service/v2/dailysummaries"), false);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service//v2/dailysummaries"), false);
  assert.equal(isAllowedGarminPath("GET", "/usersummary-service/./v2/dailysummaries"), false);
  assert.equal(isAllowedGarminPath("GET", ""), false);
  assert.equal(isAllowedGarminPath("GET", "/"), false);
  assert.equal(isAllowedGarminPath("GET", undefined), false);
});

test("garminUpstreamPath strips the /garmin prefix only", () => {
  assert.equal(garminUpstreamPath("/garmin/hrv-service/hrv/daily/a/b"), "/hrv-service/hrv/daily/a/b");
  assert.equal(garminUpstreamPath("/garmin"), null);
  assert.equal(garminUpstreamPath("/garminx/hrv"), null);
  assert.equal(garminUpstreamPath("/chat"), null);
});

function stubFetch(response) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return response; };
  fn.calls = calls;
  return fn;
}

test("the old passthrough is retired: a Garmin token, key or no auth gets 401 and Garmin is never called", async () => {
  const f = stubFetch(new Response("[]"));
  for (const authorization of ["Bearer garmin-token", "ApiKey gk_live_x", undefined]) {
    const headers = authorization ? { authorization } : {};
    const res = await handleGarmin(new Request("https://w.example/garmin/biometric-service/heartRateZones/v2", { headers }), CORS, f);
    assert.equal(res.status, 401, String(authorization));
    const post = await handleGarmin(new Request(`https://w.example/garmin${GARMIN_TOKEN_PATH}`, { method: "POST", headers }), CORS, f);
    assert.equal(post.status, 401);
  }
  assert.equal(f.calls.length, 0);
});

test("rejects unlisted paths with 404 and never calls Garmin", async () => {
  const f = stubFetch(new Response("nope"));
  for (const [method, path] of [["GET", "/garmin/activity-service/activity/1"], ["GET", GARMIN_TOKEN_PATH], ["GET", "/garmin"], ["POST", "/garmin/usersummary-service/v2/dailysummaries"]]) {
    const p = path.startsWith("/garmin") ? path : `/garmin${path}`;
    const res = await handleGarmin(new Request(`https://w.example${p}`, { method, headers: { authorization: "Bearer t" } }), CORS, f);
    assert.equal(res.status, 404, `${method} ${p}`);
  }
  assert.equal(f.calls.length, 0);
});

test("disallowed origins get 403", async () => {
  const f = stubFetch(new Response("[]"));
  const res = await handleGarmin(new Request("https://w.example/garmin/biometric-service/heartRateZones/v2"), null, f);
  assert.equal(res.status, 403);
  assert.equal(f.calls.length, 0);
});

test("preflight allows the Authorization header for listed paths only", async () => {
  const ok = await handleGarmin(new Request("https://w.example/garmin/biometric-service/heartRateZones/v2", { method: "OPTIONS" }), CORS);
  assert.equal(ok.status, 204);
  assert.match(ok.headers.get("access-control-allow-headers"), /authorization/);
  const bad = await handleGarmin(new Request("https://w.example/garmin/activity-service/activity/1", { method: "OPTIONS" }), CORS);
  assert.equal(bad.status, 404);
});

test("safeGarminRedirect only allows https on garmin.com", () => {
  const base = `${GARMIN_BASE_URL}/download-service/files/activity/1`;
  assert.equal(safeGarminRedirect("https://garmin.com/x", base), "https://garmin.com/x");
  assert.equal(safeGarminRedirect("/other/path", base), `${GARMIN_BASE_URL}/other/path`);
  assert.equal(safeGarminRedirect("http://files.garmin.com/x", base), null);
  assert.equal(safeGarminRedirect("https://garmin.com.evil.example/x", base), null);
  assert.equal(safeGarminRedirect("https://evilgarmin.com/x", base), null);
  assert.equal(safeGarminRedirect("https://user:pw@files.garmin.com/x", base), null);
  assert.equal(safeGarminRedirect(null, base), null);
});
