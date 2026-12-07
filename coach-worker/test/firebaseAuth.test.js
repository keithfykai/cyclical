import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyIdToken, resetJwksCache, emulatorBypass, firebaseTokenFromHeader, isFirebaseAuth, AuthError } from "../src/firebaseAuth.js";
import { PROJECT, NOW, now, KEY, OTHER_KEY, claims, signToken, rawToken, jwksFetch } from "./helpers/firebase.js";

beforeEach(() => resetJwksCache());

const ENV = { FIREBASE_PROJECT_ID: PROJECT };
const verify = (token, env = ENV, fetchImpl = jwksFetch()) => verifyIdToken(token, env, { fetchImpl, now });

async function rejects(promise, status = 401) {
  await assert.rejects(promise, (err) => err instanceof AuthError && err.status === status);
}

test("accepts a valid RS256 token and returns its sub as uid", async () => {
  const { uid, claims: c } = await verify(await signToken());
  assert.equal(uid, "user-1");
  assert.equal(c.aud, PROJECT);
});

test("caches Google's keys per max-age and refetches after it", async () => {
  const f = jwksFetch();
  const token = await signToken({ claims: claims({ exp: NOW + 30_000 }) });
  await verifyIdToken(token, ENV, { fetchImpl: f, now });
  await verifyIdToken(token, ENV, { fetchImpl: f, now: () => now() + 21_599_000 });
  assert.equal(f.calls, 1);
  // Past max-age (6 h) the keys are fetched again (the token is re-signed to stay unexpired).
  const later = now() + 21_601_000;
  const t2 = await signToken({ claims: claims({ iat: Math.floor(later / 1000) - 10, exp: Math.floor(later / 1000) + 600 }) });
  await verifyIdToken(t2, ENV, { fetchImpl: f, now: () => later });
  assert.equal(f.calls, 2);
});

test("rejects a bad signature", async () => {
  await rejects(verify(await signToken({ key: OTHER_KEY })));
  // A valid signature over different claims.
  const good = await signToken();
  const forged = await signToken({ claims: claims({ sub: "someone-else" }) });
  const [h, p] = forged.split(".");
  await rejects(verify(`${h}.${p}.${good.split(".")[2]}`));
});

test("rejects alg none without the emulator bypass", async () => {
  await rejects(verify(rawToken({ alg: "none", typ: "JWT" }, claims())));
});

test("rejects HS256 and other algorithms", async () => {
  await rejects(verify(rawToken({ alg: "HS256", typ: "JWT", kid: "kid-1" }, claims(), "c2ln")));
  await rejects(verify(rawToken({ alg: "RS512", typ: "JWT", kid: "kid-1" }, claims(), "c2ln")));
  await rejects(verify(rawToken({ typ: "JWT" }, claims(), "c2ln")));
});

test("rejects the wrong audience and issuer", async () => {
  await rejects(verify(await signToken({ claims: claims({ aud: "other-project" }) })));
  await rejects(verify(await signToken({ claims: claims({ iss: "https://securetoken.google.com/other-project" }) })));
  await rejects(verify(await signToken({ claims: claims({ iss: "https://evil.example/" + PROJECT }) })));
});

test("rejects expired tokens and future iat / auth_time beyond 300 s", async () => {
  await rejects(verify(await signToken({ claims: claims({ exp: NOW - 1 }) })));
  await rejects(verify(await signToken({ claims: claims({ exp: NOW }) })));
  await rejects(verify(await signToken({ claims: claims({ iat: NOW + 301 }) })));
  await rejects(verify(await signToken({ claims: claims({ auth_time: NOW + 301 }) })));
  // Within the skew is fine.
  await verify(await signToken({ claims: claims({ iat: NOW + 299, auth_time: NOW + 299 }) }));
});

test("rejects a missing, empty or overlong sub", async () => {
  const { sub, ...noSub } = claims();
  assert.ok(sub);
  await rejects(verify(await signToken({ claims: noSub })));
  await rejects(verify(await signToken({ claims: claims({ sub: "" }) })));
  await rejects(verify(await signToken({ claims: claims({ sub: 42 }) })));
  await rejects(verify(await signToken({ claims: claims({ sub: "x".repeat(129) }) })));
  await verify(await signToken({ claims: claims({ sub: "x".repeat(128) }) }));
});

