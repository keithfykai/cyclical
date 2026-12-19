// Telegram coach end to end: the Worker's /telegram webhook and daily cron against the Firestore and
// Auth emulators, with a fake Telegram Bot API and fake data.gov.sg on a local port. Also checks
// the rules for the server-only `telegram` field and the link code. Run with `npm run test:rules`.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import worker from "../coach-worker/src/index.js";
import { runDaily } from "../coach-worker/src/telegram/bot.js";
import { sgtDate } from "../coach-worker/src/telegram/format.js";
import { telegramLinkCode } from "../lib.js";

const PROJECT = "demo-cyclical";
const AUTH = "http://127.0.0.1:9299/identitytoolkit.googleapis.com/v1";
const DB = `http://127.0.0.1:8285/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_NAME = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
const BOT_TOKEN = "123:fake-token";
const SECRET = "webhook-secret-for-tests";
const BLOCKED_CHAT = 999;

// ---------- Fake Telegram + data.gov.sg ----------
const sent = [];
let lightningReadings = [];
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const reply = (status, j) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
  if (req.url === `/bot${BOT_TOKEN}/sendMessage`) {
    const j = JSON.parse(body);
    if (j.chat_id === BLOCKED_CHAT) return reply(403, { ok: false, description: "Forbidden: bot was blocked by the user" });
    sent.push(j);
    return reply(200, { ok: true, result: { message_id: sent.length } });
  }
  if (req.url === `/bot${BOT_TOKEN}/setWebhook` || req.url === `/bot${BOT_TOKEN}/setMyCommands`) {
    sent.push({ method: req.url.split("/").pop(), ...JSON.parse(body) });
    return reply(200, { ok: true, result: true });
  }
  if (req.url.startsWith("/bot")) return reply(401, { ok: false, description: "Unauthorized" });
  const today = sgtDate(Date.now());
  if (req.url === "/datagov/four-day-outlook") {
    return reply(200, { code: 0, data: { records: [{ updatedTimestamp: new Date().toISOString(), forecasts: [
      { timestamp: `${today}T00:00:00+08:00`, forecast: { summary: "Thundery showers in the afternoon" }, temperature: { low: 24, high: 32 } },
      { timestamp: `${sgtDate(Date.now(), 1)}T00:00:00+08:00`, forecast: { summary: "Fair and warm" }, temperature: { low: 25, high: 33 } },
    ] }] } });
  }
  if (req.url === "/datagov/weather?api=lightning") {
    return reply(200, { code: 0, data: { records: [{ datetime: new Date().toISOString(), item: { readings: lightningReadings } }] } });
  }
  reply(404, {});
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const FAKE = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const ENV = {
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8285",
  FIREBASE_PROJECT_ID: PROJECT,
  TELEGRAM_BOT_TOKEN: BOT_TOKEN,
  TELEGRAM_WEBHOOK_SECRET: SECRET,
  TELEGRAM_API_BASE: FAKE,
  DATAGOV_BASE: `${FAKE}/datagov`,
  APP_URL: "https://keithfykai.github.io/cyclical/",
};

// ---------- Emulator helpers (as a browser: through the rules) ----------
let n = 0;
async function signUp() {
  const r = await fetch(`${AUTH}/accounts:signUp?key=demo-key`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `tg${Date.now()}${n++}@example.com`, password: "secret123", returnSecureToken: true }),
  });
  const j = await r.json();
  assert.ok(j.idToken, JSON.stringify(j));
  return { token: j.idToken, uid: j.localId };
}

function value(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, value(x)])) } };
}

/**
 * A browser write: replaces the document, or with `mask` sets only those fields (like setDoc with
 * mergeFields), stamping updatedAt with the request time. Returns the HTTP status.
 */
async function write(token, path, data, { mask = null } = {}) {
  const w = {
    update: { name: DOC_NAME(path), fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) },
    updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
  };
  if (mask) w.updateMask = { fieldPaths: mask };
  const r = await fetch(`${DB}:commit`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ writes: [w] }),
  });
  await r.text();
  return r.status;
}

async function adminGet(path) {
  const r = await fetch(`${DB}/${path}`, { headers: { authorization: "Bearer owner" } });
  if (r.status === 404) return null;
  return (await r.json()).fields || {};
}

const USER_FIELDS = ["profile", "plan", "home", "updatedAt"];

function planFor(dates) {
  return {
    title: "Test week", week_start: dates[0], focus: "",
    sessions: [
      { date: dates[0], sport: "ride", title: "Long ride", distance_km: 80, elevation_m: 300, duration_min: 180, intensity: "moderate", time_of_day: "early_morning", details: "Fuel every 30 min." },
      { date: dates[1], sport: "rest", title: "Rest" },
    ],
  };
}

/** A signed-up athlete with a plan whose first day is today (SGT). */
async function athlete(plan) {
  const u = await signUp();
  const today = sgtDate(Date.now());
  assert.equal(await write(u.token, `users/${u.uid}`, { profile: {}, plan: plan === undefined ? planFor([today, sgtDate(Date.now(), 1)]) : plan, home: null }), 200);
  return u;
}

async function newLinkCode(u, minutes = 14) {
  const code = telegramLinkCode();
  const status = await write(u.token, `users/${u.uid}/telegram/link`, { code, expiresAt: new Date(Date.now() + minutes * 60e3) });
  return { code, status };
}

let updateId = 1;
async function webhook(chatId, text, { secret = SECRET, username = "athlete" } = {}) {
  return worker.fetch(new Request("https://coach.example/telegram", {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ update_id: updateId++, message: { message_id: 1, date: 0, text, chat: { id: chatId, type: "private" }, from: { id: chatId, username } } }),
  }), ENV);
}
const lastTo = (chatId) => sent.filter((m) => m.chat_id === chatId).pop();
let chatSeq = 7000 + Math.floor(Math.random() * 1000) * 10;
const newChat = () => ++chatSeq;

test("setup: registers the webhook with the webhook secret, only with the separate setup secret", async () => {
  const SETUP = "setup-secret-for-tests";
  const call = (secret, env = { ...ENV, TELEGRAM_SETUP_SECRET: SETUP }) => worker.fetch(new Request("https://coach.example/telegram/setup", { method: "POST", headers: { "x-setup-secret": secret } }), env);
  assert.equal((await call("nope")).status, 403);
  assert.equal((await call(SECRET)).status, 403, "the webhook secret Telegram repeats isn't enough");
  assert.equal((await call(SETUP, ENV)).status, 403, "setup is off without TELEGRAM_SETUP_SECRET");
  const res = await call(SETUP);
  assert.equal(res.status, 200);
  const hook = sent.find((m) => m.method === "setWebhook");
  assert.equal(hook.url, "https://coach.example/telegram");
  assert.equal(hook.secret_token, SECRET);
  assert.deepEqual(sent.find((m) => m.method === "setMyCommands").commands.map((c) => c.command), ["today", "tomorrow", "stop"]);
});

// ---------- Rules ----------

test("rules: link code is owner-only and expires within 15 minutes", async () => {
  const a = await athlete(), b = await athlete();
  assert.equal((await newLinkCode(a)).status, 200);
  assert.equal((await newLinkCode(a, 30)).status, 403, "expiry too far ahead");
  assert.equal((await newLinkCode(a, -1)).status, 403, "already expired");
  const code = telegramLinkCode();
  assert.equal(await write(b.token, `users/${a.uid}/telegram/link`, { code, expiresAt: new Date(Date.now() + 60e3) }), 403, "someone else's");
  assert.equal(await write(a.token, `users/${a.uid}/telegram/other`, { code, expiresAt: new Date(Date.now() + 60e3) }), 403, "other doc ids");
  assert.equal(await write(a.token, `users/${a.uid}/telegram/link`, { code: "bad code!", expiresAt: new Date(Date.now() + 60e3) }), 403, "code shape");
});

test("rules: browsers can't set or change the telegram field", async () => {
  const a = await athlete();
  assert.equal(await write(a.token, `users/${a.uid}`, { profile: {}, plan: null, home: null, telegram: { chat_id: 1 } }), 403);
});

// ---------- Webhook ----------

test("webhook: rejects a missing or wrong secret token", async () => {
  assert.equal((await webhook(1, "/today", { secret: "nope" })).status, 403);
  assert.equal((await webhook(1, "/today", { secret: "" })).status, 403);
});

test("linking: /start <uid>_<code> saves the chat; the code works once; browser merges keep it", async () => {
  const a = await athlete();
  const chat = newChat();
  const { code } = await newLinkCode(a);
  const res = await webhook(chat, `/start ${a.uid}_${code}`);
  assert.equal(res.status, 200);
  assert.match(lastTo(chat).text, /Linked/);
  assert.equal(lastTo(chat).parse_mode, "HTML");

  const doc = await adminGet(`users/${a.uid}`);
  assert.equal(doc.telegram.mapValue.fields.chat_id.integerValue, String(chat));
  assert.equal(doc.telegram.mapValue.fields.username.stringValue, "athlete");
  assert.ok(doc.plan.mapValue, "plan untouched");
  assert.equal(await adminGet(`users/${a.uid}/telegram/link`), null, "code deleted");

  // Reusing the code fails.
  const other = newChat();
  await webhook(other, `/start ${a.uid}_${code}`);
  assert.match(lastTo(other).text, /expired or was already used/);

  // The app's write (setDoc with mergeFields) keeps the link; changing it is refused; dropping it unlinks.
  assert.equal(await write(a.token, `users/${a.uid}`, { profile: { rest_day: "Monday" }, plan: null, home: null }, { mask: USER_FIELDS }), 200);
  assert.ok((await adminGet(`users/${a.uid}`)).telegram, "telegram kept by a merge write");
  assert.equal(await write(a.token, `users/${a.uid}`, { profile: {}, plan: null, home: null, telegram: { chat_id: 42 } }, { mask: [...USER_FIELDS, "telegram"] }), 403);
  assert.equal(await write(a.token, `users/${a.uid}`, { profile: {}, plan: null, home: null }, { mask: [...USER_FIELDS, "telegram"] }), 200);
  assert.equal((await adminGet(`users/${a.uid}`)).telegram, undefined, "browser can unlink");
  await webhook(chat, "/today");
  assert.match(lastTo(chat).text, /isn't linked/, "the bot follows the browser's unlink");
  assert.equal(await adminGet(`telegramChats/${chat}`), null, "stale index entry dropped");
});

test("linking: wrong code, someone else's uid and an expired code are refused", async () => {
  const a = await athlete();
  const chat = newChat();
  await newLinkCode(a);
  await webhook(chat, `/start ${a.uid}_${telegramLinkCode()}`);
  assert.match(lastTo(chat).text, /expired/);
  await webhook(chat, "/start garbage");
  assert.match(lastTo(chat).text, /expired/);
  // An expired code (written by the server, since the rules won't let a browser do it).
  const code = telegramLinkCode();
  await fetch(`${DB}/users/${a.uid}/telegram/link`, {
    method: "PATCH", headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: { code: value(code), expiresAt: value(new Date(Date.now() - 1000)) } }),
  });
  await webhook(chat, `/start ${a.uid}_${code}`);
  assert.match(lastTo(chat).text, /expired/);
  assert.equal((await adminGet(`users/${a.uid}`)).telegram, undefined);
});

test("commands: /today, /tomorrow, unknown text, unlinked chats and /stop", async () => {
  const a = await athlete();
  const chat = newChat();
  const { code } = await newLinkCode(a);
  await webhook(chat, `/start ${a.uid}_${code}`);

  lightningReadings = [{ type: "G" }, { type: "C" }];
  await webhook(chat, "/today");
  const today = lastTo(chat).text;
  assert.match(today, /^<b>Today, /);
  assert.match(today, /🚴 <b>Long ride<\/b>\n80 km, 300 m climbing · 3 h · moderate · early morning\nFuel every 30 min\./);
  assert.match(today, /⛈️ Thundery showers in the afternoon, 24–32°C/);
  assert.match(today, /⚡ Lightning right now: 2 strikes/);
  assert.match(today, /href="https:\/\/keithfykai.github.io\/cyclical\/"/);
  lightningReadings = [];

  await webhook(chat, "/tomorrow");
  assert.match(lastTo(chat).text, /^<b>Tomorrow, [\s\S]*Rest day[\s\S]*Fair and warm/);

  await webhook(chat, "hello");
  assert.match(lastTo(chat).text, /\/today/);

  const stranger = newChat();
  await webhook(stranger, "/today");
  assert.match(lastTo(stranger).text, /isn't linked/);

  await webhook(chat, "/stop");
  assert.match(lastTo(chat).text, /Stopped/);
  assert.equal((await adminGet(`users/${a.uid}`)).telegram, undefined);
  await webhook(chat, "/today");
  assert.match(lastTo(chat).text, /isn't linked/);
});

test("linking the same chat to a second account moves it", async () => {
  const a = await athlete(), b = await athlete();
  const chat = newChat();
  await webhook(chat, `/start ${a.uid}_${(await newLinkCode(a)).code}`);
  await webhook(chat, `/start ${b.uid}_${(await newLinkCode(b)).code}`);
  assert.equal((await adminGet(`users/${a.uid}`)).telegram, undefined);
  assert.ok((await adminGet(`users/${b.uid}`)).telegram);
  assert.equal((await adminGet(`telegramChats/${chat}`)).uid.stringValue, b.uid);
});

// ---------- Daily cron ----------

async function linked(plan, chat = newChat()) {
  const u = await athlete(plan);
  await webhook(chat, `/start ${u.uid}_${(await newLinkCode(u)).code}`);
  return { ...u, chat };
}

test("cron: training day, rest day, no plan, ended plan, blocked bot and dry run", async () => {
  // The cron fires at 21:30 UTC; "today" for the message is the next Singapore day.
  const cronAt = Date.parse(`${new Date(Date.now() - 8 * 3600e3).toISOString().slice(0, 10)}T21:30:00Z`);
  const day = sgtDate(cronAt), next = sgtDate(cronAt, 1), prev = sgtDate(cronAt, -1);
  const train = await linked(planFor([day, next]));
  const rest = await linked(planFor([prev, day]));
  const none = await linked(null);
  const ended = await linked(planFor([sgtDate(cronAt, -9), sgtDate(cronAt, -8)]));
  const blocked = await linked(planFor([day, next]), BLOCKED_CHAT);
  const unlinked = await athlete(planFor([day, next]));

  // Dry run: nothing sent, messages returned.
  const before = sent.length;
  const dry = await runDaily({ ...ENV, DRY_RUN: "1" }, cronAt);
  assert.equal(sent.length, before, "dry run sends nothing");
  const byUid = (rows, u) => rows.find((r) => r.uid === u.uid);
  assert.match(byUid(dry, train).text, /🚴 <b>Long ride<\/b>/);
  assert.match(byUid(dry, rest).text, /Rest day/);
  assert.equal(byUid(dry, none).skipped, "none");
  assert.equal(byUid(dry, ended).skipped, "stale");
  assert.equal(byUid(dry, unlinked), undefined);

  // The real scheduled handler.
  const waits = [];
  await worker.scheduled({ scheduledTime: cronAt, cron: "30 21 * * *" }, ENV, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  const got = (u) => sent.slice(before).filter((m) => m.chat_id === u.chat);
  assert.equal(got(train).length, 1);
  assert.match(got(train)[0].text, new RegExp(`^<b>Today, `));
  assert.match(got(train)[0].text, /80 km, 300 m climbing/);
  assert.equal(got(rest).length, 1);
  assert.match(got(rest)[0].text, /Rest day/);
  assert.equal(got(none).length, 0);
  assert.equal(got(ended).length, 0);
  // Blocked the bot → unlinked so we stop trying.
  assert.equal((await adminGet(`users/${blocked.uid}`)).telegram, undefined);
  assert.equal(await adminGet(`telegramChats/${BLOCKED_CHAT}`), null);
});
