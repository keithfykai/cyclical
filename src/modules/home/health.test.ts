import { describe, expect, it } from "vitest";
import type { DailyWellness, Wx24Forecast } from "../../app/types.ts";
import type { PlanSession } from "../../lib/coach.ts";
import {
  addDays, baseline, bestWindow, dailySeries, dayLabel, daysBetween, hasRecent, hm, hrvVerdict, intensityWeek, latestValue,
  mondayOf, rhrVerdict, sessionAction, sessionDone, sgDate, sgHour, sleepDebt, sleepStages, stats, stepsProgress, stressLabel,
  stressSplit, todaySession, trend,
} from "./health.ts";

const TODAY = "2026-12-07"; // a Monday

function days(n: number, f: (i: number, date: string) => Partial<DailyWellness>, end = TODAY): DailyWellness[] {
  return Array.from({ length: n }, (_, i) => {
    const date = addDays(end, -(n - 1 - i));
    return { date, ...f(i, date) };
  });
}

describe("dates", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-01", TODAY)).toBe(6);
  });
  it("finds the Monday", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07"); // Sunday
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
  });
  it("Singapore date is UTC+8", () => {
    expect(sgDate(Date.parse("2026-12-06T16:30:00Z"))).toBe("2026-12-07");
    expect(sgDate(Date.parse("2026-12-06T15:59:00Z"))).toBe("2026-12-06");
  });
  it("labels days", () => {
    expect(dayLabel(TODAY, TODAY)).toBe("today");
    expect(dayLabel("2026-12-06", TODAY)).toBe("yesterday");
    expect(dayLabel("2026-12-03", TODAY)).toBe("Thu 3 Dec");
  });
});

describe("series", () => {
  it("fills gaps by date, not by row", () => {
    const rows: DailyWellness[] = [{ date: "2026-12-01", hrv: 50 }, { date: "2026-12-05", hrv: 60 }, { date: TODAY, hrv: 55 }];
    const s = dailySeries(rows, (d) => d.hrv, 7, TODAY);
    expect(s.map((p) => p.value)).toEqual([50, null, null, null, 60, null, 55]);
    expect(s[0]!.date).toBe("2026-12-01");
  });
  it("handles empty data", () => {
    expect(dailySeries([], (d) => d.hrv, 3, TODAY).map((p) => p.value)).toEqual([null, null, null]);
    expect(latestValue([], (d) => d.hrv, TODAY)).toBeNull();
    expect(hasRecent([], (d) => d.hrv, TODAY)).toBe(false);
    expect(stats([])).toBeNull();
  });
  it("latest value skips nulls and is limited to 14 days", () => {
    const rows: DailyWellness[] = [{ date: "2026-12-05", restingHeartRate: 50 }, { date: TODAY }];
    expect(latestValue(rows, (d) => d.restingHeartRate, TODAY)?.date).toBe("2026-12-05");
    expect(latestValue([{ date: "2026-11-20", hrv: 40 }], (d) => d.hrv, TODAY)).toBeNull();
    expect(hasRecent([{ date: "2026-11-24", hrv: 40 }], (d) => d.hrv, TODAY)).toBe(true); // 13 days ago
    expect(hasRecent([{ date: "2026-11-23", hrv: 40 }], (d) => d.hrv, TODAY)).toBe(false); // 14 days ago
    // Future-dated rows are ignored.
    expect(latestValue([{ date: "2026-12-08", hrv: 40 }], (d) => d.hrv, TODAY)).toBeNull();
  });
  it("ignores non-numeric values", () => {
    const rows = [{ date: TODAY, hrv: Number.NaN }] as DailyWellness[];
    expect(latestValue(rows, (d) => d.hrv, TODAY)).toBeNull();
  });
});

describe("baseline", () => {
  it("excludes the judged day and needs enough days", () => {
    const rows = days(10, (i) => ({ hrv: i === 9 ? 100 : 50 + (i % 2) * 10 }));
    const b = baseline(rows, (d) => d.hrv, TODAY, 28, 3)!;
    expect(b.n).toBe(9);
    expect(b.mean).toBeCloseTo(54.44, 2);
    expect(baseline(rows.slice(-3), (d) => d.hrv, TODAY, 28, 3)).toBeNull(); // only 2 prior days
  });
  it("a single day gives no baseline", () => {
    expect(baseline([{ date: TODAY, hrv: 50 }], (d) => d.hrv, TODAY)).toBeNull();
  });
  it("widens a flat band to the minimum", () => {
    const rows = days(8, () => ({ hrv: 60 }));
    const b = baseline(rows, (d) => d.hrv, TODAY, 28, 3, 2)!;
    expect(b.sd).toBe(0);
    expect([b.lo, b.hi]).toEqual([58, 62]);
  });
});

