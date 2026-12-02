import test from "node:test";
import assert from "node:assert/strict";
import { makeSeeds, addClimb, offsetPoint, haversine, loopShape } from "../lib.js";

const S = [103.8198, 1.3521];
const want = (km, gain = 0) => ({ distance: km * 1000, gain, pathWeight: 0.6 });

test("makeSeeds: a finish within 250 m is built as a loop that still ends at the finish", () => {
  const F = offsetPoint(S, 90, 200);
  const seeds = makeSeeds(S, F, want(30), 0);
  assert.equal(seeds.length, 6);
  for (const s of seeds) {
    assert.equal(s.label, "Loop");
    assert.deepEqual(s.end, F);
  }
});

test("makeSeeds: loops with no finish end at the start", () => {
  const seeds = makeSeeds(S, null, want(30), 0);
  assert.equal(seeds.length, 6);
  for (const s of seeds) assert.deepEqual(s.end, S);
});

test("makeSeeds: loop waypoint count grows with distance, alternating direction and bearing", () => {
  assert.equal(makeSeeds(S, null, want(10), 0)[0].shape(1000).length, 3);
  assert.equal(makeSeeds(S, null, want(30), 0)[0].shape(1000).length, 4);
  assert.equal(makeSeeds(S, null, want(80), 0)[0].shape(1000).length, 5);
  const seeds = makeSeeds(S, null, want(30), 10);
  assert.deepEqual(seeds[0].shape(1000), loopShape(S, 1000, 10, 4, true));
  assert.deepEqual(seeds[1].shape(1000), loopShape(S, 1000, 70, 4, false));
});

test("makeSeeds: hill seeds only when a climb target is set", () => {
  assert.equal(makeSeeds(S, null, want(30), 0).filter((s) => s.hill).length, 0);
  assert.equal(makeSeeds(S, null, want(30, 200), 0).filter((s) => s.hill).length, 3);
});

test("makeSeeds: point-to-point near the direct distance gives only a direct seed", () => {
  const F = offsetPoint(S, 90, 10000);
  const seeds = makeSeeds(S, F, want(11));
  assert.equal(seeds.length, 1);
  assert.equal(seeds[0].direct, true);
  assert.deepEqual(seeds[0].shape(5000), []);
  assert.deepEqual(seeds[0].end, F);
});

test("makeSeeds: point-to-point well above the direct distance gives detours on both sides", () => {
  const F = offsetPoint(S, 90, 10000);
  const seeds = makeSeeds(S, F, want(30, 100));
  assert.equal(seeds.length, 4);
  assert.ok(seeds.every((s) => s.label === "Detour" && s.end === F));
  assert.deepEqual(seeds.map((s) => s.shape(2000).length), [2, 3, 2, 3]);
  assert.deepEqual(seeds.map((s) => s.hill), [false, true, false, true]);
  // Between 1.2x and 1.3x the direct distance both kinds are tried.
  assert.equal(makeSeeds(S, F, want(12.5)).length, 5);
});

const CLIMBS = [{ name: "Near hill", p: offsetPoint(S, 0, 2000) }, { name: "Far hill", p: offsetPoint(S, 180, 20000) }];

test("addClimb swaps the nearest waypoint for a climb within reach", () => {
  const wps = [offsetPoint(S, 0, 1500), offsetPoint(S, 90, 1500), offsetPoint(S, 270, 1500)];
  const r = addClimb(wps, want(10), CLIMBS);
  assert.equal(r.climb, "Near hill");
  assert.deepEqual(r.wps[0], CLIMBS[0].p);
  assert.deepEqual(r.wps.slice(1), wps.slice(1));
  assert.notEqual(r.wps, wps); // input left untouched
  assert.ok(haversine(wps[0], CLIMBS[0].p) > 100);
});

test("addClimb leaves waypoints alone when no climb is within reach, or there are none", () => {
  const wps = [offsetPoint(S, 90, 20000)];
  assert.deepEqual(addClimb(wps, want(10), CLIMBS), { wps, climb: null });
  assert.deepEqual(addClimb([], want(10), CLIMBS), { wps: [], climb: null });
});

test("addClimb reach grows with the target distance", () => {
  const wps = [offsetPoint(S, 180, 12000)];
  assert.equal(addClimb(wps, want(10), CLIMBS).climb, null); // 8 km away, reach 3.3 km
  assert.equal(addClimb(wps, want(30), CLIMBS).climb, "Far hill"); // reach 10 km
});
