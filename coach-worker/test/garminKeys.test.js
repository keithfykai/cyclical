import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetJwksCache } from "../src/firebaseAuth.js";
import { handleGarmin, GARMIN_BASE_URL, GARMIN_TOKEN_PATH } from "../src/garmin.js";
import {
  handleGarminKey, encryptString, decryptString, keyRecordName, tokenRecordName, tokenTtl, MAX_KEY_CHARS,
} from "../src/garminKeys.js";
import worker from "../src/index.js";
import { NOW, now, SECRET, env as makeEnv, signToken, claims, jwksFetch, garminJwt, memoryKV } from "./helpers/firebase.js";

beforeEach(() => resetJwksCache());

const ORIGIN = "https://keithfykai.github.io";
const CORS = { "access-control-allow-origin": ORIGIN, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "Origin" };
const API_KEY = "gk_live_ABCDEF0123456789_3f9a";
const TOKEN_URL = GARMIN_BASE_URL + GARMIN_TOKEN_PATH;
const DATA_PATH = "/usersummary-service/v2/dailysummaries";

/**
 * A Garmin stub: the token endpoint answers `tokenStatus` (minting garminJwt(...) tokens tagged
 * t1, t2, ...); data endpoints answer from `data` (a function of the call) or 200 "[]".
 */
function garminFetch({ tokenStatus = 200, exp = NOW + 24 * 3600, data } = {}) {
  const calls = [];
  let minted = 0;
  const fn = async (url, init) => {
    calls.push({ url, init });
    if (url === TOKEN_URL) {
      if (tokenStatus !== 200) return new Response("denied", { status: tokenStatus });
      minted++;
      return new Response(garminJwt(exp, `t${minted}`), { status: 200 });
    }
    return data ? data({ url, init }) : new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  };
  fn.calls = calls;
  fn.tokenCalls = () => calls.filter((c) => c.url === TOKEN_URL);
  fn.dataCalls = () => calls.filter((c) => c.url !== TOKEN_URL);
  return fn;
}

async function idToken(sub = "user-1") {
  return signToken({ claims: claims({ sub, user_id: sub }) });
}

function keyRequest(method, token, body) {
  const headers = { origin: ORIGIN };
  if (token) headers.authorization = `Firebase ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request("https://w.example/garmin-key", { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
}

function proxyRequest(token, path = DATA_PATH + "?startDate=2026-12-01&endDate=2026-12-07", extra = {}) {
  return new Request(`https://w.example/garmin${path}`, { headers: { authorization: `Firebase ${token}`, accept: "application/json", ...extra } });
}

const deps = (fetchImpl) => ({ fetchImpl, authFetch: jwksFetch(), now });
const keyCall = (req, env, fetchImpl = garminFetch()) => handleGarminKey(req, env, CORS, deps(fetchImpl));
const proxyCall = (req, env, fetchImpl) => handleGarmin(req, CORS, fetchImpl, env, { authFetch: jwksFetch(), now });

/** Everything the stub saw, as one string, to search for tokens that must not be there. */
const seen = (f) => JSON.stringify(f.calls.map((c) => ({ url: c.url, method: c.init && c.init.method, headers: c.init && c.init.headers })));

async function saveKey(env, uid = "user-1") {
  const res = await keyCall(keyRequest("PUT", await idToken(uid), { apiKey: API_KEY }), env);
  assert.equal(res.status, 200);
}

// ─── Encryption ──────────────────────────────────────────────────────────────

test("encrypt/decrypt round trip with a random IV", async () => {
  const a = await encryptString(SECRET, API_KEY, "user-1");
  const b = await encryptString(SECRET, API_KEY, "user-1");
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
  assert.equal(Buffer.from(a.iv, "base64").length, 12);
  assert.doesNotMatch(a.ct, /3f9a/);
  assert.equal(await decryptString(SECRET, a, "user-1"), API_KEY);
});

test("decrypt fails with another AAD, tampered data or another secret", async () => {
  const sealed = await encryptString(SECRET, API_KEY, "user-1");
  await assert.rejects(decryptString(SECRET, sealed, "user-2"));
  await assert.rejects(decryptString(SECRET, sealed, "user-1:token"));
  const ct = Buffer.from(sealed.ct, "base64");
  ct[0] ^= 1;
  await assert.rejects(decryptString(SECRET, { iv: sealed.iv, ct: ct.toString("base64") }, "user-1"));
  const iv = Buffer.from(sealed.iv, "base64");
  iv[0] ^= 1;
  await assert.rejects(decryptString(SECRET, { iv: iv.toString("base64"), ct: sealed.ct }, "user-1"));
  const other = Buffer.from(new Uint8Array(32).fill(9)).toString("base64");
  await assert.rejects(decryptString(other, sealed, "user-1"));
});

