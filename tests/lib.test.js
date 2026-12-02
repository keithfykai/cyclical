import test from "node:test";
import assert from "node:assert/strict";
import {
  haversine, resample, buildSegmentIndex, coverage, flagRuns, retraceFraction,
  loopShape, arcShape, polyLength, solveScale, rescale, decodeTerrainRGB, lonLatToTile,
  smooth, elevationGain, scoreRoute, regionFor, areasAlong, isWet, toGPX, offsetPoint,
  buildPointGrid, nearestPoint, trimSpurs, lineLength, weatherEmoji, parsePace, formatPace,
} from "../lib.js";

const S = [103.8198, 1.3521];

test("haversine: 0.01 deg of latitude is about 1.1 km", () => {
  const d = haversine([103.8, 1.35], [103.8, 1.36]);
  assert.ok(Math.abs(d - 1112) < 5, d);
});

test("resample keeps both ends and spaces points evenly", () => {
  const line = [S, offsetPoint(S, 90, 1000)];
  const s = resample(line, 100);
  assert.equal(s.length, 11);
  assert.ok(Math.abs(s.at(-1).d - 1000) < 2);
  assert.ok(Math.abs(haversine(s[3].p, s[4].p) - 100) < 1);
});

test("coverage: points on a path count, points 40 m away do not", () => {
  const path = [S, offsetPoint(S, 90, 500)];
  const idx = buildSegmentIndex([path]);
  const onPath = resample(path, 50);
  assert.equal(coverage(idx, onPath).fraction, 1);
  const parallel = resample([offsetPoint(S, 0, 40), offsetPoint(offsetPoint(S, 0, 40), 90, 500)], 50);
  assert.equal(coverage(idx, parallel).fraction, 0);
  const near = resample([offsetPoint(S, 0, 10), offsetPoint(offsetPoint(S, 0, 10), 90, 500)], 50);
  assert.equal(coverage(idx, near, 15).fraction, 1);
});

test("flagRuns splits a route where it leaves the path", () => {
  const samples = resample([S, offsetPoint(S, 90, 400)], 50);
  const flags = samples.map((_, i) => i < 4);
  const runs = flagRuns(samples, flags);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].properties.on, true);
  assert.equal(runs[1].properties.on, false);
});

test("retraceFraction finds out-and-back spurs but not clean loops", () => {
  const out = offsetPoint(S, 90, 1000);
  const spur = resample([S, out, S], 25);
  assert.ok(retraceFraction(spur) > 0.8);
  const loop = resample([S, ...loopShape(S, 500, 0, 30), S], 25);
  assert.ok(retraceFraction(loop) < 0.1);
});

test("loop shape: waypoints sit on a circle through the start", () => {
  const r = 1000;
  const wps = loopShape(S, r, 45, 4);
  const centre = offsetPoint(S, 45, r);
  for (const w of wps) assert.ok(Math.abs(haversine(w, centre) - r) < 5);
});

test("solveScale hits the target straight-line length for loops and arcs", () => {
  const target = 30000;
  const r = solveScale((x) => polyLength(S, loopShape(S, x, 0, 4), S), target, 1.3);
  assert.ok(Math.abs(polyLength(S, loopShape(S, r, 0, 4), S) * 1.3 - target) < 10);
  const E = offsetPoint(S, 90, 8000);
  const b = solveScale((x) => polyLength(S, arcShape(S, E, x, 3), E), target, 1.3);
  assert.ok(Math.abs(polyLength(S, arcShape(S, E, b, 3), E) * 1.3 - target) < 10);
});

test("rescale moves the scale towards the target and stays bounded", () => {
  assert.ok(rescale(1000, 30000, 36000) < 1000);
  assert.ok(rescale(1000, 30000, 24000) > 1000);
  assert.equal(rescale(1000, 30000, 1), 2000);
  assert.equal(rescale(1000, 30000, 0), 1000);
});

test("terrain-rgb decoding and tile maths", () => {
  assert.equal(decodeTerrainRGB(1, 134, 160), 0);
  assert.ok(Math.abs(decodeTerrainRGB(1, 135, 160) - 25.6) < 1e-9);
  const [x, y] = lonLatToTile(103.8198, 1.3521, 14);
  assert.equal(Math.floor(x), 12916);
  assert.equal(Math.floor(y), 8130);
});

test("elevation gain ignores noise below the threshold", () => {
  const noisy = Array.from({ length: 200 }, (_, i) => 10 + (i % 2 ? 1 : -1));
  assert.equal(elevationGain(smooth(noisy, 5), 3).gain, 0);
  const hill = [0, 10, 20, 30, 20, 10, 0, 15, 30];
  const g = elevationGain(hill, 3);
  assert.equal(g.gain, 60);
  assert.equal(g.loss, 30);
});

