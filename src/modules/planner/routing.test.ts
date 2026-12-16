import { describe, expect, it } from "vitest";
import type { LngLat } from "../../lib/index.ts";
import type { Route, Want } from "../../app/types.ts";
import { addClimb, makeSeeds, pickTop, pool, seedAttempts } from "./routing.ts";

const start: LngLat = [103.85, 1.3];
const want = (o: Partial<Want> = {}): Want => ({ distance: 30000, gain: 0, pathWeight: 0.6, ...o });

describe("makeSeeds", () => {
  it("makes six loop seeds with no finish, alternate ones hilly when climbing is wanted", () => {
    const seeds = makeSeeds(start, null, want({ gain: 100 }), () => 0);
    expect(seeds).toHaveLength(6);
    expect(seeds.every((s) => s.label === "Loop" && s.end === start)).toBe(true);
    expect(seeds.map((s) => !!s.hill)).toEqual([false, true, false, true, false, true]);
  });
  it("treats a finish within 250 m as a loop", () => {
    expect(makeSeeds(start, [103.851, 1.3], want(), () => 0)[0].label).toBe("Loop");
  });
  it("offers Direct only when the target is under 1.3x the straight line, detours above 1.2x", () => {
    const end: LngLat = [103.95, 1.3]; // ~11 km away
    const short = makeSeeds(start, end, want({ distance: 14000 }), () => 0);
    expect(short.map((s) => s.label)).toEqual(["Direct", "Detour", "Detour", "Detour", "Detour"]);
    const long = makeSeeds(start, end, want({ distance: 40000 }), () => 0);
    expect(long.every((s) => s.label === "Detour")).toBe(true);
    expect(long).toHaveLength(4);
  });
  it("uses more loop shaping points for sheltered runs", () => {
    const pts = makeSeeds(start, null, want({ distance: 10000, shelter: true }), () => 0)[0].shape(2000);
    expect(pts).toHaveLength(6);
    expect(makeSeeds(start, null, want({ distance: 10000 }), () => 0)[0].shape(2000)).toHaveLength(3);
  });
});

describe("addClimb", () => {
  it("swaps the waypoint nearest a climb for the climb", () => {
    const wps: LngLat[] = [[103.818, 1.275], [103.9, 1.35]];
    const r = addClimb(wps, want());
    expect(r.climb).toBe("Mount Faber Road");
    expect(r.wps[0]).toEqual([103.8178, 1.2737]);
  });
  it("leaves waypoints alone with no climb in reach", () => {
    const wps: LngLat[] = [[104.0, 1.38]];
    expect(addClimb(wps, want({ distance: 3000 }))).toEqual({ wps, climb: null });
  });
});

describe("pool", () => {
  it("keeps order, caps concurrency and turns failures into null", async () => {
    let inFlight = 0, peak = 0;
    const task = (v: number, fail = false) => async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (fail) throw new Error("x");
      return v;
    };
    const out = await pool([task(1), task(2, true), task(3), task(4), task(5)], 3);
    expect(out).toEqual([1, null, 3, 4, 5]);
    expect(peak).toBe(3);
  });
});

describe("pickTop", () => {
  const r = (distance: number, coverage: number) => ({ distance, coverage }) as Route;
  it("drops near-duplicates and keeps three", () => {
    const out = pickTop([r(30000, 0.5), r(30100, 0.51), r(30100, 0.6), r(31000, 0.5), r(32000, 0.5)]);
    expect(out.map((x) => [x.distance, x.coverage])).toEqual([[30000, 0.5], [30100, 0.6], [31000, 0.5]]);
  });
});

describe("seedAttempts", () => {
  it("gives long rides an extra try", () => {
    expect(seedAttempts({ distance: 30000 })).toBe(3);
    expect(seedAttempts({ distance: 100000 })).toBe(4);
  });
});
