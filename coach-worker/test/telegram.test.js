import test from "node:test";
import assert from "node:assert/strict";
import {
  sgtDate, dayLabel, escapeHtml, parseStartParam, commandOf, sameSecret, outlookDays, outlookLine,
  lightningNow, sessionSummary, dayPlan, dayMessage, MAX_MESSAGE,
} from "../src/telegram/format.js";
import { signJwt, toFields, fromFields } from "../src/telegram/firestore.js";
import { telegramLinkCode } from "../../lib.js";

const PLAN = {
  title: "Build week", week_start: "2026-12-01",
  sessions: [
    { date: "2026-12-01", sport: "run", title: "Easy run", distance_km: 8, duration_min: 50, intensity: "easy", time_of_day: "early_morning", details: "Keep HR in zone 2." },
    { date: "2026-12-02", sport: "rest", title: "Rest" },
    { date: "2026-12-04", sport: "ride", title: "Long ride <Mandai>", distance_km: 90, elevation_m: 400, duration_min: 210, intensity: "moderate", details: "Fuel every 30 min & carry 2 bottles." },
    { date: "2026-12-04", sport: "swim", title: "Recovery swim", swim_m: 1500, duration_min: 35, intensity: "easy" },
    { date: "2026-12-05", sport: "brick", title: "Brick", ride_km: 40, run_km: 5, elevation_m: 100, duration_min: 120 },
    { date: "2026-12-07", sport: "strength", title: "Gym", duration_min: 45 },
  ],
};

test("sgtDate: the 21:30 UTC cron is already the next day in Singapore", () => {
  const cron = Date.parse("2026-12-03T21:30:00Z");
  assert.equal(sgtDate(cron), "2026-12-04");
  assert.equal(sgtDate(cron, 1), "2026-12-05");
  assert.equal(sgtDate(Date.parse("2026-12-03T15:59:59Z")), "2026-12-03");
  assert.equal(sgtDate(Date.parse("2026-12-03T16:00:00Z")), "2026-12-04");
  assert.equal(sgtDate(Date.parse("2026-12-31T20:00:00Z")), "2027-01-01");
  assert.equal(dayLabel("2026-12-04"), "Fri 4 Dec");
});

test("parseStartParam and commandOf", () => {
  const uid = "Ab3dEfGhIjKlMnOpQrStUvWxYz12";
  const code = telegramLinkCode(new Uint8Array(16).fill(251));
  assert.equal(code.length, 22);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  assert.ok(`${uid}_${code}`.length <= 64, "fits Telegram's start parameter");
  assert.deepEqual(parseStartParam(`/start ${uid}_${code}`), { uid, code });
  assert.deepEqual(parseStartParam(`${uid}_${code}`), { uid, code });
  assert.equal(parseStartParam("/start"), null);
  assert.equal(parseStartParam("/start nounderscore"), null);
  assert.equal(parseStartParam(`/start ${uid}_short`), null);
  assert.equal(parseStartParam(`/start ../x_${code}`), null);
  assert.equal(commandOf("/today"), "today");
  assert.equal(commandOf("/Tomorrow@coach_bot please"), "tomorrow");
  assert.equal(commandOf("today"), null);
  assert.ok(sameSecret("abc", "abc"));
  assert.ok(!sameSecret("abc", "abd"));
  assert.ok(!sameSecret("", ""));
  assert.ok(!sameSecret(null, "x"));
});

test("dayPlan tells sessions, rest, no plan and an ended plan apart", () => {
  assert.equal(dayPlan(PLAN, "2026-12-01").kind, "sessions");
  assert.equal(dayPlan(PLAN, "2026-12-02").kind, "rest");        // marked rest
  assert.equal(dayPlan(PLAN, "2026-12-03").kind, "rest");        // inside the week, nothing on it
  assert.equal(dayPlan(PLAN, "2026-12-04").sessions.length, 2);  // ride + swim
  assert.equal(dayPlan(PLAN, "2026-12-08").kind, "stale");
  assert.equal(dayPlan(PLAN, "2026-11-20").kind, "none");
  assert.equal(dayPlan(null, "2026-12-01").kind, "none");
  assert.equal(dayPlan({ sessions: [] }, "2026-12-01").kind, "none");
});

