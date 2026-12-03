// Firestore security rules tests against the local emulators. No dependencies: plain fetch to the
// Auth and Firestore emulator REST APIs. Run with `npm run test:rules` (it starts the emulators).
import test from "node:test";
import assert from "node:assert/strict";

const PROJECT = "demo-cyclical";
const AUTH = "http://127.0.0.1:9299/identitytoolkit.googleapis.com/v1";
const DB = `http://127.0.0.1:8285/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_NAME = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;

let n = 0;
async function signUp() {
  const r = await fetch(`${AUTH}/accounts:signUp?key=demo-key`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `athlete${Date.now()}${n++}@example.com`, password: "secret123", returnSecureToken: true }),
  });
  const j = await r.json();
  assert.ok(j.idToken, `sign-up failed: ${JSON.stringify(j)}`);
  return { token: j.idToken, uid: j.localId };
}

function value(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, value(x)])) } };
}

/** Replace a document, stamping updatedAt with the request time unless stamp is false. Returns the HTTP status. */
async function write(token, path, data, { stamp = true } = {}) {
  const r = await fetch(`${DB}:commit`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({
      writes: [{
        update: { name: DOC_NAME(path), fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) },
        updateTransforms: stamp ? [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }] : [],
      }],
    }),
  });
  await r.text();
  return r.status;
}

async function read(token, path) {
  const r = await fetch(`${DB}/${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  await r.text();
  return r.status;
}

const goodUser = { profile: { race_type: "70.3", weekly_hours: 9 }, plan: { title: "Base week", sessions: [{ date: "2026-12-05", sport: "ride" }] }, home: { p: [103.93, 1.35], label: "Bedok Mall" } };

test("an athlete can write and read their own profile and chat", async () => {
  const a = await signUp();
  assert.equal(await write(a.token, `users/${a.uid}`, goodUser), 200);
  assert.equal(await read(a.token, `users/${a.uid}`), 200);
  assert.equal(await write(a.token, `users/${a.uid}`, { profile: {}, plan: null, home: null }), 200);
  assert.equal(await write(a.token, `users/${a.uid}/coach/chat`, { data: JSON.stringify({ messages: [], view: [] }) }), 200);
  assert.equal(await read(a.token, `users/${a.uid}/coach/chat`), 200);
});

test("another athlete can't read or write someone else's data", async () => {
  const a = await signUp(), b = await signUp();
  assert.equal(await write(a.token, `users/${a.uid}`, goodUser), 200);
  assert.equal(await read(b.token, `users/${a.uid}`), 403);
  assert.equal(await write(b.token, `users/${a.uid}`, goodUser), 403);
  assert.equal(await read(b.token, `users/${a.uid}/coach/chat`), 403);
  assert.equal(await write(b.token, `users/${a.uid}/coach/chat`, { data: "{}" }), 403);
});

test("signed-out visitors can't read or write", async () => {
  const a = await signUp();
  assert.equal(await write(a.token, `users/${a.uid}`, goodUser), 200);
  assert.equal(await read(null, `users/${a.uid}`), 403);
  assert.equal(await write(null, `users/${a.uid}`, goodUser), 403);
});

test("extra fields, bad shapes and missing timestamps are rejected", async () => {
  const a = await signUp();
  const path = `users/${a.uid}`;
  assert.equal(await write(a.token, path, { ...goodUser, isAdmin: true }), 403);
  assert.equal(await write(a.token, path, { ...goodUser, profile: "not a map" }), 403);
  assert.equal(await write(a.token, path, { ...goodUser, home: { p: [1, 2, 3], label: "x" } }), 403);
  assert.equal(await write(a.token, path, { ...goodUser, home: { p: [1, 2], label: "x", secret: 1 } }), 403);
  assert.equal(await write(a.token, path, goodUser, { stamp: false }), 403);
  assert.equal(await write(a.token, `users/${a.uid}/coach/chat`, { data: "{}", extra: 1 }), 403);
  assert.equal(await write(a.token, `users/${a.uid}/coach/notes`, { data: "{}" }), 403);
  assert.equal(await write(a.token, `everything/else`, { data: "{}" }), 403);
});

test("an oversized chat is rejected", async () => {
  const a = await signUp();
  assert.equal(await write(a.token, `users/${a.uid}/coach/chat`, { data: "x".repeat(900000) }), 200);
  assert.equal(await write(a.token, `users/${a.uid}/coach/chat`, { data: "x".repeat(900001) }), 403);
});
