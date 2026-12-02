import test from "node:test";
import assert from "node:assert/strict";
import { clampKm } from "../lib.js";

test("clampKm caps distances above the maximum", () => {
  assert.equal(clampKm(9999, 3, 200), 200);
  assert.equal(clampKm("201", 3, 200), 200);
});

test("clampKm raises distances below the minimum, blanks and junk to the minimum", () => {
  assert.equal(clampKm(1, 3, 200), 3);
  assert.equal(clampKm("", 3, 200), 3);
  assert.equal(clampKm("abc", 3, 200), 3);
  assert.equal(clampKm(NaN, 3, 200), 3);
  assert.equal(clampKm(-5, 3, 200), 3);
});

test("clampKm leaves values in range alone", () => {
  assert.equal(clampKm(3, 3, 200), 3);
  assert.equal(clampKm(42, 3, 200), 42);
  assert.equal(clampKm(200, 3, 200), 200);
});

test("clampKm lets a point-to-point minimum above the maximum win", () => {
  assert.equal(clampKm(10, 250, 200), 250);
  assert.equal(clampKm(300, 250, 200), 300);
  assert.equal(clampKm(300, 3, NaN), 300);
});