test("sessionSummary covers each sport", () => {
  const [run, , ride, swim, brick, gym] = PLAN.sessions;
  assert.equal(sessionSummary(run), "8 km · 50 min · easy · early morning");
  assert.equal(sessionSummary(ride), "90 km, 400 m climbing · 3 h 30 min · moderate");
  assert.equal(sessionSummary(swim), "1500 m · 35 min · easy");
  assert.equal(sessionSummary(brick), "ride 40 km + run 5 km · 2 h");
  assert.equal(sessionSummary(gym), "45 min");
});

const OUTLOOK = {
  records: [
    { updatedTimestamp: "2026-12-03T05:30:00+08:00", forecasts: [{ timestamp: "2026-12-04T00:00:00+08:00", forecast: { summary: "Old" } }] },
    { updatedTimestamp: "2026-12-03T17:30:00+08:00", forecasts: [
      { timestamp: "2026-12-04T00:00:00+08:00", forecast: { summary: "Thundery showers in the afternoon" }, temperature: { low: 24, high: 32 } },
      { timestamp: "2026-12-05T00:00:00+08:00", forecast: { text: "Fair and warm" }, temperature: { low: 25, high: 33 } },
    ] },
  ],
};

test("outlookDays and outlookLine use the newest record", () => {
  const days = outlookDays(OUTLOOK);
  assert.equal(days.length, 2);
  assert.equal(outlookLine(days, "2026-12-04"), "⛈️ Thundery showers in the afternoon, 24–32°C");
  assert.equal(outlookLine(days, "2026-12-05"), "☀️ Fair and warm, 25–33°C");
  assert.equal(outlookLine(days, "2026-12-09"), "");
  assert.equal(outlookLine(null, "2026-12-04"), "");
});

test("lightningNow counts the newest record's strikes", () => {
  const l = lightningNow({ records: [
    { datetime: "2026-12-04T05:20:00+08:00", item: { readings: [{ type: "G" }] } },
    { datetime: "2026-12-04T05:25:00+08:00", item: { readings: [{ type: "G" }, { type: "C" }, { type: "C" }] } },
  ] });
  assert.deepEqual(l, { total: 3, ground: 1, at: "2026-12-04T05:25:00+08:00" });
  assert.equal(lightningNow({ records: [] }).total, 0);
});

test("dayMessage: a training day, escaped, with weather, lightning and the app link", () => {
  const text = dayMessage({
    plan: PLAN, date: "2026-12-04", outlook: outlookLine(outlookDays(OUTLOOK), "2026-12-04"),
    lightning: { total: 2, ground: 1 }, appUrl: "https://example.org/app/",
  });
  assert.match(text, /^<b>Today, Fri 4 Dec<\/b>\n/);
  assert.match(text, /🚴 <b>Long ride &lt;Mandai&gt;<\/b>\n90 km, 400 m climbing · 3 h 30 min · moderate\nFuel every 30 min &amp; carry 2 bottles\./);
  assert.match(text, /🏊 <b>Recovery swim<\/b>\n1500 m · 35 min · easy/);
  assert.match(text, /⛈️ Thundery showers in the afternoon, 24–32°C/);
  assert.match(text, /⚡ Lightning right now: 2 strikes across Singapore/);
  assert.match(text, /<a href="https:\/\/example.org\/app\/">Open Cyclical<\/a>$/);
  assert.ok(!/<Mandai>/.test(text));
});

