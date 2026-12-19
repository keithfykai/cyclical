import { describe, expect, it } from "vitest";
import type { DailyWellness } from "../../app/types.ts";
import { addDay, distanceTile, hoursText, hrvTile, rhrTile, sleepTile, vo2Tile } from "./glance.ts";

const today = "2026-12-20";
/** `n` days ending today, each from `f(i)` (i = 0 is today). */
const days = (n: number, f: (i: number) => Partial<DailyWellness>) => Array.from({ length: n }, (_, i) => ({ date: addDay(today, -i), ...f(i) }));

describe("At a glance tiles", () => {
  it("sleep: status in words and minutes against your normal", () => {
    const t = sleepTile(days(14, (i) => ({ sleepSeconds: (i === 0 ? 7.55 : 7) * 3600 })), today);
    expect(t).toMatchObject({ value: "7h 33", status: "Well rested", tone: "good", note: "↑ 33 min vs your normal" });
    expect(t.bars).toHaveLength(7);
    expect(t.normal).toBeCloseTo(7);
    expect(sleepTile(days(3, () => ({ sleepSeconds: 5.5 * 3600 })), today)).toMatchObject({ status: "Short", tone: "warn" });
    expect(sleepTile([], today)).toMatchObject({ value: null, tone: "none", status: "No data" });
  });

  it("HRV: below usual is a warning, and a short history says so", () => {
    expect(hrvTile(days(10, (i) => ({ hrv: i === 0 ? 40 : 50 })), today)).toMatchObject({ value: "40", status: "Below usual", tone: "warn", note: "↓ 20% vs your normal" });
    expect(hrvTile(days(10, () => ({ hrv: 50 })), today)).toMatchObject({ status: "Normal", note: "Right at your normal" });
    expect(hrvTile(days(2, () => ({ hrv: 50 })), today)).toMatchObject({ status: "Building" });
  });

  it("resting HR: a few beats up is elevated; yesterday's value says when it's from", () => {
    expect(rhrTile(days(10, (i) => ({ restingHeartRate: i === 0 ? 54 : 48 })), today)).toMatchObject({ value: "54", status: "Elevated", tone: "warn", note: "↑ 6 bpm vs your normal" });
    const y = rhrTile(days(10, (i) => (i === 0 ? {} : { restingHeartRate: 48 })), today);
    expect(y.note).toMatch(/from yesterday/);
  });

  it("VO2 max: a level in words and the change over two months", () => {
    expect(vo2Tile(days(45, (i) => ({ vo2Max: i === 0 ? 50 : i > 31 ? 48 : undefined })), today)).toMatchObject({ value: "50", status: "Excellent", note: "↑ 2 in the last 2 months" });
  });

  it("distance: total, workouts and the week before", () => {
    expect(distanceTile([0, 10, 0, 5, 0, 20, 5], 50, 4)).toMatchObject({ value: "40", status: "4 workouts", note: "↓ 20% vs the week before" });
    expect(distanceTile([0, 0, 0, 0, 0, 0, 0], 0, 0)).toMatchObject({ tone: "none", note: "No workouts synced this week" });
    expect(hoursText(7.55)).toBe("7h 33");
  });
});
