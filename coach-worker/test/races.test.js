import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRaceDate, formatSport, raceTypeFor, inferRace, refreshRaces, refreshRacesIfStale, sportForRaceType, cleanKm, parseTsgCalendar,
  upcomingCurated, buildRaceList, SPORTS, addDays, inWindow, cleanCountry, cleanCourseNotes, cleanElevation, secondsToSgMidnight,
  racesMaxAge, racesResponse,
} from "../src/races.js";
import { cronJobs, MIDNIGHT_CRON, MORNING_CRON } from "../src/crons.js";
import worker from "../src/index.js";
import curated from "../src/races-curated.json" with { type: "json" };

const TABLE = `
<table><tr><th>DATE</th><th>EVENT</th><th>FORMAT</th><th>WEBSITE</th><th>REMARKS</th></tr>
<tr><td>24 January 2027</td><td>Metasprint Series Aquathlon</td><td>Swim &#8211; Run</td><td><a href="https://www.metasprintseries.com/">site</a></td><td></td></tr>
<tr><td>10-11 April 2027</td><td>T100 Singapore &#8211; Triathlon</td><td>Swim &#8211; Bike &#8211; Run</td><td><a href="https://t100triathlon.com/singapore/participate/">x</a></td><td></td></tr>
<tr><td>10-11 April 2027</td><td>T100 Singapore &#8211; Triathlon</td><td>Swim &#8211; Bike &#8211; Run</td><td></td><td></td></tr>
<tr><td>31 January 2027</td><td>Metasprint Kids 5K Run</td><td>Swim &#8211; Bike &#8211; Run</td><td></td><td></td></tr>
<tr><td>TBC</td><td>Singapore Duathlon</td><td>Run &#8211; Bike &#8211; Run</td><td></td><td></td></tr>
<tr><td>01 February 2026</td><td>Old race</td><td>Swim &#8211; Run</td><td></td><td></td></tr>
</table>`;

test("parseRaceDate handles single days and ranges, rejects TBC", () => {
  assert.equal(parseRaceDate("24 January 2027"), "2027-01-24");
  assert.equal(parseRaceDate("10-11 April 2027"), "2027-04-10");
  assert.equal(parseRaceDate("TBC"), null);
  assert.equal(parseRaceDate("31 Smarch 2027"), null);
});

test("formatSport and raceTypeFor", () => {
  assert.equal(formatSport("Swim – Bike – Run"), "triathlon");
  assert.equal(formatSport("Run – Bike – Run"), "duathlon");
  assert.equal(formatSport("Swim – Run"), "aquathlon");
  assert.equal(raceTypeFor("IRONMAN 70.3 Bintan"), "70.3");
  assert.equal(raceTypeFor("IRONMAN Malaysia"), "ironman");
  assert.equal(raceTypeFor("T100 Singapore"), null);
});

test("parseTsgCalendar keeps upcoming dated races once each", () => {
  const races = parseTsgCalendar(TABLE, "2026-12-03");
  assert.deepEqual(races.map((r) => `${r.date} ${r.name} ${r.sport}`), [
    "2027-01-24 Metasprint Series Aquathlon aquathlon",
    "2027-04-10 T100 Singapore – Triathlon triathlon",
    "2027-01-31 Metasprint Kids 5K Run triathlon",
  ]);
  assert.equal(races[0].url, "https://www.metasprintseries.com/");
  assert.equal(races[1].location, "Singapore");
  assert.equal(races[2].race_type, null, "a run distance in a triathlon's name isn't a run race type");
});

test("upcomingCurated drops past, malformed and non-https entries", () => {
  const out = upcomingCurated([
    { name: "IRONMAN 70.3 Example", date: "2027-05-01", url: "http://insecure.example" },
    { name: "Past race", date: "2025-01-01" },
    { date: "2027-01-01" },
  ], "2026-12-03");
  assert.equal(out.length, 1);
  assert.equal(out[0].race_type, "70.3");
  assert.equal(out[0].url, null);
});

