import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetJwksCache } from "../src/firebaseAuth.js";
import { INTERVALS_BASE_URL, handleIntervals, handleIntervalsKey, intervalsKeyName, intervalsRoute } from "../src/intervals.js";
import worker from "../src/index.js";
import { env as makeEnv, signToken, claims, jwksFetch, now } from "./helpers/firebase.js";

beforeEach(() => resetJwksCache());

const ORIGIN = "https://keithfykai.github.io";
const CORS = { "access-control-allow-origin": ORIGIN, vary: "Origin" };
const KEY = "4abcdefghijklmnopqrstuv0wxyz9";
const idToken = (sub = "user-1") => signToken({ claims: claims({ sub, user_id: sub }) });

/** An Intervals.icu stub: the key KEY is accepted, anything else is 401. */
function intervalsFetch(data = () => new Response("[]", { headers: { "content-type": "application/json" } })) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const auth = init.headers.authorization;
    if (auth !== `Basic ${btoa(`API_KEY:${KEY}`)}`) return new Response("unauthorized", { status: 401 });
    if (url === `${INTERVALS_BASE_URL}/api/v1/athlete/0`) return new Response(JSON.stringify({ id: "i12345", name: "Ann" }), { headers: { "content-type": "application/json" } });
    return data({ url, init });
  };
  fn.calls = calls;
  return fn;
}
const deps = (fetchImpl) => ({ fetchImpl, authFetch: jwksFetch(), now });
const keyReq = async (method, body, sub) => new Request("https://w.example/intervals-key", {
  method, headers: { origin: ORIGIN, authorization: `Firebase ${await idToken(sub)}`, "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const proxyReq = async (path, { method = "GET", body, sub } = {}) => new Request(`https://w.example/intervals${path}`, {
  method, headers: { origin: ORIGIN, authorization: `Firebase ${await idToken(sub)}` }, body,
});

test("the allow-list takes only the endpoints the app uses, with checked queries", () => {
  assert.ok(intervalsRoute("GET", "/api/v1/athlete/0", ""));
  assert.ok(intervalsRoute("GET", "/api/v1/athlete/0/activities", "?oldest=2026-11-01&newest=2026-12-20&fields=id,type,distance"));
  assert.ok(intervalsRoute("GET", "/api/v1/athlete/0/wellness", "?oldest=2026-11-01"));
  assert.ok(intervalsRoute("POST", "/api/v1/athlete/0/events/bulk", "?upsert=true&upsertOnUid=false&updatePlanApplied=false"));
  for (const [m, p, q] of [
    ["GET", "/api/v1/athlete/0/activities", ""], // oldest is needed
    ["GET", "/api/v1/athlete/0/activities", "?oldest=yesterday"],
    ["GET", "/api/v1/athlete/0/activities", "?oldest=2026-11-01&evil=1"],
    ["GET", "/api/v1/athlete/i999/activities", "?oldest=2026-11-01"], // someone else's athlete
    ["DELETE", "/api/v1/athlete/0", ""],
    ["GET", "/api/v1/athlete/0/../settings", ""],
    ["GET", "/api/v1/athlete/0%2Fsettings", ""],
    ["POST", "/api/v1/athlete/0/events/bulk", "?upsert=maybe"],
    ["GET", "/api/v1/activity/123/file", ""],
  ]) assert.equal(intervalsRoute(m, p, q), null, `${m} ${p}${q}`);
});

test("PUT checks the key with Intervals first, stores it encrypted, and never returns it", async () => {
  const env = makeEnv();
  const f = intervalsFetch();
  const bad = await handleIntervalsKey(await keyReq("PUT", { apiKey: "wrong-key" }), env, CORS, deps(f));
  assert.equal(bad.status, 422);
  assert.equal(await env.GARMIN_KV.get(intervalsKeyName("user-1")), null);
  const ok = await handleIntervalsKey(await keyReq("PUT", { apiKey: KEY }), env, CORS, deps(f));
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body, { connected: true, last4: KEY.slice(-4), athlete: { id: "i12345", name: "Ann" }, savedAt: now() });
  const stored = await env.GARMIN_KV.get(intervalsKeyName("user-1"));
  assert.ok(stored && !stored.includes(KEY), "stored encrypted");
  assert.equal(f.calls.at(-1).init.headers["user-agent"].startsWith("Cyclical/"), true);
  const get = await handleIntervalsKey(await keyReq("GET"), env, CORS, deps(f));
  assert.doesNotMatch(await get.text(), new RegExp(KEY));
  const del = await handleIntervalsKey(await keyReq("DELETE"), env, CORS, deps(f));
  assert.deepEqual(await del.json(), { connected: false });
  assert.equal(await env.GARMIN_KV.get(intervalsKeyName("user-1")), null);
});

