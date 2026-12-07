import test from "node:test";
import assert from "node:assert/strict";
import { parseRaceDate, formatSport, raceTypeFor, inferRace, refreshRaces, sportForRaceType, cleanKm, parseTsgCalendar, upcomingCurated, buildRaceList, SPORTS } from "../src/races.js";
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
  assert.equal(upcomingCurated(curated, "2026-12-07").length, curated.length);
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