test("token TTL is exp - now - 3600 with a 60 s floor", () => {
  assert.equal(tokenTtl(NOW + 86400, NOW), 86400 - 3600);
  assert.equal(tokenTtl(NOW + 3000, NOW), 60);
  assert.equal(tokenTtl(NOW - 10, NOW), 60);
});

// ─── /garmin-key ─────────────────────────────────────────────────────────────

test("PUT exchanges the key with Garmin first, then stores it encrypted", async () => {
  const env = makeEnv();
  const g = garminFetch();
  const res = await keyCall(keyRequest("PUT", await idToken(), { apiKey: `  ${API_KEY}\n` }), env, g);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { connected: true, last4: "3f9a", savedAt: now() });
  assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(res.headers.get("cache-control"), "no-store");
  // Garmin saw the key exactly once, on the token endpoint.
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].url, TOKEN_URL);
  assert.equal(g.calls[0].init.method, "POST");
  assert.equal(g.calls[0].init.headers.authorization, `ApiKey ${API_KEY}`);
  // Stored encrypted, AAD = uid, never in plaintext.
  const rec = JSON.parse(env.GARMIN_KV.map.get(keyRecordName("user-1")).value);
  assert.deepEqual(Object.keys(rec).sort(), ["ct", "iv", "last4", "savedAt", "v"]);
  assert.equal(rec.v, 1);
  assert.equal(await decryptString(SECRET, rec, "user-1"), API_KEY);
  for (const { value } of env.GARMIN_KV.map.values()) assert.ok(!value.includes(API_KEY));
  // The minted token is cached, encrypted with AAD uid:token and a TTL of exp - now - 3600.
  const tokPut = env.GARMIN_KV.puts.find((p) => p.key === tokenRecordName("user-1"));
  assert.equal(tokPut.opts.expirationTtl, 24 * 3600 - 3600);
  const tok = JSON.parse(tokPut.value);
  assert.equal(await decryptString(SECRET, tok, "user-1:token"), garminJwt(NOW + 24 * 3600, "t1"));
  await assert.rejects(decryptString(SECRET, tok, "user-1"));
  // Every key it writes is prefixed garmin:.
  for (const k of env.GARMIN_KV.map.keys()) assert.match(k, /^garmin:/);
});

test("PUT returns 422 and stores nothing when Garmin rejects the key", async () => {
  for (const tokenStatus of [401, 403]) {
    const env = makeEnv();
    const res = await keyCall(keyRequest("PUT", await idToken(), { apiKey: API_KEY }), env, garminFetch({ tokenStatus }));
    assert.equal(res.status, 422);
    const text = await res.text();
    assert.ok(JSON.parse(text).error);
    assert.doesNotMatch(text, /3f9a|ABCDEF/);
    assert.equal(env.GARMIN_KV.map.size, 0);
  }
  // Garmin down: 502, still nothing stored.
  const env = makeEnv();
  const res = await keyCall(keyRequest("PUT", await idToken(), { apiKey: API_KEY }), env, garminFetch({ tokenStatus: 500 }));
  assert.equal(res.status, 502);
  assert.equal(env.GARMIN_KV.map.size, 0);
});

test("PUT returns 400 for a missing, empty, oversized or malformed key", async () => {
  const env = makeEnv();
  const g = garminFetch();
  for (const body of [{}, { apiKey: "" }, { apiKey: "   " }, { apiKey: 42 }, { apiKey: "x".repeat(MAX_KEY_CHARS + 1) }, "not json", { apiKey: "has space" }]) {
    const res = await keyCall(keyRequest("PUT", await idToken(), body), env, g);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 40));
    assert.ok((await res.json()).error);
  }
  const atMax = await keyCall(keyRequest("PUT", await idToken(), { apiKey: "k".repeat(MAX_KEY_CHARS) }), env, g);
  assert.equal(atMax.status, 200);
  assert.equal(g.tokenCalls().length, 1);
});

