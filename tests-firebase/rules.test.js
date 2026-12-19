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

/** A saved route: create stamps createdAt and updatedAt; with `mask`, only those fields change. */
async function writeRoute(token, path, data, { created = true, mask = null } = {}) {
  const transforms = [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }];
  if (created) transforms.push({ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" });
  const r = await fetch(`${DB}:commit`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ writes: [{
      update: { name: DOC_NAME(path), fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) },
      ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
      updateTransforms: transforms,
    }] }),
  });
  await r.text();
  return r.status;
}
async function remove(token, path) {
  const r = await fetch(`${DB}/${path}`, { method: "DELETE", headers: token ? { authorization: `Bearer ${token}` } : {} });
  await r.text();
  return r.status;
}
const route = { name: "East Coast Park · 30 km ride", mode: "ride", distance: 30120, gain: 42, coords: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" };

test("an athlete can save, rename, read and delete their own routes", async () => {
  const a = await signUp();
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r00`, route), 200);
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r49`, { ...route, mode: "run", laps: 3, label: "Loop" }), 200);
  assert.equal(await read(a.token, `users/${a.uid}/routes/r00`), 200);
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r00`, { name: "Sunday loop" }, { created: false, mask: ["name", "updatedAt"] }), 200);
  assert.equal(await remove(a.token, `users/${a.uid}/routes/r00`), 200);
});

test("an athlete can list their own routes, and only theirs", async () => {
  const a = await signUp(), b = await signUp();
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r07`, route), 200);
  const list = async (token, uid) => { const r = await fetch(`${DB}/users/${uid}/routes`, { headers: token ? { authorization: `Bearer ${token}` } : {} }); const j = await r.json(); return [r.status, (j.documents || []).length]; };
  assert.deepEqual(await list(a.token, a.uid), [200, 1]);
  assert.equal((await list(b.token, a.uid))[0], 403);
  assert.equal((await list(null, a.uid))[0], 403);
});

test("there are only 50 route slots, and routes stay private and well-formed", async () => {
  const a = await signUp(), b = await signUp();
  for (const slot of ["r50", "r99", "route1", "x00"]) assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/${slot}`, route), 403, slot);
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r01`, route), 200);
  assert.equal(await read(b.token, `users/${a.uid}/routes/r01`), 403);
  assert.equal(await writeRoute(b.token, `users/${a.uid}/routes/r02`, route), 403);
  assert.equal(await remove(b.token, `users/${a.uid}/routes/r01`), 403);
  assert.equal(await writeRoute(null, `users/${a.uid}/routes/r03`, route), 403);
  const bad = [
    { ...route, name: "" }, { ...route, name: "x".repeat(81) }, { ...route, mode: "swim" }, { ...route, distance: 0 },
    { ...route, distance: 500000 }, { ...route, coords: "x".repeat(300001) }, { ...route, laps: 1 }, { ...route, extra: true },
  ];
  for (const [i, x] of bad.entries()) assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r04`, x), 403, `bad route ${i}`);
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r05`, route, { created: false }), 403, "createdAt must be the time of saving");
  // Renaming can't rewrite when it was saved.
  assert.equal(await writeRoute(a.token, `users/${a.uid}/routes/r01`, route), 403);
});

// ---------- Past coach conversations: users/{uid}/chats/h00-h19 ----------
const pastChat = { session: "3f2b8c1e-0000-4000-8000-000000000000", title: "Plan my training week", data: JSON.stringify({ messages: [{ role: "user", content: "hi" }], view: [], session: "s", day: "2026-12-18" }), day: "2026-12-18" };

test("an athlete can put away, list, read and delete their own past chats", async () => {
  const a = await signUp();
  assert.equal(await write(a.token, `users/${a.uid}/chats/h00`, pastChat), 200);
  assert.equal(await write(a.token, `users/${a.uid}/chats/h19`, { ...pastChat, title: "Tired today" }), 200);
  assert.equal(await read(a.token, `users/${a.uid}/chats/h00`), 200);
  const r = await fetch(`${DB}/users/${a.uid}/chats`, { headers: { authorization: `Bearer ${a.token}` } });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()).documents || []).length, 2);
  assert.equal(await write(a.token, `users/${a.uid}/chats/h00`, { ...pastChat, title: "Renamed" }), 200);
  assert.equal(await remove(a.token, `users/${a.uid}/chats/h00`), 200);
});

test("there are only 20 chat slots, and past chats stay private and well-formed", async () => {
  const a = await signUp(), b = await signUp();
  for (const slot of ["h20", "h99", "chat1", "r00"]) assert.equal(await write(a.token, `users/${a.uid}/chats/${slot}`, pastChat), 403, slot);
  assert.equal(await write(a.token, `users/${a.uid}/chats/h01`, pastChat), 200);
  assert.equal(await read(b.token, `users/${a.uid}/chats/h01`), 403);
  assert.equal(await write(b.token, `users/${a.uid}/chats/h02`, pastChat), 403);
  assert.equal(await remove(b.token, `users/${a.uid}/chats/h01`), 403);
  assert.equal(await read(null, `users/${a.uid}/chats/h01`), 403);
  const lb = await fetch(`${DB}/users/${a.uid}/chats`, { headers: { authorization: `Bearer ${b.token}` } });
  assert.equal(lb.status, 403);
  const { title, ...noTitle } = pastChat;
  for (const bad of [
    { ...pastChat, title: "x".repeat(81) }, { ...pastChat, data: "x".repeat(300001) }, { ...pastChat, day: "yesterday" },
    { ...pastChat, session: "s".repeat(65) }, { ...pastChat, extra: "field" }, noTitle, { ...pastChat, title: 5 },
  ]) assert.equal(await write(a.token, `users/${a.uid}/chats/h03`, bad), 403);
  assert.equal(await write(a.token, `users/${a.uid}/chats/h03`, pastChat, { stamp: false }), 403);
});

// ---------- Gear: users/{uid}/gear/list ----------
test("an athlete can save and read their own gear list; nobody else can, and it stays small", async () => {
  const a = await signUp(), b = await signUp();
  const data = JSON.stringify([{ id: "g1", name: "Pegasus 41", kind: "shoes", sport: "run", startKm: 120, since: "2026-12-01", limitKm: 700, primary: true, retired: false }]);
  assert.equal(await write(a.token, `users/${a.uid}/gear/list`, { data }), 200);
  assert.equal(await read(a.token, `users/${a.uid}/gear/list`), 200);
  assert.equal(await read(b.token, `users/${a.uid}/gear/list`), 403);
  assert.equal(await write(b.token, `users/${a.uid}/gear/list`, { data }), 403);
  assert.equal(await read(null, `users/${a.uid}/gear/list`), 403);
  assert.equal(await write(a.token, `users/${a.uid}/gear/other`, { data }), 403);
  assert.equal(await write(a.token, `users/${a.uid}/gear/list`, { data: "x".repeat(20001) }), 403);
  assert.equal(await write(a.token, `users/${a.uid}/gear/list`, { data, extra: 1 }), 403);
  assert.equal(await write(a.token, `users/${a.uid}/gear/list`, { data }, { stamp: false }), 403);
});