test("buildRaceList merges sources and survives a failing fetch", async () => {
  const ok = await buildRaceList(Date.parse("2026-12-03T00:00:00Z"), async () => ({ ok: true, json: async () => [{ content: { rendered: TABLE } }] }));
  const nCurated = upcomingCurated(curated, "2026-12-03").length;
  assert.equal(ok.races.length, 3 + nCurated);
  assert.equal(ok.races.filter((r) => r.source === "Triathlon Singapore").length, 3);
  assert.deepEqual(ok.notes, []);
  const bad = await buildRaceList(Date.parse("2026-12-03T00:00:00Z"), async () => ({ ok: false, status: 503 }));
  assert.equal(bad.races.length, nCurated);
  assert.match(bad.notes[0], /503/);
});

test("raceTypeFor recognises running, cycling and swim races", () => {
  const cases = {
    "Standard Chartered Singapore Marathon": "marathon",
    "Singapore Half Marathon": "half_marathon",
    "Penang Bridge 21.1km": "half_marathon",
    "42.195K City Run": "marathon",
    "Great Eastern Women's Run 10K": "10k",
    "5km fun run": "5k",
    "Sundown Ultra Marathon": "ultra",
    "Trail 50K": "ultra",
    "Jungle 100K": "ultra",
    "OCBC Cycle Gran Fondo 160 km": "ride",
    "Bintan Sportive": "ride",
    "Open Water Swim 1.5km": "swim",
    "Run 15K": null,
    "Swimrun Bintan": null,
  };
  for (const [name, type] of Object.entries(cases)) assert.equal(raceTypeFor(name), type, name);
});

test("inferRace tags sport and distance, and leaves multisport alone", () => {
  assert.deepEqual(inferRace("Standard Chartered Singapore Marathon"), { sport: "run", race_type: "marathon", distance_km: 42.195 });
  assert.deepEqual(inferRace("Singapore Half Marathon"), { sport: "run", race_type: "half_marathon", distance_km: 21.0975 });
  assert.deepEqual(inferRace("Jungle Ultra 100K"), { sport: "run", race_type: "ultra", distance_km: 100 });
  assert.deepEqual(inferRace("Gran Fondo 160 km"), { sport: "ride", race_type: "ride", distance_km: 160 });
  assert.deepEqual(inferRace("Open Water Swim 1500m"), { sport: "swim", race_type: "swim", distance_km: 1.5 });
  assert.deepEqual(inferRace("Marathon Swim 10 km"), { sport: "swim", race_type: "swim", distance_km: 10 });
  assert.deepEqual(inferRace("Singapore Duathlon 5K-20K-2.5K"), { sport: "duathlon", race_type: null, distance_km: null });
  assert.deepEqual(inferRace("T100 Singapore"), { sport: "triathlon", race_type: null, distance_km: null });
  assert.equal(inferRace("IRONMAN 70.3 Bintan").race_type, "70.3");
  assert.equal(inferRace("Sprint Series", "Swim – Bike – Run").race_type, "sprint");
  assert.equal(inferRace("City 10K", "Run").sport, "run");
});

test("formatSport handles single-sport formats", () => {
  assert.equal(formatSport("Run"), "run");
  assert.equal(formatSport("Bike"), "ride");
  assert.equal(formatSport("Cycling"), "ride");
  assert.equal(formatSport("Swim"), "swim");
  assert.equal(formatSport("Paddle"), "other");
});

test("sportForRaceType and cleanKm follow the profile contract", () => {
  for (const t of ["sprint", "olympic", "70.3", "ironman"]) assert.equal(sportForRaceType(t), "triathlon");
  for (const t of ["5k", "10k", "half_marathon", "marathon", "ultra"]) assert.equal(sportForRaceType(t), "run");
  assert.equal(sportForRaceType("ride"), "ride");
  assert.equal(sportForRaceType("swim"), "swim");
  assert.equal(sportForRaceType("none"), null);
  assert.equal(cleanKm(0.3), null);
  assert.equal(cleanKm(401), null);
  assert.equal(cleanKm("42.195"), 42.195);
  assert.equal(cleanKm(NaN), null);
});

