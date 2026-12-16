import { describe, expect, it } from "vitest";
import type { LngLat } from "../../lib/index.ts";
import type { Route } from "../../app/types.ts";
import { climbNote, lapCount, lapLabel, nearestClimb, repeatLaps } from "./longRide.ts";

describe("lapCount", () => {
  it("offers no laps up to 90 km, then 2, then 3 past 150 km", () => {
    expect(lapCount(60000)).toBe(0);
    expect(lapCount(90000)).toBe(0);
    expect(lapCount(100000)).toBe(2);
    expect(lapCount(150000)).toBe(2);
    expect(lapCount(160000)).toBe(3);
    expect(lapCount(200000)).toBe(3);
    expect(lapCount(NaN)).toBe(0);
  });
});

describe("repeatLaps", () => {
  const A: LngLat = [103.8, 1.3], B: LngLat = [103.81, 1.3], C: LngLat = [103.81, 1.31];
  const lap = {
    coords: [A, B, C, A], distance: 75000, mode: "ride", sheltered: false,
    samples: [{ p: A, d: 0 }, { p: B, d: 25000 }, { p: C, d: 50000 }, { p: A, d: 75000 }],
    elev: [5, 10, 40, 5], flags: [true, true, false, true], coverage: 0.75, pathCov: 0.75, roadCov: null,
    gain: 35, loss: 35, retrace: 0.02, climb: "Mount Faber Road",
  } as Route;

  it("multiplies the totals and repeats the loop without doubling the join", () => {
    const r = repeatLaps(lap, 2);
    expect(r.laps).toBe(2);
    expect(r.distance).toBe(150000);
    expect(r.gain).toBe(70);
    expect(r.loss).toBe(70);
    expect(r.coords).toHaveLength(7);
    expect(r.samples.map((s) => s.d)).toEqual([0, 25000, 50000, 75000, 100000, 125000, 150000]);
    expect(r.elev).toEqual([5, 10, 40, 5, 10, 40, 5]);
    expect(r.flags).toHaveLength(7);
    expect(r.coverage).toBe(0.75);
    expect(r.retrace).toBe(0.02);
  });
  it("leaves one lap as it is", () => {
    expect(repeatLaps(lap, 1)).toBe(lap);
  });
  it("labels lap options and nothing else", () => {
    expect(lapLabel(repeatLaps(lap, 2))).toBe("2 laps of 75.0 km");
    expect(lapLabel({ distance: 200000, laps: 3 })).toBe("3 laps of 66.7 km");
    expect(lapLabel(lap)).toBeNull();
  });
});

describe("climbNote", () => {
  const faber: LngLat = [103.82, 1.28];
  it("says nothing without a target or when the route gets close enough", () => {
    expect(climbNote(0, 50, faber)).toBeNull();
    expect(climbNote(1000, 600, faber)).toBeNull();
  });
  it("suggests repeats of the climb on the route to make up the rest", () => {
    // 1000 m wanted, 357 m found: 643 m short at ~70 m a go.
    const n = climbNote(1000, 357, faber, "Mount Faber Road");
    expect(n).toBe("The most climbing found is 357 m. Add 8–11 repeats of Mount Faber Road (about 70 m each) to reach your climbing target.");
  });
  it("falls back to the climb nearest the start", () => {
    expect(nearestClimb([103.82, 1.385])).toBe("Old Upper Thomson Road");
    expect(climbNote(500, 100, [103.82, 1.385], null)).toMatch(/repeats of Old Upper Thomson Road/);
  });
});