describe("verdicts", () => {
  const base = { mean: 58, sd: 6, n: 20, lo: 52, hi: 64 };
  it("HRV within, below, with Garmin status", () => {
    expect(hrvVerdict(60, base)?.text).toBe("Balanced · within your usual 52–64 ms");
    expect(hrvVerdict(45, base)).toEqual({ text: "Low · below your usual 52–64 ms", tone: "warn" });
    expect(hrvVerdict(60, base, "BALANCED")?.text).toBe("Balanced · within your usual 52–64 ms");
    expect(hrvVerdict(60, base, "UNBALANCED")?.tone).toBe("warn");
    expect(hrvVerdict(60, null, "BALANCED")?.text).toBe("Balanced");
    expect(hrvVerdict(60, null)).toBeNull();
    expect(hrvVerdict(null, base)).toBeNull();
  });
  it("RHR flags 5 bpm above baseline", () => {
    const b = { mean: 50, sd: 2, n: 20, lo: 48, hi: 52 };
    expect(rhrVerdict(56, b)).toMatchObject({ delta: 6, flag: true });
    expect(rhrVerdict(56, b)?.text).toMatch(/^\+6 above usual/);
    expect(rhrVerdict(54, b)).toMatchObject({ delta: 4, flag: false });
    expect(rhrVerdict(55, b)?.flag).toBe(true);
    expect(rhrVerdict(48, b)?.text).toBe("2 below usual (50)");
    expect(rhrVerdict(50, b)?.text).toBe("At your usual 50");
    expect(rhrVerdict(50, null)).toBeNull();
  });
  it("stress labels at the band edges (rounded)", () => {
    expect([0, 25, 26, 50, 51, 75, 76, 100].map(stressLabel)).toEqual(["Rest", "Rest", "Low", "Low", "Medium", "Medium", "High", "High"]);
    expect(stressLabel(25.4)).toBe("Rest");
    expect(stressLabel(25.5)).toBe("Low");
    expect(stressLabel(null)).toBeNull();
    expect(stressLabel(undefined)).toBeNull();
  });
  it("stress split and sleep stages", () => {
    expect(stressSplit({ date: TODAY })).toBeNull();
    const s = stressSplit({ date: TODAY, stressRestSeconds: 300, stressHighSeconds: 100 })!;
    expect(s.map((p) => p.frac)).toEqual([0.75, 0, 0, 0.25]);
    expect(sleepStages({ date: TODAY, deepSleepSeconds: 3600, lightSleepSeconds: 3600 })!.map((p) => p.frac)).toEqual([0.5, 0.5, 0, 0]);
    expect(sleepStages(null)).toBeNull();
  });
  it("trend", () => {
    expect(trend([1, 2, 3, 4], 1)).toBe("rising");
    expect(trend([4, null, 2, 1], 1)).toBe("falling");
    expect(trend([5, 5, 5.2], 1)).toBe("steady");
    expect(trend([5, null], 1)).toBeNull();
  });
});

describe("sleep debt", () => {
  it("against 8 h", () => {
    const rows = days(7, () => ({ sleepSeconds: 7 * 3600 }));
    const d = sleepDebt(rows, TODAY)!;
    expect(d.nights).toBe(7);
    expect(d.target).toBe(8 * 3600);
    expect(d.debt).toBe(7 * 3600);
  });
  it("uses your own 28-day average when it's 7–8 h", () => {
    const rows = days(28, () => ({ sleepSeconds: 7.5 * 3600 }));
    const d = sleepDebt(rows, TODAY)!;
    expect(d.targetLabel).toBe("your 28-day average");
    expect(d.debt).toBe(0);
  });
  it("no debt when above target, null without data, gaps count only nights with data", () => {
    expect(sleepDebt(days(3, () => ({ sleepSeconds: 9 * 3600 })), TODAY)!.debt).toBe(0);
    expect(sleepDebt([], TODAY)).toBeNull();
    const gappy: DailyWellness[] = [{ date: TODAY, sleepSeconds: 6 * 3600 }, { date: "2026-12-04", sleepSeconds: 6 * 3600 }];
    expect(sleepDebt(gappy, TODAY)).toMatchObject({ nights: 2, debt: 4 * 3600 });
  });
  it("formats hours and minutes", () => {
    expect(hm(7 * 3600 + 32 * 60)).toBe("7 h 32 m");
    expect(hm(45 * 60)).toBe("45 m");
    expect(hm(null)).toBe("–");
  });
});