test("the proxy needs sign-in and a stored key, uses the account's own key, and passes bodies through", async () => {
  const env = makeEnv();
  const f = intervalsFetch(({ url, init }) => new Response(JSON.stringify({ url, method: init.method, body: init.body ?? null }), { headers: { "content-type": "application/json" } }));
  const noAuth = await handleIntervals(new Request("https://w.example/intervals/api/v1/athlete/0", { headers: { origin: ORIGIN } }), env, CORS, deps(f));
  assert.equal(noAuth.status, 401);
  const noKey = await handleIntervals(await proxyReq("/api/v1/athlete/0/activities?oldest=2026-12-01"), env, CORS, deps(f));
  assert.equal(noKey.status, 404);
  assert.equal((await noKey.json()).error, "no_intervals_key");
  await handleIntervalsKey(await keyReq("PUT", { apiKey: KEY }), env, CORS, deps(f));
  const acts = await handleIntervals(await proxyReq("/api/v1/athlete/0/activities?oldest=2026-12-01"), env, CORS, deps(f));
  assert.equal(acts.status, 200);
  assert.equal((await acts.json()).url, `${INTERVALS_BASE_URL}/api/v1/athlete/0/activities?oldest=2026-12-01`);
  // Another account has no key here, so it can't use this one.
  const other = await handleIntervals(await proxyReq("/api/v1/athlete/0/activities?oldest=2026-12-01", { sub: "user-2" }), env, CORS, deps(f));
  assert.equal(other.status, 404);
  const events = [{ category: "WORKOUT", start_date_local: "2026-12-21T00:00:00", type: "Ride", name: "Sweet spot", external_id: "cyclical-2026-12-21-0" }];
  const post = await handleIntervals(await proxyReq("/api/v1/athlete/0/events/bulk?upsert=true&upsertOnUid=false&updatePlanApplied=false", { method: "POST", body: JSON.stringify(events) }), env, CORS, deps(f));
  assert.equal(post.status, 200);
  assert.deepEqual(JSON.parse((await post.json()).body), events);
  const notArray = await handleIntervals(await proxyReq("/api/v1/athlete/0/events/bulk?upsert=true", { method: "POST", body: "{}" }), env, CORS, deps(f));
  assert.equal(notArray.status, 400);
  const off = await handleIntervals(await proxyReq("/api/v1/athlete/0/settings"), env, CORS, deps(f));
  assert.equal(off.status, 404);
});

test("a key Intervals later rejects comes back as 422, and other origins get 403", async () => {
  const env = makeEnv();
  await handleIntervalsKey(await keyReq("PUT", { apiKey: KEY }), env, CORS, deps(intervalsFetch()));
  const revoked = async () => new Response("unauthorized", { status: 401 });
  const res = await handleIntervals(await proxyReq("/api/v1/athlete/0/wellness?oldest=2026-12-01"), env, CORS, deps(revoked));
  assert.equal(res.status, 422);
  assert.equal((await handleIntervals(await proxyReq("/api/v1/athlete/0"), env, null, deps(intervalsFetch()))).status, 403);
});

test("index.js routes /intervals-key and /intervals/*", async () => {
  const pre = await worker.fetch(new Request("https://w.example/intervals-key", { method: "OPTIONS", headers: { origin: ORIGIN } }), { ALLOWED_ORIGINS: ORIGIN });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("access-control-allow-headers"), /authorization/);
  const pre2 = await worker.fetch(new Request("https://w.example/intervals/api/v1/athlete/0/activities", { method: "OPTIONS", headers: { origin: ORIGIN } }), { ALLOWED_ORIGINS: ORIGIN });
  assert.equal(pre2.status, 204);
});