test("GET reports the status and never returns the key", async () => {
  const env = makeEnv();
  const empty = await keyCall(keyRequest("GET", await idToken()), env);
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { connected: false });
  await saveKey(env);
  const res = await keyCall(keyRequest("GET", await idToken()), env);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { connected: true, last4: "3f9a", savedAt: now() });
  assert.ok(!text.includes(API_KEY));
  assert.doesNotMatch(text, /"(iv|ct)"/);
  // Accounts are separate.
  const other = await keyCall(keyRequest("GET", await idToken("user-2")), env);
  assert.deepEqual(await other.json(), { connected: false });
});

test("DELETE removes the key and the cached token", async () => {
  const env = makeEnv();
  await saveKey(env);
  await saveKey(env, "user-2");
  assert.ok(env.GARMIN_KV.map.has(keyRecordName("user-1")));
  assert.ok(env.GARMIN_KV.map.has(tokenRecordName("user-1")));
  const res = await keyCall(keyRequest("DELETE", await idToken()), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { connected: false });
  assert.equal(env.GARMIN_KV.map.has(keyRecordName("user-1")), false);
  assert.equal(env.GARMIN_KV.map.has(tokenRecordName("user-1")), false);
  // Another account's key is untouched.
  assert.ok(env.GARMIN_KV.map.has(keyRecordName("user-2")));
});

test("/garmin-key needs a valid Firebase token", async () => {
  const env = makeEnv();
  const g = garminFetch();
  const expired = await signToken({ claims: claims({ exp: NOW - 5 }) });
  const cases = [
    new Request("https://w.example/garmin-key", { headers: { origin: ORIGIN } }),
    new Request("https://w.example/garmin-key", { headers: { authorization: "Bearer abc" } }),
    new Request("https://w.example/garmin-key", { headers: { authorization: "Firebase" } }),
    keyRequest("GET", expired),
    keyRequest("PUT", expired, { apiKey: API_KEY }),
    keyRequest("DELETE", "nope.nope.nope"),
  ];
  for (const req of cases) {
    const res = await keyCall(req, env, g);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "invalid_token");
  }
  assert.equal(g.calls.length, 0);
  assert.equal(env.GARMIN_KV.map.size, 0);
});

test("/garmin-key is 503 without the secret or the KV binding, and never stores plaintext", async () => {
  const token = await idToken();
  for (const overrides of [{ GARMIN_KEY_SECRET: undefined }, { GARMIN_KEY_SECRET: "" }, { GARMIN_KEY_SECRET: Buffer.from("short").toString("base64") }, { GARMIN_KEY_SECRET: "not base64!!" }, { GARMIN_KV: undefined }]) {
    const env = makeEnv(overrides);
    const g = garminFetch();
    for (const method of ["GET", "PUT", "DELETE"]) {
      const res = await keyCall(keyRequest(method, token, method === "PUT" ? { apiKey: API_KEY } : undefined), env, g);
      assert.equal(res.status, 503, `${method} ${JSON.stringify(overrides)}`);
    }
    assert.equal(g.calls.length, 0);
    if (env.GARMIN_KV) assert.equal(env.GARMIN_KV.map.size, 0);
  }
});

test("PUT is rate limited per uid (429), GET and DELETE are not", async () => {
  const seenKeys = [];
  const limiter = { async limit({ key }) { seenKeys.push(key); return { success: false }; } };
  const env = makeEnv({ GARMIN_LIMITER: limiter });
  const g = garminFetch();
  const put = await keyCall(keyRequest("PUT", await idToken(), { apiKey: API_KEY }), env, g);
  assert.equal(put.status, 429);
  assert.equal((await put.json()).error, "rate_limited");
  assert.equal(g.calls.length, 0);
  assert.equal(env.GARMIN_KV.map.size, 0);
  assert.deepEqual(seenKeys, ["user-1"]);
  assert.equal((await keyCall(keyRequest("GET", await idToken()), env, g)).status, 200);
  assert.equal((await keyCall(keyRequest("DELETE", await idToken()), env, g)).status, 200);
  assert.deepEqual(seenKeys, ["user-1"]);
});

test("/garmin-key CORS: preflight allows GET, PUT, DELETE and Authorization; other origins get 403", async () => {
  const env = makeEnv();
  const pre = await handleGarminKey(new Request("https://w.example/garmin-key", { method: "OPTIONS" }), env, CORS);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("access-control-allow-methods"), /GET/);
  assert.match(pre.headers.get("access-control-allow-methods"), /PUT/);
  assert.match(pre.headers.get("access-control-allow-methods"), /DELETE/);
  assert.match(pre.headers.get("access-control-allow-headers"), /authorization/);
  assert.match(pre.headers.get("access-control-allow-headers"), /content-type/);
  const bad = await handleGarminKey(keyRequest("GET", await idToken()), env, null);
  assert.equal(bad.status, 403);
  const post = await keyCall(keyRequest("POST", await idToken(), { apiKey: API_KEY }), env);
  assert.equal(post.status, 405);
});