describe("steps and intensity", () => {
  it("defaults the goal to 10 000", () => {
    expect(stepsProgress(5000, undefined)).toEqual({ steps: 5000, goal: 10000, frac: 0.5 });
    expect(stepsProgress(5000, 0)?.goal).toBe(10000);
    expect(stepsProgress(8000, 8000)?.frac).toBe(1);
    expect(stepsProgress(undefined, 8000)).toBeNull();
  });
  it("counts Mon–Sun, vigorous double", () => {
    const rows: DailyWellness[] = [
      { date: "2026-12-06", moderateIntensityMinutes: 100 }, // last Sunday: excluded
      { date: "2026-12-08", moderateIntensityMinutes: 20, vigorousIntensityMinutes: 15 },
      { date: "2026-12-10", vigorousIntensityMinutes: 30 },
    ];
    const w = intensityWeek(rows, "2026-12-10");
    expect(w).toMatchObject({ moderate: 20, vigorous: 45, minutes: 110, target: 150, hasData: true });
    expect(w.frac).toBeCloseTo(110 / 150);
    expect(intensityWeek([], TODAY)).toMatchObject({ minutes: 0, hasData: false });
  });
});

describe("today's session", () => {
  const s = (p: Partial<PlanSession>): PlanSession => ({ date: TODAY, sport: "ride", title: "Ride", ...p });
  it("picks today's first unfinished workout", () => {
    const list = [s({ date: "2026-12-06" }), s({ sport: "rest", title: "Rest" }), s({ title: "A", done: true }), s({ sport: "run", title: "B" })];
    expect(todaySession(list, TODAY)?.title).toBe("B");
    expect(todaySession([s({ sport: "rest", title: "Rest" })], TODAY)?.sport).toBe("rest");
    expect(todaySession(null, TODAY)).toBeNull();
    expect(todaySession([], TODAY)).toBeNull();
  });
  it("moves on past a session already synced from Garmin", () => {
    const list = [s({ sport: "swim", title: "Swim" }), s({ sport: "run", title: "Run" })];
    const swam = [{ type: "swimming" as const, startTime: Date.parse("2026-12-07T07:00:00+08:00") }];
    expect(todaySession(list, TODAY)?.title).toBe("Swim");
    expect(todaySession(list, TODAY, swam)?.title).toBe("Run");
    const ran = [...swam, { type: "running" as const, startTime: Date.parse("2026-12-07T18:00:00+08:00") }];
    expect(todaySession(list, TODAY, ran)?.title).toBe("Swim"); // all done: show the first
  });
  it("is done from the plan or Garmin activities covering its sports, started today (SG)", () => {
    const morning = Date.parse("2026-12-07T00:30:00+08:00");
    const lastNight = Date.parse("2026-12-06T23:30:00+08:00");
    expect(sessionDone(s({ done: true }), [], TODAY)).toBe("plan");
    expect(sessionDone(s({}), [{ type: "cycling", startTime: morning }], TODAY)).toBe("garmin");
    expect(sessionDone(s({}), [{ type: "cycling", startTime: lastNight }], TODAY)).toBe(false);
    expect(sessionDone(s({}), [{ type: "running", startTime: morning }], TODAY)).toBe(false);
    // A brick needs both legs (same rule as the calendar).
    expect(sessionDone(s({ sport: "brick" }), [{ type: "trail_running", startTime: morning }], TODAY)).toBe(false);
    expect(sessionDone(s({ sport: "brick" }), [{ type: "cycling", startTime: morning }, { type: "trail_running", startTime: morning }], TODAY)).toBe("garmin");
    expect(sessionDone(s({ sport: "swim" }), [{ type: "swimming", startTime: morning }], TODAY)).toBe("garmin");
    expect(sessionDone(s({ sport: "strength" }), [{ type: "strength", startTime: morning }], TODAY)).toBe("garmin");
    expect(sessionDone(s({ sport: "rest" }), [{ type: "cycling", startTime: morning }], TODAY)).toBe(false);
    // An activity without a start time is skipped, not a crash.
    expect(sessionDone(s({}), [{ type: "cycling", startTime: NaN }, { type: "cycling", startTime: undefined as unknown as number }], TODAY)).toBe(false);
  });
  it("route / pool actions with fallbacks", () => {
    const fb = () => ({ km: 24.4, gain: 120 });
    expect(sessionAction(s({ distance_km: 40.4, elevation_m: 300 }), fb)).toEqual({ kind: "route", mode: "ride", km: 40, gain: 300 });
    expect(sessionAction(s({ sport: "run", distance_km: 10, elevation_m: 50 }), fb)).toEqual({ kind: "route", mode: "run", km: 10, gain: 0 });
    expect(sessionAction(s({ duration_min: 60 }), fb)).toEqual({ kind: "route", mode: "ride", km: 24, gain: 120 });
    expect(sessionAction(s({ sport: "brick", ride_km: 30, run_km: 5 }), fb)).toMatchObject({ mode: "ride", km: 30 });
    expect(sessionAction(s({ sport: "brick", run_km: 5 }), fb)).toMatchObject({ mode: "run", km: 5 });
    expect(sessionAction(s({ sport: "swim" }), fb)).toEqual({ kind: "pools" });
    expect(sessionAction(s({ sport: "strength" }), fb)).toBeNull();
    expect(sessionAction(s({ sport: "rest" }), fb)).toBeNull();
    expect(sessionAction(s({}), () => null)).toBeNull();
  });
});

