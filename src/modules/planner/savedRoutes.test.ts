import { expect, it } from "vitest";
import { MAX_SAVED, cleanName, defaultName, freeSlot } from "./savedRoutes.ts";

it("uses the first free slot of 50, and none when they're all taken", () => {
  expect(freeSlot([])).toBe("r00");
  expect(freeSlot(["r00", "r01", "r03"])).toBe("r02");
  const all = Array.from({ length: MAX_SAVED }, (_, i) => `r${String(i).padStart(2, "0")}`);
  expect(freeSlot(all.slice(0, 49))).toBe("r49");
  expect(freeSlot(all)).toBeNull();
});
it("names routes sensibly", () => {
  expect(defaultName({ distance: 30120, mode: "ride" }, "East Coast Park, Singapore")).toBe("East Coast Park · 30 km ride");
  expect(defaultName({ distance: 8420, mode: "run" }, "set on the map")).toBe("8.4 km run");
  expect(defaultName({ distance: 120000, mode: "ride", laps: 3 }, null)).toBe("120 km ride (3 laps)");
  expect(cleanName("  Sunday\n\tloop  ")).toBe("Sunday loop");
  expect(cleanName("x".repeat(100))).toHaveLength(80);
});