test("dayMessage: rest, no lightning line when calm, stale and no plan", () => {
  const rest = dayMessage({ plan: PLAN, date: "2026-12-02", outlook: "☀️ Fair", lightning: { total: 0 } });
  assert.match(rest, /😴 Rest day/);
  assert.match(rest, /☀️ Fair/);
  const calm = dayMessage({ plan: PLAN, date: "2026-12-01", lightning: { total: 0 }, when: "Tomorrow" });
  assert.match(calm, /^<b>Tomorrow, Tue 1 Dec<\/b>/);
  assert.ok(!/Lightning/.test(calm));
  assert.match(dayMessage({ plan: PLAN, date: "2026-12-20" }), /plan has ended/);
  assert.match(dayMessage({ plan: null, date: "2026-12-20" }), /no session in your plan/);
});

test("dayMessage stays within Telegram's limit", () => {
  const long = { sessions: Array.from({ length: 14 }, () => ({ date: "2026-12-04", sport: "run", title: "x".repeat(80), details: "<&>".repeat(200), distance_km: 10 })) };
  const text = dayMessage({ plan: long, date: "2026-12-04", appUrl: "https://example.org" });
  assert.ok(text.length <= MAX_MESSAGE, `${text.length}`);
  assert.match(text, /…\n\n<a href/);
});

test("escapeHtml", () => assert.equal(escapeHtml("a<b>&c"), "a&lt;b&gt;&amp;c"));

test("Firestore value encoding round-trips", () => {
  const data = { a: "x", n: 3, f: 1.5, b: true, z: null, list: [1, "two"], m: { deep: { k: "v" } } };
  assert.deepEqual(fromFields(toFields(data)), data);
});

test("signJwt makes an RS256 token Google can verify", async () => {
  const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64").replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----\n`;
  const jwt = await signJwt({ client_email: "bot@p.iam.gserviceaccount.com", private_key: pem }, 1_800_000_000);
  const [h, c, s] = jwt.split(".");
  const dec = (x) => JSON.parse(Buffer.from(x, "base64url").toString());
  assert.deepEqual(dec(h), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(dec(c), { iss: "bot@p.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600 });
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", kp.publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${c}`));
  assert.ok(ok);
  // Keys pasted into a JSON secret keep "\n" escapes; those must work too.
  const escaped = pem.replace(/\n/g, "\\n");
  assert.ok((await signJwt({ client_email: "x", private_key: escaped })).split(".").length === 3);
});

test("dayPlan looks into the app's stored weeks for the date", () => {
  const now = { title: "Now", week_start: "2026-12-14", sessions: [{ date: "2026-12-14", sport: "run", title: "Easy run" }, { date: "2026-12-20", sport: "rest", title: "Rest" }] };
  const later = { title: "Peak", week_start: "2027-08-02", sessions: [{ date: "2027-08-02", sport: "ride", title: "Long ride" }, { date: "2027-08-08", sport: "run", title: "Long run" }] };
  const plan = { ...now, weeks: [now, later] };
  assert.equal(dayPlan(plan, "2026-12-14").sessions[0].title, "Easy run");
  assert.equal(dayPlan(plan, "2027-08-08").sessions[0].title, "Long run");
  assert.equal(dayPlan(plan, "2027-08-05").kind, "rest");
  assert.equal(dayPlan(plan, "2027-01-10").kind, "stale");
});

test("indoor sessions say so and skip the weather", () => {
  const plan = (s) => ({ sessions: [{ date: "2026-12-18", title: "Session", duration_min: 60, ...s }] });
  const msg = (s) => dayMessage({ plan: plan(s), date: "2026-12-18", outlook: "Thundery showers", lightning: { total: 4 } });
  const inside = msg({ sport: "ride", indoor_ride: true });
  assert.match(inside, /1 h · indoors/);
  assert.doesNotMatch(inside, /Thundery|Lightning/);
  assert.match(msg({ sport: "ride" }), /Thundery showers/);
  const mixed = msg({ sport: "brick", indoor_ride: true });
  assert.match(mixed, /ride indoors/);
  assert.match(mixed, /Thundery/);
});