test("upcomingCurated keeps sport, race_type and distance", () => {
  const out = upcomingCurated([
    { name: "City Marathon", date: "2027-02-01", url: "https://example.org/" },
    { name: "Island Gran Fondo", date: "2027-03-01", sport: "ride", race_type: "ride", distance_km: 140 },
    { name: "Bay Swim", date: "2027-04-01", sport: "swim", race_type: "swim", distance_km: 9999 },
    { name: "Multi-distance Run", date: "2027-05-01", sport: "run", race_type: null },
    { name: "Odd", date: "2027-06-01", sport: "kayak", race_type: "canoe" },
  ], "2026-12-07");
  assert.deepEqual(out.map((r) => [r.sport, r.race_type, r.distance_km]), [
    ["run", "marathon", 42.195], ["ride", "ride", 140], ["swim", "swim", null], ["run", null, null], ["triathlon", null, null],
  ]);
});

test("the curated list is well formed", () => {
  assert.ok(Array.isArray(curated));
  for (const r of curated) {
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, r.name);
    assert.ok(SPORTS.has(r.sport), r.name);
    assert.ok(typeof r.url === "string" && r.url.startsWith("https://"), r.name);
  }
  // Every entry passes the checks on its own race day (the window drops it otherwise).
  for (const r of curated) assert.equal(upcomingCurated([r], r.date).length, 1, r.name);
});

