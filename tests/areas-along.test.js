import test from "node:test";
import assert from "node:assert/strict";
import { areasAlong, offsetPoint, resample } from "../lib.js";

const S = [103.8198, 1.3521];
const area = (name, p) => ({ name, label_location: { longitude: p[0], latitude: p[1] } });

test("areasAlong lists the finish's area even when it is reached in the last 500 m", () => {
  // Areas A (at the start) and B 2.6 km east meet 1.3 km along. The route ends 1.45 km east,
  // so only its last 150 m is in B and no regular 500 m check lands there.
  const areas = [area("A", S), area("B", offsetPoint(S, 90, 2600))];
  const samples = resample([S, offsetPoint(S, 90, 1450)], 25);
  assert.deepEqual(areasAlong(samples, areas), ["A", "B"]);
});

test("areasAlong keeps riding order and lists each area once", () => {
  const areas = [area("A", S), area("B", offsetPoint(S, 90, 3000))];
  const samples = resample([S, offsetPoint(S, 90, 3000), S], 25);
  assert.deepEqual(areasAlong(samples, areas), ["A", "B"]);
});

test("areasAlong handles no samples, no areas and a single sample", () => {
  assert.deepEqual(areasAlong([], [area("A", S)]), []);
  assert.deepEqual(areasAlong(resample([S, offsetPoint(S, 90, 1000)], 25), []), []);
  assert.deepEqual(areasAlong([{ p: S, d: 0 }], [area("A", S)]), ["A"]);
});
