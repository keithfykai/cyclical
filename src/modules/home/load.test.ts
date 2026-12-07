import { describe, expect, it } from "vitest";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { DAY_MS } from "../training/analytics.ts";
import {
  averageZone, bandFromChronic, bandPosition, classifyFocus, gaugePosition, loadFocus, loadSeries, projectWeek,
  sgStartOfWeek, sgWeekLabel, sgWeekStarts,
} from "./load.ts";

describe("Singapore weeks", () => {
  it("start on Monday 00:00 SGT whatever the browser's time zone", () => {
    expect(sgStartOfWeek(NOW)).toBe(MONDAY);
    expect(sgStartOfWeek(MONDAY)).toBe(MONDAY);
    expect(sgStartOfWeek(MONDAY - 1)).toBe(MONDAY - 7 * DAY_MS); // Sunday 23:59:59 SGT
    // Sunday 20:00 UTC is already Monday 04:00 in Singapore.
    expect(sgStartOfWeek(Date.parse("2026-12-06T20:00:00Z"))).toBe(MONDAY);
    expect(sgWeekLabel(MONDAY)).toBe("12-07");
    const w = sgWeekStarts(3, NOW);
    expect(w).toEqual([MONDAY - 14 * DAY_MS, MONDAY - 7 * DAY_MS, MONDAY]);
  });
});

const NOW = Date.parse("2026-12-09T12:00:00+08:00"); // Wednesday 9 Dec 2026, noon in Singapore
const MONDAY = Date.parse("2026-12-07T00:00:00+08:00");

let n = 0;
function act(p: Partial<TrainingActivity> & { at: number }): TrainingActivity {
  const { at, ...rest } = p;
  return { id: `a${n++}`, name: "x", type: "running", startTime: at, endTime: at, distance: 0, duration: 3600, avgPace: 0, source: "garmin", ...rest };
}
/** Noon on the Tuesday of the week `k` weeks before this one. */
const weekAgo = (k: number) => MONDAY + (1 - 7 * k) * DAY_MS + 12 * 3_600_000;

describe("band", () => {
  it("is 0.8–1.3 × chronic, null without load", () => {
    expect(bandFromChronic(100)).toEqual({ low: 80, high: 130 });
    expect(bandFromChronic(0)).toBeNull();
    expect(bandFromChronic(NaN)).toBeNull();
  });
  it("positions values", () => {
    const b = { low: 80, high: 130 };
    expect(bandPosition(50, b)).toBe("below");
    expect(bandPosition(80, b)).toBe("in");
    expect(bandPosition(130, b)).toBe("in");
    expect(bandPosition(131, b)).toBe("above");
    expect(bandPosition(10, null)).toBeNull();
  });
});

describe("loadSeries", () => {
  it("is empty-safe", () => {
    const s = loadSeries([], 12, NOW);
    expect(s.weeks).toHaveLength(12);
    expect(s.weeks.every((w) => w.total === 0 && w.band === null)).toBe(true);
    expect(s.basis).toBe("minutes");
  });

  it("stacks by sport, bands from the 4 weeks before, and flags the current week", () => {
    const acts: TrainingActivity[] = [];
    // 16 weeks of one 100-load ride per week; 2 weeks ago a big 300-load week.
    for (let k = 15; k >= 1; k--) acts.push(act({ at: weekAgo(k), type: "cycling", trainingLoad: k === 2 ? 300 : 100 }));
    acts.push(act({ at: weekAgo(0), type: "running", trainingLoad: 40 }));
    acts.push(act({ at: weekAgo(0) + 3600_000, type: "swimming", trainingLoad: 20 }));
    const s = loadSeries(acts, 12, NOW);
    expect(s.basis).toBe("garmin");
    const cur = s.weeks[11]!;
    expect(cur.current).toBe(true);
    expect(cur.bySport).toEqual({ ride: 0, run: 40, swim: 20, other: 0 });
    expect(cur.total).toBe(60);
    // Prior 4 weeks: 100, 300, 100, 100 → chronic 150 → band 120–195.
    expect(cur.band).toEqual({ low: 120, high: 195 });
    expect(cur.position).toBe("below");
    // Wednesday noon: 2.5 days elapsed → 60 × 7 / 2.5 = 168.
    expect(cur.projected).toBe(168);
    // Two weeks ago: 300 against chronic 100 → above.
    expect(s.weeks[9]!.total).toBe(300);
    expect(s.weeks[9]!.position).toBe("above");
    expect(s.weeks[8]!.position).toBe("in");
    expect(s.weeks[8]!.projected).toBeNull();
    expect(s.weeks.filter((w) => w.current)).toHaveLength(1);
  });

  it("hides bands not covered by synced history", () => {
    const acts = [3, 2, 1].map((k) => act({ at: weekAgo(k), trainingLoad: 50 }));
    const s = loadSeries(acts, 12, NOW);
    expect(s.weeks.every((w) => w.band === null)).toBe(true);
  });

  it("falls back to minutes", () => {
    const s = loadSeries([act({ at: weekAgo(0), duration: 45 * 60 })], 12, NOW);
    expect(s.basis).toBe("minutes");
    expect(s.weeks[11]!.total).toBe(45);
    expect(s.weeks[11]!.minutes).toBe(45);
  });

  it("ignores future activities", () => {
    const s = loadSeries([act({ at: NOW + DAY_MS, trainingLoad: 99 })], 12, NOW);
    expect(s.weeks[11]!.total).toBe(0);
  });
});

