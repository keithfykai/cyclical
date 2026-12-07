import test from "node:test";
import assert from "node:assert/strict";
import { parseRaceDate, formatSport, raceTypeFor, parseTsgCalendar, upcomingCurated, buildRaceList } from "../src/races.js";

const TABLE = `
<table><tr><th>DATE</th><th>EVENT</th><th>FORMAT</th><th>WEBSITE</th><th>REMARKS</th></tr>
<tr><td>24 January 2027</td><td>Metasprint Series Aquathlon</td><td>Swim &#8211; Run</td><td><a href="https://www.metasprintseries.com/">site</a></td><td></td></tr>
<tr><td>10-11 April 2027</td><td>T100 Singapore &#8211; Triathlon</td><td>Swim &#8211; Bike &#8211; Run</td><td><a href="https://t100triathlon.com/singapore/participate/">x</a></td><td></td></tr>
<tr><td>10-11 April 2027</td><td>T100 Singapore &#8211; Triathlon</td><td>Swim &#8211; Bike &#8211; Run</td><td></td><td></td></tr>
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
  ]);
  assert.equal(races[0].url, "https://www.metasprintseries.com/");
  assert.equal(races[1].location, "Singapore");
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
  assert.equal(ok.races.length, 2);
  assert.deepEqual(ok.notes, []);
  const bad = await buildRaceList(Date.parse("2026-12-03T00:00:00Z"), async () => ({ ok: false, status: 503 }));
  assert.equal(bad.races.length, 0);
  assert.match(bad.notes[0], /503/);
});
