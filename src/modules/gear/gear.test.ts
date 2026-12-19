import { describe, expect, it } from "vitest";
import { cleanGear, gearKm, wear } from "./gear.ts";
import type { GearItem } from "./gear.ts";

const day = (d: string) => Date.parse(`${d}T08:00:00+08:00`);
const shoes: GearItem = { id: "s", name: "Pegasus", kind: "shoes", sport: "run", startKm: 100, since: "2026-12-10", limitKm: 700, primary: true, retired: false };
const acts = [
  { type: "running" as const, distance: 10, startTime: day("2026-12-09") }, // before it was added
  { type: "running" as const, distance: 8.4, startTime: day("2026-12-10") },
  { type: "trail_running" as const, distance: 12, startTime: day("2026-12-12") },
  { type: "cycling" as const, distance: 60, startTime: day("2026-12-12") }, // another sport
];

describe("gear", () => {
  it("counts its sport's workouts since it was added, only while it's the main item", () => {
    expect(gearKm(shoes, acts)).toBe(120.4);
    expect(gearKm({ ...shoes, primary: false }, acts)).toBe(100);
    expect(gearKm({ ...shoes, retired: true }, acts)).toBe(100);
    expect(gearKm({ ...shoes, id: "b", kind: "bike", sport: "ride", startKm: 0 }, acts)).toBe(60);
  });

  it("warns near and past the replacement distance", () => {
    expect(wear(500, 700)).toBe("ok");
    expect(wear(640, 700)).toBe("soon");
    expect(wear(701, 700)).toBe("replace");
    expect(wear(5000)).toBeNull();
  });

  it("cleans stored lists: bad items out, one main item per sport, retired items never main", () => {
    const out = cleanGear([
      shoes, { ...shoes, id: "t", name: "Second pair" }, { ...shoes, id: "r", name: "Old", retired: true },
      { id: "x" }, { id: "y", name: "  " }, "junk", { ...shoes, id: "w", name: "Odd", kind: "jetpack", sport: "fly", startKm: -5 },
    ]);
    expect(out.map((g) => [g.id, g.primary])).toEqual([["s", true], ["t", false], ["r", false], ["w", false]]);
    expect(out[3]).toMatchObject({ kind: "other", sport: "run", startKm: 0 });
    expect(cleanGear("nope")).toEqual([]);
  });
});