describe("projectWeek", () => {
  it("scales a partial week after two days", () => {
    expect(projectWeek(100, 1 * DAY_MS)).toBeNull();
    expect(projectWeek(100, 3.5 * DAY_MS)).toBe(200);
    expect(projectWeek(100, 8 * DAY_MS)).toBe(100);
    expect(projectWeek(0, 4 * DAY_MS)).toBeNull();
  });
});

describe("gaugePosition", () => {
  it("maps 0–2 to 0–1 and clamps", () => {
    expect(gaugePosition(1)).toBe(0.5);
    expect(gaugePosition(0.8)).toBeCloseTo(0.4);
    expect(gaugePosition(3)).toBe(1);
    expect(gaugePosition(-1)).toBe(0);
    expect(gaugePosition(null)).toBeNull();
    expect(gaugePosition(NaN)).toBeNull();
  });
});

describe("classifyFocus", () => {
  it("uses Training Effect", () => {
    expect(classifyFocus({ aerobicTrainingEffect: 2.5, anaerobicTrainingEffect: 0.5 })).toBe("lowAerobic");
    expect(classifyFocus({ aerobicTrainingEffect: 3.4, anaerobicTrainingEffect: 1.0 })).toBe("highAerobic");
    expect(classifyFocus({ aerobicTrainingEffect: 3.0, anaerobicTrainingEffect: 2.5 })).toBe("anaerobic");
    // Big aerobic session with a little anaerobic: stays high aerobic.
    expect(classifyFocus({ aerobicTrainingEffect: 4.5, anaerobicTrainingEffect: 2.0 })).toBe("highAerobic");
    expect(classifyFocus({ anaerobicTrainingEffect: 2.2 })).toBe("anaerobic");
  });
  it("falls back to HR zones, then low aerobic", () => {
    const z = (a: number, b: number, c: number, d: number, e: number) => ({ zone1: a, zone2: b, zone3: c, zone4: d, zone5: e });
    expect(classifyFocus({ hrZones: z(600, 3000, 0, 0, 0) })).toBe("lowAerobic");
    expect(classifyFocus({ hrZones: z(0, 600, 1200, 1200, 0) })).toBe("highAerobic");
    expect(classifyFocus({ hrZones: z(0, 0, 0, 300, 900) })).toBe("anaerobic");
    expect(classifyFocus({ hrZones: z(0, 0, 0, 0, 0) })).toBe("lowAerobic");
    expect(classifyFocus({})).toBe("lowAerobic");
  });
  it("averages zones by time", () => {
    expect(averageZone({ zone1: 0, zone2: 100, zone3: 0, zone4: 100, zone5: 0 })).toBe(3);
    expect(averageZone(undefined)).toBeNull();
  });
});

describe("loadFocus", () => {
  it("is null without load", () => {
    expect(loadFocus([], NOW)).toBeNull();
  });
  it("splits load and names the biggest shortage", () => {
    const acts = [
      act({ at: NOW - 2 * DAY_MS, trainingLoad: 300, aerobicTrainingEffect: 2.5 }),
      act({ at: NOW - 5 * DAY_MS, trainingLoad: 60, aerobicTrainingEffect: 3.0, anaerobicTrainingEffect: 2.5 }),
      act({ at: NOW - 9 * DAY_MS, trainingLoad: 40, aerobicTrainingEffect: 3.5 }),
      act({ at: NOW - 40 * DAY_MS, trainingLoad: 999, aerobicTrainingEffect: 4 }), // outside 28 days
    ];
    const f = loadFocus(acts, NOW)!;
    expect(f.total).toBe(400);
    expect(f.load).toEqual({ lowAerobic: 300, highAerobic: 40, anaerobic: 60 });
    expect(f.share.highAerobic).toBeCloseTo(0.1);
    expect(f.shortage).toBe("highAerobic");
    expect(f.hint).toMatch(/high aerobic/i);
  });
  it("reports balance", () => {
    const acts = [
      act({ at: NOW - 1 * DAY_MS, trainingLoad: 55, aerobicTrainingEffect: 2 }),
      act({ at: NOW - 2 * DAY_MS, trainingLoad: 30, aerobicTrainingEffect: 3.5 }),
      act({ at: NOW - 3 * DAY_MS, trainingLoad: 15, aerobicTrainingEffect: 2.5, anaerobicTrainingEffect: 3 }),
    ];
    expect(loadFocus(acts, NOW)!.shortage).toBeNull();
  });
});