test("index.js routes /garmin-key, including its preflight", async () => {
  const env = { ...makeEnv(), ALLOWED_ORIGINS: ORIGIN };
  const pre = await worker.fetch(new Request("https://w.example/garmin-key", {
    method: "OPTIONS",
    headers: { origin: ORIGIN, "access-control-request-method": "PUT", "access-control-request-headers": "authorization, content-type" },
  }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(pre.headers.get("access-control-allow-methods"), /PUT/);
  assert.match(pre.headers.get("access-control-allow-methods"), /DELETE/);
  assert.match(pre.headers.get("access-control-allow-headers"), /authorization/);
  const evil = await worker.fetch(new Request("https://w.example/garmin-key", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), env);
  assert.equal(evil.status, 403);
  // No token: handled by /garmin-key (JSON 401), not the generic 404.
  const res = await worker.fetch(new Request("https://w.example/garmin-key", { headers: { origin: ORIGIN } }), env);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "invalid_token");
});

// ─── /garmin proxy, stored-key mode ─────────────────────────────────────────

test("proxy forwards with the Garmin bearer token and never the Firebase token", async () => {
  const env = makeEnv();
  await saveKey(env);
  const fb = await idToken();
  const g = garminFetch();
  const res = await proxyCall(proxyRequest(fb, undefined, { cookie: "x=y" }), env, g);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "[]");
  assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
  // The token from saveKey was cached, so no new exchange.
  assert.equal(g.tokenCalls().length, 0);
  const [call] = g.dataCalls();
  assert.equal(call.url, `${GARMIN_BASE_URL}${DATA_PATH}?startDate=2026-12-01&endDate=2026-12-07`);
  assert.deepEqual(call.init.headers, { authorization: `Bearer ${garminJwt(NOW + 24 * 3600, "t1")}`, accept: "application/json" });
  assert.equal(call.init.method, "GET");
  const all = seen(g);
  assert.ok(!all.includes(fb), "the Firebase token never goes upstream");
  assert.ok(!all.includes(fb.split(".")[2]));
  assert.doesNotMatch(all, /Firebase/);
});

test("proxy reuses the cached token and mints a new one when the cache is near expiry", async () => {
  const env = makeEnv();
  await saveKey(env);
  const fb = await idToken();
  const g = garminFetch();
  for (let i = 0; i < 3; i++) assert.equal((await proxyCall(proxyRequest(fb), env, g)).status, 200);
  assert.equal(g.tokenCalls().length, 0);
  assert.equal(g.dataCalls().length, 3);
  // A cached token with less than an hour left is replaced.
  const sealed = await encryptString(SECRET, garminJwt(NOW + 1800, "old"), "user-1:token");
  await env.GARMIN_KV.put(tokenRecordName("user-1"), JSON.stringify({ v: 1, ...sealed, exp: NOW + 1800 }), { expirationTtl: 60 });
  const g2 = garminFetch();
  assert.equal((await proxyCall(proxyRequest(fb), env, g2)).status, 200);
  assert.equal(g2.tokenCalls().length, 1);
  assert.equal(g2.tokenCalls()[0].init.headers.authorization, `ApiKey ${API_KEY}`);
  assert.equal(g2.dataCalls()[0].init.headers.authorization, `Bearer ${garminJwt(NOW + 24 * 3600, "t1")}`);
});

test("proxy mints a token when none is cached and stores it with the TTL", async () => {
  const env = makeEnv();
  await saveKey(env);
  env.GARMIN_KV.map.delete(tokenRecordName("user-1"));
  env.GARMIN_KV.puts.length = 0;
  const g = garminFetch({ exp: NOW + 5000 });
  assert.equal((await proxyCall(proxyRequest(await idToken()), env, g)).status, 200);
  assert.equal(g.tokenCalls().length, 1);
  const put = env.GARMIN_KV.puts.find((p) => p.key === tokenRecordName("user-1"));
  assert.equal(put.opts.expirationTtl, 5000 - 3600);
});

