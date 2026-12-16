import { describe, expect, it } from "vitest";
import { blockHours, seasonTimeline } from "./season.ts";
import type { Season } from "../../lib/index.ts";

const season: Season = {
  title: "Hokkaido",
  phases: [
    { phase: "base", start: "2027-01-01", end: "2027-01-14", weekly_hours: 8 },
    { phase: "build", start: "2027-01-15", end: "2027-01-28" },
  ],
  weeks: [{ week_start: "2027-01-15", hours: 9 }, { week_start: "2027-01-22", hours: 11, recovery: false }],
  milestones: [],
};

describe("seasonTimeline", () => {
  it("splits the season into phase widths and places today", () => {
    const t = seasonTimeline(season, "2027-01-15");
    expect(t.segments.map((s) => s.pct)).toEqual([50, 50]);
    expect(t.segments[0].hours).toBe(8);
    expect(t.todayPct).toBe(50);
    expect(seasonTimeline(season, "2026-12-01").todayPct).toBeNull();
    expect(seasonTimeline({ ...season, phases: [] }, "2027-01-01")).toEqual({ segments: [], todayPct: null });
  });
});

describe("blockHours", () => {
  it("gives the range of week targets in a block, or the phase figure", () => {
    expect(blockHours(season, "2027-01-15", "2027-01-28")).toBe("9–11 h");
    expect(blockHours(season, "2027-01-01", "2027-01-14", 8)).toBe("8 h");
    expect(blockHours(season, "2027-01-01", "2027-01-14")).toBe("");
  });
});