test("rejects an unknown kid", async () => {
  const f = jwksFetch();
  await rejects(verifyIdToken(await signToken({ header: { kid: "kid-unknown" } }), ENV, { fetchImpl: f, now }));
  await rejects(verifyIdToken(await signToken({ header: { kid: undefined } }), ENV, { fetchImpl: f, now }));
});

test("rejects malformed tokens", async () => {
  for (const t of ["", "a.b", "a.b.c.d", "!!.??.x", "x".repeat(5000)]) await rejects(verify(t));
});

test("503 when the project isn't configured or Google's keys can't be fetched", async () => {
  await rejects(verify(await signToken(), {}), 503);
  const down = async () => { throw new Error("offline"); };
  await rejects(verify(await signToken(), ENV, down), 503);
  const bad = async () => new Response("no", { status: 500 });
  await rejects(verify(await signToken(), ENV, bad), 503);
});

test("emulator bypass needs both FIREBASE_AUTH_EMULATOR=1 and a demo- project", async () => {
  const demo = "demo-cyclical";
  const unsigned = (project) => rawToken({ alg: "none", typ: "JWT" }, claims({ aud: project, iss: `https://securetoken.google.com/${project}` }));
  const both = { FIREBASE_PROJECT_ID: demo, FIREBASE_AUTH_EMULATOR: "1" };
  assert.equal(emulatorBypass(both), true);
  assert.equal((await verify(unsigned(demo), both)).uid, "user-1");
  // Same claim checks still apply.
  await rejects(verify(rawToken({ alg: "none" }, claims({ aud: demo, iss: `https://securetoken.google.com/${demo}`, exp: NOW - 1 })), both));
  await rejects(verify(rawToken({ alg: "none" }, claims({ aud: "demo-other", iss: `https://securetoken.google.com/${demo}` })), both));
  // Flag without a demo- project, or a demo- project without the flag: off.
  await rejects(verify(unsigned(PROJECT), { FIREBASE_PROJECT_ID: PROJECT, FIREBASE_AUTH_EMULATOR: "1" }));
  await rejects(verify(unsigned(demo), { FIREBASE_PROJECT_ID: demo }));
  await rejects(verify(unsigned(demo), { FIREBASE_PROJECT_ID: demo, FIREBASE_AUTH_EMULATOR: "true" }));
});

test("the emulator bypass is off with wrangler.toml's shipped vars", async () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const vars = {};
  const block = /^\[vars\]\s*\n([\s\S]*?)(?=^\[)/m.exec(toml);
  assert.ok(block, "wrangler.toml has a [vars] block");
  for (const line of block[1].split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"/.exec(line);
    if (m) vars[m[1]] = m[2];
  }
  assert.equal(vars.FIREBASE_PROJECT_ID, "cyclical-85940");
  assert.equal("FIREBASE_AUTH_EMULATOR" in vars, false);
  assert.doesNotMatch(toml, /^\s*FIREBASE_AUTH_EMULATOR\s*=/m);
  assert.equal(emulatorBypass(vars), false);
  await rejects(verify(rawToken({ alg: "none", typ: "JWT" }, claims()), vars));
  // Even with the flag added, the real project keeps it off.
  await rejects(verify(rawToken({ alg: "none", typ: "JWT" }, claims()), { ...vars, FIREBASE_AUTH_EMULATOR: "1" }));
  // And a real signed token still works with those vars.
  assert.equal((await verify(await signToken(), vars)).uid, "user-1");
});

test("header parsing", () => {
  assert.equal(firebaseTokenFromHeader("Firebase abc.def.ghi"), "abc.def.ghi");
  assert.equal(firebaseTokenFromHeader("firebase abc"), "abc");
  assert.equal(firebaseTokenFromHeader("Firebase"), null);
  assert.equal(firebaseTokenFromHeader("Bearer abc"), null);
  assert.equal(firebaseTokenFromHeader(null), null);
  assert.equal(isFirebaseAuth("Firebase"), true);
  assert.equal(isFirebaseAuth("Firebase x"), true);
  assert.equal(isFirebaseAuth("FirebaseX y"), false);
  assert.equal(isFirebaseAuth("Bearer x"), false);
  assert.ok(KEY.publicKey);
});