test("proxy re-mints once when Garmin returns 401 for a cached token", async () => {
  const env = makeEnv();
  await saveKey(env);
  const fb = await idToken();
  // The cache holds "t1" (from saveKey); Garmin now refuses it and accepts a fresh one.
  const refused = garminJwt(NOW + 24 * 3600, "t1");
  const sealed = await encryptString(SECRET, refused, "user-1:token");
  await env.GARMIN_KV.put(tokenRecordName("user-1"), JSON.stringify({ v: 1, ...sealed, exp: NOW + 24 * 3600 }));
  const g2 = garminFetch({ data: ({ init }) => init.headers.authorization === `Bearer ${refused}` ? new Response("no", { status: 401 }) : new Response("[1]", { status: 200 }) });
  // Bump the stub's mint counter so the fresh token differs from the refused one.
  await g2(TOKEN_URL, {});
  g2.calls.length = 0;
  const res = await proxyCall(proxyRequest(fb), env, g2);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "[1]");
  assert.equal(g2.tokenCalls().length, 1);
  assert.equal(g2.dataCalls().length, 2);
  const fresh = garminJwt(NOW + 24 * 3600, "t2");
  assert.equal(g2.dataCalls()[1].init.headers.authorization, `Bearer ${fresh}`);
  // The cache now holds the fresh token.
  const rec = JSON.parse(env.GARMIN_KV.map.get(tokenRecordName("user-1")).value);
  assert.equal(await decryptString(SECRET, rec, "user-1:token"), fresh);
});

test("proxy does not loop: a 401 for a freshly minted token goes back to the app", async () => {
  const env = makeEnv();
  await saveKey(env);
  env.GARMIN_KV.map.delete(tokenRecordName("user-1"));
  const g = garminFetch({ data: () => new Response("no", { status: 401 }) });
  const res = await proxyCall(proxyRequest(await idToken()), env, g);
  assert.equal(res.status, 401);
  assert.equal(g.tokenCalls().length, 1);
  assert.equal(g.dataCalls().length, 1);
  // Also a cached token refused twice: one re-mint only.
  const g2 = garminFetch({ data: () => new Response("no", { status: 401 }) });
  const res2 = await proxyCall(proxyRequest(await idToken()), env, g2);
  assert.equal(res2.status, 401);
  assert.equal(g2.tokenCalls().length, 1);
  assert.equal(g2.dataCalls().length, 2);
});

test("proxy returns 404 no_garmin_key when nothing is stored", async () => {
  const env = makeEnv();
  const g = garminFetch();
  const res = await proxyCall(proxyRequest(await idToken()), env, g);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "no_garmin_key" });
  assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(g.calls.length, 0);
});

test("proxy ignores a cached token once the key is gone (token re-cached after DELETE)", async () => {
  const env = makeEnv();
  await saveKey(env);
  // A request that was minting while DELETE ran re-caches a token after the key is removed.
  const leftover = env.GARMIN_KV.map.get(tokenRecordName("user-1")).value;
  assert.equal((await keyCall(keyRequest("DELETE", await idToken()), env)).status, 200);
  await env.GARMIN_KV.put(tokenRecordName("user-1"), leftover);
  const g = garminFetch();
  const res = await proxyCall(proxyRequest(await idToken()), env, g);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "no_garmin_key" });
  assert.equal(g.calls.length, 0);
});

test("proxy returns 422 when Garmin rejects the stored key", async () => {
  const env = makeEnv();
  await saveKey(env);
  env.GARMIN_KV.map.delete(tokenRecordName("user-1"));
  const g = garminFetch({ tokenStatus: 401 });
  const res = await proxyCall(proxyRequest(await idToken()), env, g);
  assert.equal(res.status, 422);
  assert.equal(g.dataCalls().length, 0);
});

test("proxy is 401 for bad Firebase tokens and never calls Garmin", async () => {
  const env = makeEnv();
  await saveKey(env);
  const g = garminFetch();
  for (const auth of ["Firebase", "Firebase x.y.z", `Firebase ${await signToken({ claims: claims({ aud: "other" }) })}`]) {
    const req = new Request(`https://w.example/garmin${DATA_PATH}`, { headers: { authorization: auth } });
    const res = await proxyCall(req, env, g);
    assert.equal(res.status, 401, auth.slice(0, 20));
    assert.equal((await res.json()).error, "invalid_token");
  }
  assert.equal(g.calls.length, 0);
});