describe("best window", () => {
  const P = (start: string, end: string, text: string, regions: Record<string, string>) => ({
    timePeriod: { text, start, end },
    regions: Object.fromEntries(Object.entries(regions).map(([k, v]) => [k, { text: v }])),
  });
  const all = (t: string) => ({ north: t, south: t, east: t, west: t, central: t });
  const wx = (periods: ReturnType<typeof P>[]): Wx24Forecast => ({
    records: [{ general: { forecast: { text: "x" }, temperature: { low: 25, high: 33 } }, periods }],
  });
  const fc = wx([
    P("2026-12-07T06:00:00+08:00", "2026-12-07T12:00:00+08:00", "6 am to Midday", all("Partly Cloudy (Day)")),
    P("2026-12-07T12:00:00+08:00", "2026-12-07T18:00:00+08:00", "Midday to 6 pm", { ...all("Thundery Showers"), north: "Fair (Day)" }),
    P("2026-12-07T18:00:00+08:00", "2026-12-08T06:00:00+08:00", "6 pm to 6 am", all("Fair (Night)")),
  ]);
  const at = (iso: string) => Date.parse(iso);

  it("formats Singapore hours", () => {
    expect(sgHour("2026-12-07T18:00:00+08:00")).toBe("6 pm");
    expect(sgHour("2026-12-07T04:00:00Z")).toBe("noon");
    expect(sgHour("2026-12-07T16:00:00Z")).toBe("midnight");
    expect(sgHour("2026-12-07T06:30:00+08:00")).toBe("6:30 am");
    expect(sgHour("nope")).toBe("");
  });
  it("dry now until the first wet period", () => {
    const w = bestWindow(fc, "central", at("2026-12-07T08:00:00+08:00"))!;
    expect(w.kind).toBe("dry-now");
    expect(w.text).toBe("Dry until noon (Partly Cloudy), then thundery showers");
  });
  it("later window when it's wet now, merging consecutive dry periods", () => {
    const w = bestWindow(fc, "central", at("2026-12-07T13:00:00+08:00"))!;
    expect(w).toMatchObject({ kind: "later", text: "Best window: 6 pm–6 am tomorrow (Fair)" });
    // North is dry from midday: merged with the night.
    expect(bestWindow(fc, "north", at("2026-12-07T13:00:00+08:00"))!.text).toBe("Dry until 6 am tomorrow (Fair)");
  });
  it("uses most regions without a home, or when the region is missing", () => {
    expect(bestWindow(fc, null, at("2026-12-07T13:00:00+08:00"))!.kind).toBe("later");
    expect(bestWindow(fc, "nowhere", at("2026-12-07T13:00:00+08:00"))!.kind).toBe("later");
  });
  it("skips periods that are over; all wet; empty", () => {
    expect(bestWindow(fc, "central", at("2026-12-07T19:00:00+08:00"))!.text).toBe("Dry until 6 am tomorrow (Fair)");
    const wet = wx([P("2026-12-07T06:00:00+08:00", "2026-12-07T18:00:00+08:00", "Day", all("Showers"))]);
    expect(bestWindow(wet, "east", at("2026-12-07T08:00:00+08:00"))!.kind).toBe("none");
    expect(bestWindow(wx([]), "east", Date.now())).toBeNull();
    expect(bestWindow(null, "east", Date.now())).toBeNull();
    expect(bestWindow({}, "east", Date.now())).toBeNull();
    // Every period over.
    expect(bestWindow(fc, "east", at("2026-12-09T08:00:00+08:00"))).toBeNull();
  });
  it("falls back to period labels without start/end", () => {
    const untimed: Wx24Forecast = { records: [{ general: { forecast: { text: "" }, temperature: { low: 1, high: 2 } }, periods: [
      { timePeriod: { text: "Morning" }, regions: { east: { text: "Showers" } } },
      { timePeriod: { text: "Night" }, regions: { east: { text: "Fair (Night)" } } },
    ] }] };
    expect(bestWindow(untimed, "east", Date.now())).toEqual({ kind: "later", text: "Best window: Night (Fair)" });
  });
});
