import test from "node:test";
import assert from "node:assert/strict";
import { fillGaps } from "../lib.js";

test("fillGaps interpolates across interior gaps", () => {
  assert.deepEqual(fillGaps([10, NaN, NaN, 40]), [10, 20, 30, 40]);
  assert.deepEqual(fillGaps([5, undefined, 5]), [5, 5, 5]);
});

test("fillGaps extends the nearest known value over gaps at either end", () => {
  assert.deepEqual(fillGaps([NaN, NaN, 50, 60, NaN]), [50, 50, 50, 60, 60]);
});

test("fillGaps returns a copy and leaves complete data unchanged", () => {
  const v = [1, 2, 3];
  const out = fillGaps(v);
  assert.deepEqual(out, v);
  assert.notEqual(out, v);
  const gappy = [1, NaN, 3];
  fillGaps(gappy);
  assert.ok(Number.isNaN(gappy[1]));
});

test("fillGaps returns null when no value is known", () => {
  assert.equal(fillGaps([NaN, Infinity]), null);
  assert.equal(fillGaps([]), null);
});