test("proxy is 503 without the secret or the KV binding (or without env at all)", async () => {
  const fb = await idToken();
  const g = garminFetch();
  for (const env of [makeEnv({ GARMIN_KEY_SECRET: undefined }), makeEnv({ GARMIN_KV: undefined }), undefined]) {
    const res = await proxyCall(proxyRequest(fb), env, g);
    assert.equal(res.status, 503);
  }
  const res = await handleGarmin(proxyRequest(fb), CORS, g);
  assert.equal(res.status, 503);
  assert.equal(g.calls.length, 0);
});

test("proxy is rate limited per uid (429)", async () => {
  const env = makeEnv();
  await saveKey(env);
  const keys = [];
  let allow = 1;
  env.GARMIN_LIMITER = { async limit({ key }) { keys.push(key); return { success: allow-- > 0 }; } };
  const g = garminFetch();
  const fb = await idToken();
  assert.equal((await proxyCall(proxyRequest(fb), env, g)).status, 200);
  const res = await proxyCall(proxyRequest(fb), env, g);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, "rate_limited");
  assert.deepEqual(keys, ["user-1", "user-1"]);
  assert.equal(g.dataCalls().length, 1);
});

test("proxy refuses the token exchange path in Firebase mode (the browser never gets a Garmin token)", async () => {
  const env = makeEnv();
  await saveKey(env);
  const g = garminFetch();
  const req = new Request(`https://w.example/garmin${GARMIN_TOKEN_PATH}`, { method: "POST", headers: { authorization: `Firebase ${await idToken()}` } });
  const res = await proxyCall(req, env, g);
  assert.equal(res.status, 404);
  assert.doesNotMatch(await res.text(), /eyJ/);
  assert.equal(g.calls.length, 0);
});

test("proxy keeps the allow-list and redirect rules in Firebase mode", async () => {
  const env = makeEnv();
  await saveKey(env);
  const fb = await idToken();
  const g = garminFetch();
  const off = await proxyCall(proxyRequest(fb, "/activity-service/activity/1"), env, g);
  assert.equal(off.status, 404);
  assert.equal(g.calls.length, 0);
  // Activity download: one redirect on garmin.com, without the bearer token.
  let n = 0;
  const dl = garminFetch({
    data: () => (n++ === 0
      ? new Response(null, { status: 302, headers: { location: "https://files.garmin.com/a/42.zip?sig=x" } })
      : new Response(new Uint8Array([1, 2]), { status: 200, headers: { "content-type": "application/zip" } })),
  });
  const res = await proxyCall(proxyRequest(fb, "/download-service/files/activity/42", { accept: "application/zip" }), env, dl);
  assert.equal(res.status, 200);
  assert.equal(dl.dataCalls()[1].url, "https://files.garmin.com/a/42.zip?sig=x");
  assert.deepEqual(dl.dataCalls()[1].init.headers, { accept: "application/zip" });
  // A redirect off garmin.com is a 502 with no location.
  const evil = garminFetch({ data: () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) });
  const r2 = await proxyCall(proxyRequest(fb), env, evil);
  assert.equal(r2.status, 502);
  assert.equal(r2.headers.get("location"), null);
});

test("errors and logs never contain the key or tokens", async () => {
  const logged = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => logged.push(a.map(String).join(" "));
  try {
    const env = makeEnv();
    const fb = await idToken();
    const boom = async () => { throw new Error(`ApiKey ${API_KEY} Bearer secret`); };
    const r1 = await keyCall(keyRequest("PUT", fb, { apiKey: API_KEY }), env, boom);
    assert.equal(r1.status, 502);
    assert.doesNotMatch(await r1.text(), /3f9a|ABCDEF|secret/);
    await saveKey(env);
    env.GARMIN_KV.map.delete(tokenRecordName("user-1"));
    const r2 = await proxyCall(proxyRequest(fb), env, boom);
    assert.equal(r2.status, 502);
    assert.doesNotMatch(await r2.text(), /3f9a|ABCDEF|secret/);
    const kv = memoryKV();
    kv.get = async () => { throw new Error(`kv down ${API_KEY}`); };
    const r3 = await keyCall(keyRequest("GET", fb), makeEnv({ GARMIN_KV: kv }));
    assert.equal(r3.status, 500);
    assert.doesNotMatch(await r3.text(), /3f9a|ABCDEF/);
  } finally {
    Object.assign(console, orig);
  }
  assert.deepEqual(logged, []);
});