test("scoreRoute prefers the right distance, then cycling paths", () => {
  const want = { distance: 30000, gain: 0, pathWeight: 0.6 };
  const good = scoreRoute({ distance: 30500, gain: 50, coverage: 0.5 }, want);
  const long = scoreRoute({ distance: 40000, gain: 50, coverage: 0.9 }, want);
  const roads = scoreRoute({ distance: 30500, gain: 50, coverage: 0.1 }, want);
  assert.ok(good < long);
  assert.ok(good < roads);
});

test("weather helpers", () => {
  assert.equal(regionFor([103.7, 1.34]), "west");
  assert.equal(regionFor([103.95, 1.35]), "east");
  assert.ok(isWet("Thundery Showers"));
  assert.ok(!isWet("Partly Cloudy (Day)"));
  const areas = [
    { name: "A", label_location: { longitude: S[0], latitude: S[1] } },
    { name: "B", label_location: { longitude: offsetPoint(S, 90, 5000)[0], latitude: S[1] } },
  ];
  const samples = resample([S, offsetPoint(S, 90, 5000)], 100);
  assert.deepEqual(areasAlong(samples, areas), ["A", "B"]);
});

test("nearestPoint snaps within range only", () => {
  const pg = buildPointGrid([offsetPoint(S, 0, 150), offsetPoint(S, 0, 900)]);
  assert.ok(haversine(nearestPoint(pg, S, 400), offsetPoint(S, 0, 150)) < 1);
  assert.equal(nearestPoint(pg, offsetPoint(S, 180, 2000), 400), null);
});

test("GPX output is well formed and escaped", () => {
  const gpx = toGPX("A & B <loop>", resample([S, offsetPoint(S, 90, 100)], 50), [1, 2, 3]);
  assert.match(gpx, /<name>A &amp; B &lt;loop&gt;<\/name>/);
  assert.equal((gpx.match(/<trkpt/g) || []).length, 3);
  assert.match(gpx, /<ele>3\.0<\/ele>/);
});

test("trimSpurs removes a U-turn spur but keeps the loop and its ends", () => {
  const A = offsetPoint(S, 90, 1000);          // ride east 1 km
  const tip = offsetPoint(A, 0, 300);          // detour 300 m north and straight back
  const B = offsetPoint(A, 90, 1000);          // continue east
  const withSpur = [S, A, tip, A, B];
  const trimmed = trimSpurs(withSpur);
  const len = lineLength(trimmed);
  assert.ok(Math.abs(len - 2000) < 30, `length ${len}`);
  assert.ok(haversine(trimmed[0], S) < 1 && haversine(trimmed.at(-1), B) < 1);
  const loop = resample([S, ...loopShape(S, 800, 0, 40), S], 20).map((s) => s.p);
  assert.ok(Math.abs(lineLength(trimSpurs(loop)) - lineLength(loop)) < 30);
});

test("arcShape orders waypoints from the start side to the finish side", () => {
  const E = offsetPoint(S, 90, 10000);
  const wps = arcShape(S, E, 3000, 3, 1);
  for (let i = 1; i < wps.length; i++) {
    assert.ok(haversine(wps[i], E) < haversine(wps[i - 1], E), `waypoint ${i} should be nearer the finish`);
  }
  assert.ok(haversine(wps[0], S) < haversine(wps[0], E));
});

test("weatherEmoji covers NEA forecast wording", () => {
  assert.equal(weatherEmoji("Thundery Showers"), "⛈️");
  assert.equal(weatherEmoji("Heavy Thundery Showers with Gusty Winds"), "⛈️");
  assert.equal(weatherEmoji("Showers"), "🌦️");
  assert.equal(weatherEmoji("Light Rain"), "🌦️");
  assert.equal(weatherEmoji("Heavy Rain"), "🌧️");
  assert.equal(weatherEmoji("Partly Cloudy (Day)"), "⛅");
  assert.equal(weatherEmoji("Partly Cloudy (Night)"), "☁️");
  assert.equal(weatherEmoji("Cloudy"), "☁️");
  assert.equal(weatherEmoji("Fair (Day)"), "☀️");
  assert.equal(weatherEmoji("Fair (Night)"), "🌙");
  assert.equal(weatherEmoji("Hazy"), "🌫️");
  assert.equal(weatherEmoji("Windy"), "💨");
});

test("running pace parsing and formatting", () => {
  assert.equal(parsePace("5:30"), 5.5);
  assert.equal(parsePace("6"), 6);
  assert.equal(parsePace(" 4:05 "), 4 + 5 / 60);
  assert.ok(Number.isNaN(parsePace("abc")));
  assert.ok(Number.isNaN(parsePace("0:30")));   // faster than any human
  assert.ok(Number.isNaN(parsePace("5:75")));
  assert.equal(formatPace(5.5), "5:30");
  assert.equal(formatPace(5.999), "6:00");
});