test("refreshRaces keeps stored calendar races when the calendar fails", async () => {
  const stored = { races: [
    { id: "tsg-a", name: "Old calendar race", date: "2027-01-10", source: "Triathlon Singapore" },
    { id: "tsg-b", name: "Passed race", date: "2026-01-10", source: "Triathlon Singapore" },
    { id: "cur-x", name: "Stale curated", date: "2027-01-11", source: "Official race page" },
  ] };
  let put = null;
  const env = { RACES: { get: async () => stored, put: async (_k, v) => { put = JSON.parse(v); } } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500 });
  try {
    const out = await refreshRaces(env, Date.parse("2026-12-07T00:00:00Z"));
    const names = out.races.map((r) => r.name);
    assert.ok(names.includes("Old calendar race"));
    assert.ok(!names.includes("Passed race"));
    assert.ok(!names.includes("Stale curated"));
    assert.equal(out.races.length, upcomingCurated(curated, "2026-12-07").length + 1);
    assert.deepEqual(put, out);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// A couple of international entries for the window and new-field tests (the real list is curated by hand).
const FIXTURE = [
  { id: "cur-hokkaido", name: "IRONMAN Japan South Hokkaido", date: "2027-09-12", sport: "triathlon", race_type: "ironman", location: "Hokuto, Hokkaido", country: "jp", url: "https://example.org/hokkaido", course_notes: "  Cool, hilly bike;\n rolling run.  ", bike_elevation_m: 2149.6 },
  { id: "cur-bintan", name: "IRONMAN 70.3 Bintan", date: "2027-08-15", sport: "triathlon", race_type: "70.3", location: "Bintan", country: "Indonesia", url: "https://example.org/bintan", course_notes: "x".repeat(400), bike_elevation_m: 9000 },
  { id: "cur-past", name: "Past race", date: "2026-12-01", sport: "run", country: "SG" },
  { id: "cur-far", name: "Too far ahead", date: "2028-01-01", sport: "run", country: "AU" },
];
const DEC16 = Date.parse("2026-12-16T04:00:00Z"); // 12:00 in Singapore

test("the window keeps today up to 365 days ahead", () => {
  assert.equal(addDays("2026-12-16", 365), "2027-12-16");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.ok(inWindow({ date: "2026-12-16" }, "2026-12-16"));
  assert.ok(inWindow({ date: "2027-12-16" }, "2026-12-16"));
  assert.ok(!inWindow({ date: "2027-12-17" }, "2026-12-16"));
  assert.ok(!inWindow({ date: "2026-12-15" }, "2026-12-16"));
  assert.ok(!inWindow(null, "2026-12-16"));
});

test("upcomingCurated drops past and far-off races and cleans the new fields", () => {
  const out = upcomingCurated(FIXTURE, "2026-12-16");
  assert.deepEqual(out.map((r) => r.id), ["cur-hokkaido", "cur-bintan"]);
  assert.equal(out[0].country, "JP");
  assert.equal(out[0].course_notes, "Cool, hilly bike; rolling run.");
  assert.equal(out[0].bike_elevation_m, 2150);
  assert.equal(out[1].country, "", "a country name isn't an ISO code");
  assert.equal(out[1].course_notes.length, 300);
  assert.equal(out[1].bike_elevation_m, null);
});

test("field cleaners", () => {
  assert.equal(cleanCountry(" sg "), "SG");
  assert.equal(cleanCountry("JPN"), "");
  assert.equal(cleanCountry(81), "");
  assert.equal(cleanCourseNotes(null), "");
  assert.equal(cleanElevation(0), 0);
  assert.equal(cleanElevation(5000), 5000);
  assert.equal(cleanElevation(-1), null);
  assert.equal(cleanElevation("800"), null);
});

test("buildRaceList keeps calendar races inside the window too", async () => {
  const far = TABLE.replace("</table>", "<tr><td>05 March 2028</td><td>Far Away Duathlon</td><td>Run &#8211; Bike &#8211; Run</td><td></td><td></td></tr></table>");
  const list = await buildRaceList(DEC16, async () => ({ ok: true, json: async () => [{ content: { rendered: far } }] }), FIXTURE);
  assert.equal(list.today, "2026-12-16");
  assert.ok(!list.races.some((r) => r.name === "Far Away Duathlon"));
  assert.ok(!list.races.some((r) => r.id === "cur-far" || r.id === "cur-past"));
  assert.equal(list.races.find((r) => r.id === "cur-hokkaido").country, "JP");
  assert.equal(typeof list.updated, "string");
});

test("secondsToSgMidnight and racesMaxAge never outlive Singapore midnight", () => {
  assert.equal(secondsToSgMidnight(Date.parse("2026-12-16T16:00:00Z")), 86400, "exactly midnight: a full day to the next");
  assert.equal(secondsToSgMidnight(Date.parse("2026-12-16T15:59:00Z")), 60);
  assert.equal(secondsToSgMidnight(DEC16), 12 * 3600);
  assert.equal(racesMaxAge(DEC16), 3600);
  assert.equal(racesMaxAge(Date.parse("2026-12-16T15:50:00Z")), 600);
  assert.equal(racesMaxAge(Date.parse("2026-12-16T15:59:59.500Z")), 1);
});

const memKV = (init = null) => {
  let v = init;
  return { puts: 0, async get() { return v; }, async put(_k, s) { this.puts++; v = JSON.parse(s); }, peek: () => v };
};

test("racesResponse trims a stored list to the window and caches until midnight at most", async () => {
  const RACES = memKV({ updated: "2026-12-15T16:00:00.000Z", today: "2026-12-16", races: [
    { id: "a", name: "Yesterday", date: "2026-12-15" }, { id: "b", name: "Late tonight", date: "2026-12-16" },
    { id: "c", name: "Next year", date: "2027-12-16" }, { id: "d", name: "Too far", date: "2027-12-17" },
  ] });
  const late = Date.parse("2026-12-16T15:30:00Z"); // 23:30 in Singapore
  const res = await racesResponse({ RACES }, { "access-control-allow-origin": "*" }, late);
  assert.equal(res.headers.get("cache-control"), "public, max-age=1800");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = await res.json();
  assert.deepEqual(body.races.map((r) => r.id), ["b", "c"]);
  assert.equal(body.updated, "2026-12-15T16:00:00.000Z");
  // After midnight the same stored list loses today's race.
  const next = await (await racesResponse({ RACES }, {}, Date.parse("2026-12-16T16:05:00Z"))).json();
  assert.deepEqual(next.races.map((r) => r.id), ["c", "d"], "the window moves on a day too");
  assert.equal(next.today, "2026-12-17");
});

test("racesResponse caches yesterday's list for a minute only, so the midnight rebuild shows up soon", async () => {
  const RACES = memKV({ updated: "2026-12-15T16:00:00.000Z", today: "2026-12-16", races: [] });
  const res = await racesResponse({ RACES }, {}, Date.parse("2026-12-16T16:00:05Z")); // 00:00:05 SGT, cron not done
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
});

test("cronJobs: midnight rebuilds races, the morning cron sends the message", () => {
  assert.deepEqual(cronJobs(MIDNIGHT_CRON), { daily: false, races: "always" });
  assert.deepEqual(cronJobs(MORNING_CRON), { daily: true, races: "if-stale" });
  assert.deepEqual(cronJobs(undefined), { daily: true, races: "always" });
  assert.equal(MIDNIGHT_CRON, "0 16 * * *");
});

test("refreshRacesIfStale only rebuilds a list that wasn't built today", async () => {
  const fetchFail = async () => ({ ok: false, status: 500 });
  const fresh = memKV({ today: "2026-12-16", races: [] });
  assert.equal(await refreshRacesIfStale({ RACES: fresh }, DEC16, fetchFail), null);
  assert.equal(fresh.puts, 0);
  const stale = memKV({ today: "2026-12-15", races: [] });
  const out = await refreshRacesIfStale({ RACES: stale }, DEC16, fetchFail);
  assert.equal(out.today, "2026-12-16");
  assert.equal(stale.puts, 1);
  // Built today, but a source failed at midnight: the morning run tries again.
  const partial = memKV({ today: "2026-12-16", races: [], notes: ["Triathlon Singapore calendar unavailable: HTTP 500"] });
  assert.ok(await refreshRacesIfStale({ RACES: partial }, DEC16, fetchFail));
  assert.equal(partial.puts, 1);
});

/** Run the Worker's scheduled() for a cron; returns the KV and how runDaily fared (it fails without Firestore). */
async function runCron(cron, stored, at = DEC16) {
  const RACES = memKV(stored);
  const waits = [];
  const errors = [];
  const realFetch = globalThis.fetch, realErr = console.error;
  globalThis.fetch = async () => ({ ok: false, status: 500 });
  console.error = (msg) => errors.push(String(msg));
  try {
    await worker.scheduled({ cron, scheduledTime: at }, { RACES }, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  } finally {
    globalThis.fetch = realFetch;
    console.error = realErr;
  }
  return { RACES, errors, jobs: waits.length };
}

test("scheduled: the midnight cron rebuilds the race list and sends no message", async () => {
  const at = Date.parse("2026-12-16T16:00:00Z");
  const { RACES, errors, jobs } = await runCron(MIDNIGHT_CRON, { today: "2026-12-16", races: [] }, at);
  assert.equal(jobs, 1);
  assert.equal(RACES.puts, 1);
  assert.equal(RACES.peek().today, "2026-12-17");
  assert.ok(!errors.some((e) => /daily message/.test(e)));
});

test("scheduled: the morning cron sends the message and skips a fresh race list", async () => {
  const { RACES, errors, jobs } = await runCron(MORNING_CRON, { today: "2026-12-16", races: [] });
  assert.equal(jobs, 2);
  assert.equal(RACES.puts, 0);
  assert.ok(errors.some((e) => /daily message failed/.test(e)), "runDaily ran (and failed here without Firestore)");
});

test("scheduled: a failing morning message doesn't stop a backup race rebuild", async () => {
  const { RACES, errors } = await runCron(MORNING_CRON, { today: "2026-12-15", races: [] });
  assert.equal(RACES.puts, 1);
  assert.ok(errors.some((e) => /daily message failed/.test(e)));
  assert.ok(!errors.some((e) => /race refresh failed/.test(e)));
});
