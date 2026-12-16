// Season plans, plan history and plan checks (src/lib/coach.ts).
import { describe, expect, it } from "vitest";
import {
  addDaysIso, addWeek, allPlanSessions, capWeeks, coachContext, composePlan, currentWeekIndex, normalizePlan, normalizeProfile,
  normalizeSeason, planWeeks, previousWeekLoad, seasonWeek, sessionMinutes, validatePlan, weekHours, weekSummary,
  KEEP_PAST_WEEKS, KEEP_UPCOMING_WEEKS, PLAN_LIMITS,
} from "./coach.ts";
import type { PlanSession, Profile, WeekPlan } from "./coach.ts";

/** A sound IRONMAN build week (11 h): rest, 3 swims, 2 hard days apart, a brick, a 4 h ride and a 90 min run. */
function ironWeek(start: string, over: Partial<Record<number, Partial<PlanSession>[]>> = {}): WeekPlan {
  const d = (i: number) => addDaysIso(start, i);
  const days: Partial<PlanSession>[][] = [
    [{ sport: "rest", title: "Rest" }],
    [{ sport: "swim", title: "Endurance swim", duration_min: 60, swim_m: 3000, intensity: "easy" }, { sport: "run", title: "Track intervals", duration_min: 60, intensity: "intervals" }],
    [{ sport: "brick", title: "Brick", duration_min: 90, ride_km: 40, run_km: 5, intensity: "steady" }],
    [{ sport: "swim", title: "CSS set", duration_min: 60, intensity: "tempo" }],
    [{ sport: "swim", title: "Easy swim", duration_min: 60, intensity: "easy" }],
    [{ sport: "ride", title: "Long ride", duration_min: 240, distance_km: 110, intensity: "long" }],
    [{ sport: "run", title: "Long run", duration_min: 90, distance_km: 14, intensity: "long" }],
  ];
  const sessions = days.flatMap((list, i) => (over[i] ?? list).map((x) => ({ date: d(i), ...x }) as PlanSession));
  return { title: "Build week", week_start: start, sessions };
}
const IRON: Profile = { race_type: "ironman", race_date: "2027-09-12", weekly_hours: 12 };
const codes = (list: { code: string }[]) => list.map((x) => x.code).sort();

describe("profile course fields and limits", () => {
  it("keeps race_course and race_bike_elevation_m within bounds", () => {
    const p = normalizeProfile({}, { race_course: `  Hilly bike ${"x".repeat(500)}`, race_bike_elevation_m: 9000 });
    expect(p.race_course?.length).toBe(400);
    expect(p.race_course?.startsWith("Hilly bike")).toBe(true);
    expect(p.race_bike_elevation_m).toBe(5000);
    expect(normalizeProfile(p, { race_course: "", race_bike_elevation_m: "" })).toEqual({});
  });
  it("lets rides go to 200 km", () => {
    expect(PLAN_LIMITS.ride[1]).toBe(200);
    expect(normalizePlan({ sessions: [{ date: "2027-08-01", sport: "ride", title: "Long", distance_km: 180 }] }).plan.sessions[0].distance_km).toBe(180);
  });
});

describe("normalizeSeason and seasonWeek", () => {
  const raw = {
    title: "Road to Hokkaido", race_date: "2027-09-12",
    phases: [
      { phase: "build", start: "2027-04-05", end: "2027-06-27", weekly_hours: 12, focus: "Race-specific endurance" },
      { phase: "base", start: "2026-12-14", end: "2027-04-04", weekly_hours: 8 },
      { phase: "lunch", start: "2027-01-01", end: "2027-01-02" },
      { phase: "peak", start: "2027-06-28", end: "2027-06-01" },
    ],
    weeks: [{ week_start: "2027-01-04", hours: 6, recovery: true, note: "Recovery week" }, { week_start: "bad" }],
    milestones: [{ date: "2027-03-01", kind: "test", title: "FTP test" }, { date: "2027-02-01", kind: "weird", title: "Long ride 120 km", target: "120 km" }, { title: "no date" }],
  };
  it("sorts phases, drops bad entries and keeps targets", () => {
    const { season, warnings } = normalizeSeason(raw, "2026-12-16");
    expect(season?.phases.map((p) => p.phase)).toEqual(["base", "build"]);
    expect(warnings.length).toBe(2);
    expect(season?.weeks).toEqual([{ week_start: "2027-01-04", hours: 6, recovery: true, note: "Recovery week" }]);
    expect(season?.milestones.map((m) => m.kind)).toEqual(["other", "test"]);
    expect(season?.created).toBe("2026-12-16");
    expect(normalizeSeason({ phases: [] }).season).toBeNull();
  });
  it("finds a date's phase, week number, target and milestones", () => {
    const season = normalizeSeason(raw).season!;
    expect(seasonWeek(season, "2026-12-16")).toMatchObject({ phase: "base", week: 1, hours: 8, recovery: false });
    expect(seasonWeek(season, "2027-01-05")).toMatchObject({ phase: "base", week: 4, hours: 6, recovery: true, note: "Recovery week" });
    expect(seasonWeek(season, "2027-04-10")).toMatchObject({ phase: "build", hours: 12, focus: "Race-specific endurance" });
    expect(seasonWeek(season, "2027-02-26")?.milestones.map((m) => m.title)).toEqual(["FTP test"]);
    expect(seasonWeek(season, "2027-08-01")).toBeNull();
    expect(seasonWeek(null, "2027-01-01")).toBeNull();
  });
});

describe("plan history", () => {
  const now = ironWeek("2026-12-14");
  const later = ironWeek("2027-08-02");
  it("reads an older single plan as one week", () => {
    expect(planWeeks({ title: "Old", sessions: now.sessions })).toHaveLength(1);
    expect(planWeeks(null)).toEqual([]);
  });
  it("adds a future week without replacing the current one", () => {
    const weeks = addWeek([now], later);
    expect(weeks).toHaveLength(2);
    expect(weeks[currentWeekIndex(weeks, "2026-12-16")]).toBe(now);
    const plan = composePlan(weeks, null, "2026-12-16")!;
    expect(plan.week_start).toBe("2026-12-14");
    expect(plan.sessions[0].date).toBe("2026-12-14");
    expect(plan.weeks).toHaveLength(2);
    expect(allPlanSessions(plan).length).toBe(now.sessions.length + later.sessions.length);
  });
  it("replaces overlapping days but keeps earlier days and their ticks", () => {
    const ticked = { ...now, sessions: now.sessions.map((x, i) => (i === 1 ? { ...x, done: true } : x)) };
    const weeks = addWeek([ticked], ironWeek("2026-12-17"));
    expect(weeks).toHaveLength(2);
    expect(weeks[0].sessions.every((x) => x.date < "2026-12-17")).toBe(true);
    expect(weeks[0].sessions[1].done).toBe(true);
    // Rewriting the same week drops the old one.
    expect(addWeek([now], ironWeek("2026-12-14"))).toHaveLength(1);
  });
  it("picks today's week, else the next, else the latest", () => {
    const weeks = [now, later];
    expect(currentWeekIndex(weeks, "2027-01-10")).toBe(1);
    expect(currentWeekIndex(weeks, "2027-12-01")).toBe(1);
    expect(currentWeekIndex(weeks, "2026-12-01")).toBe(0);
    expect(currentWeekIndex([], "2026-12-01")).toBe(-1);
  });
  it("caps stored weeks around the current one", () => {
    const weeks = Array.from({ length: 30 }, (_, i) => ironWeek(addDaysIso("2026-09-07", i * 7)));
    const kept = capWeeks(weeks, "2026-12-16");
    expect(kept.length).toBe(KEEP_PAST_WEEKS + 1 + KEEP_UPCOMING_WEEKS);
    expect(kept[KEEP_PAST_WEEKS].week_start).toBe("2026-12-14");
    expect(composePlan([], null, "2026-12-16")).toBeNull();
    expect(composePlan([], normalizeSeason({ title: "S", phases: [{ phase: "base", start: "2026-12-14", end: "2027-01-31" }] }).season, "2026-12-16")).toMatchObject({ title: "S", sessions: [] });
  });
  it("sums hours and summarises weeks", () => {
    expect(weekHours(now)).toBe(11);
    expect(sessionMinutes({ sport: "ride", distance_km: 50 })).toBe(120);
    expect(sessionMinutes({ sport: "rest", duration_min: 30 })).toBe(0);
    const done = { ...now, sessions: now.sessions.map((x) => (x.sport === "swim" ? { ...x, done: true } : x)) };
    expect(weekSummary(done)).toEqual({ week_start: "2026-12-14", title: "Build week", planned_h: 11, done_h: 3, sessions: 7, done: 3 });
    expect(previousWeekLoad([now], "2026-12-21")).toEqual({ hours: 11, days: 7 });
    expect(previousWeekLoad([now], "2027-01-21")).toBeNull();
  });
});

describe("coachContext with season and history", () => {
  it("adds this week's season target, recent weeks and upcoming weeks", () => {
    const season = normalizeSeason({ title: "S", phases: [{ phase: "base", start: "2026-11-30", end: "2027-03-31", weekly_hours: 9 }] }).season!;
    const weeks = [ironWeek("2026-11-30"), ironWeek("2026-12-07"), ironWeek("2026-12-14"), ironWeek("2027-08-02")];
    const ctx = coachContext(IRON, composePlan(weeks, season, "2026-12-16"), "2026-12-16");
    expect(ctx.current_plan?.sessions[0].date).toBe("2026-12-14");
    expect(ctx.season?.this_week).toMatchObject({ phase: "base", hours: 9 });
    expect(ctx.recent_weeks?.map((w) => w.week_start)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(ctx.upcoming_weeks).toEqual([{ week_start: "2027-08-02", title: "Build week", planned_h: 11 }]);
  });
  it("stays well under the Worker's context limit with a full history", () => {
    const long = "x".repeat(600);
    const weeks = Array.from({ length: 21 }, (_, i) => {
      const w = ironWeek(addDaysIso("2026-09-07", i * 7));
      return { ...w, focus: long.slice(0, 240), sessions: w.sessions.map((x) => ({ ...x, details: long })) };
    });
    const season = normalizeSeason({
      title: "S",
      phases: Array.from({ length: 12 }, (_, i) => ({ phase: "build", start: addDaysIso("2026-09-07", i * 28), end: addDaysIso("2026-09-07", i * 28 + 27), weekly_hours: 10, focus: long })),
      weeks: Array.from({ length: 80 }, (_, i) => ({ week_start: addDaysIso("2026-09-07", i * 7), hours: 10, note: long })),
      milestones: Array.from({ length: 40 }, (_, i) => ({ date: addDaysIso("2026-12-16", i * 7), kind: "test", title: long, target: long })),
    }).season!;
    const profile = normalizeProfile({}, { notes: long, injuries: long, race_course: long, goal: long, race_name: long });
    const json = JSON.stringify(coachContext(profile, composePlan(weeks, season, "2026-12-16"), "2026-12-16"));
    expect(json.length).toBeLessThan(10_000);
  });
});

describe("validatePlan", () => {
  it("passes a sound IRONMAN build week", () => {
    expect(validatePlan(ironWeek("2027-06-01"), IRON)).toEqual([]);
  });
  it("catches the thin peak week: short long run, no brick, too few swims, no rest", () => {
    const thin = ironWeek("2027-08-02", {
      0: [{ sport: "swim", title: "Swim", duration_min: 45, intensity: "easy" }],
      1: [{ sport: "run", title: "Intervals", duration_min: 30, intensity: "intervals" }],
      2: [{ sport: "ride", title: "Ride", duration_min: 90, intensity: "easy" }],
      3: [{ sport: "ride", title: "Ride", duration_min: 60, intensity: "easy" }],
      4: [{ sport: "ride", title: "Ride", duration_min: 60, intensity: "easy" }],
      6: [{ sport: "run", title: "Jog", duration_min: 30, distance_km: 5, intensity: "easy" }],
    });
    const issues = validatePlan(thin, IRON);
    expect(codes(issues.filter((x) => x.level === "error"))).toEqual(expect.arrayContaining(["brick", "long_run", "rest", "swims"]));
  });
  it("blocks back-to-back hard days and too many hard sessions", () => {
    const w = ironWeek("2027-06-01", { 2: [{ sport: "brick", title: "Race-pace brick", duration_min: 90, ride_km: 40, run_km: 5, intensity: "race_pace" }] });
    expect(codes(validatePlan(w, IRON))).toEqual(["hard_back_to_back", "hard_back_to_back", "too_hard"]);
    expect(codes(validatePlan(ironWeek("2027-06-01"), { ...IRON, methodology: "maf" }))).toEqual(["too_hard"]);
  });
  it("needs exactly 7 days in a row", () => {
    const w = ironWeek("2027-06-01");
    expect(codes(validatePlan({ sessions: w.sessions.filter((x) => x.date !== "2027-06-04") }, IRON))).toContain("days");
  });
  it("splits long ride and long run over two days unless it's a brick", () => {
    const w = ironWeek("2027-06-01", {
      5: [{ sport: "ride", title: "Long ride", duration_min: 240, intensity: "long" }, { sport: "run", title: "Long run", duration_min: 90, intensity: "long" }],
      6: [{ sport: "swim", title: "Easy swim", duration_min: 90, intensity: "easy" }],
    });
    expect(codes(validatePlan(w, IRON))).toEqual(["same_day"]);
  });
  it("is lenient in base, recovery and taper weeks", () => {
    const thin = ironWeek("2027-01-04", { 1: [{ sport: "swim", title: "Swim", duration_min: 60 }], 2: [{ sport: "ride", title: "Ride", duration_min: 90 }], 6: [{ sport: "run", title: "Run", duration_min: 30 }] });
    const base = validatePlan(thin, IRON);
    expect(base.every((x) => x.level === "warning")).toBe(true);
    expect(codes(base)).toContain("long_run");
    expect(validatePlan(thin, IRON, { phase: "build", recovery: true }).every((x) => x.level === "warning")).toBe(true);
    expect(codes(validatePlan(thin, IRON, { phase: "taper", target_hours: 10 }))).toEqual([]);
  });
  it("checks hours against the season target and last week's load", () => {
    const w = ironWeek("2027-06-01"); // 11 h
    expect(validatePlan(w, IRON, { target_hours: 8 }).map((x) => `${x.level}:${x.code}`)).toEqual(["error:hours_high"]);
    expect(validatePlan(w, IRON, { target_hours: 15 }).map((x) => `${x.level}:${x.code}`)).toEqual(["warning:hours_low"]);
    expect(codes(validatePlan(w, IRON, { previous_hours: 8 }))).toEqual(["ramp"]);
    expect(validatePlan(w, IRON, { previous_hours: 8, previous_recovery: true })).toEqual([]);
    expect(validatePlan(w, IRON, { previous_hours: 10 })).toEqual([]);
  });
  it("doesn't cap a far-off week by today's weekly hours when there's no season target", () => {
    // 14 h peak week planned months ahead by an athlete who trains 10 h a week today.
    const peak = ironWeek("2027-08-02", { 5: [{ sport: "ride", title: "Long ride", duration_min: 420, distance_km: 160, intensity: "long" }] });
    const now10: Profile = { ...IRON, weekly_hours: 10 };
    expect(codes(validatePlan(peak, now10))).toContain("hours_high"); // no horizon given: today's hours apply
    expect(codes(validatePlan(peak, now10, { weeks_ahead: 33 }))).not.toContain("hours_high");
    expect(codes(validatePlan(peak, now10, { weeks_ahead: 2 }))).toContain("hours_high"); // near term: still checked
    expect(codes(validatePlan(peak, now10, { weeks_ahead: 33, target_hours: 10 }))).toContain("hours_high"); // a season target still applies
    // Three swims are still expected for a 10 h IRONMAN athlete, however far out.
    const twoSwims = ironWeek("2027-08-02", { 4: [{ sport: "rest", title: "Rest" }] });
    expect(codes(validatePlan(twoSwims, now10, { weeks_ahead: 33 }))).toContain("swims");
  });
  it("doesn't count the race itself in race week: opener the day before, race-day hours", () => {
    const race = "2027-03-07";
    const p703: Profile = { race_type: "70.3", race_date: race, weekly_hours: 8 };
    const d = (i: number) => addDaysIso("2027-03-01", i);
    const week: WeekPlan = { title: "Race week", week_start: d(0), sessions: [
      { date: d(0), sport: "rest", title: "Rest" },
      { date: d(1), sport: "swim", title: "Swim", duration_min: 35, swim_m: 1500, intensity: "easy" },
      { date: d(2), sport: "run", title: "Run", duration_min: 30, intensity: "easy" },
      { date: d(3), sport: "ride", title: "Ride", duration_min: 45, intensity: "easy" },
      { date: d(4), sport: "rest", title: "Rest" },
      { date: d(5), sport: "run", title: "Opener", duration_min: 20, intensity: "race_pace" },
      { date: race, sport: "brick", title: "IRONMAN 70.3", ride_km: 90, run_km: 21, intensity: "race_pace" },
    ] };
    const issues = validatePlan(week, p703, { phase: "race_week", target_hours: 5, previous_hours: 6 });
    expect(issues.filter((x) => x.level === "error")).toEqual([]);
    expect(codes(issues)).not.toContain("hard_back_to_back");
    expect(codes(validatePlan(week, { ...p703, methodology: "maf" }, { phase: "race_week" }))).not.toContain("too_hard");
  });
  it("asks for strength in base weeks when there's time", () => {
    expect(codes(validatePlan(ironWeek("2027-01-04"), IRON))).toEqual(["strength"]);
  });
  it("only warns about missing sessions when checking a changed week", () => {
    const eased = ironWeek("2027-06-01", { 6: [{ sport: "rest", title: "Rest: sore calf" }] });
    expect(validatePlan(eased, IRON, { partial: true }).every((x) => x.level === "warning")).toBe(true);
  });
  it("applies single-sport rules for runners", () => {
    const run: Profile = { race_type: "marathon", race_date: "2027-09-12", weekly_hours: 6 };
    const w: WeekPlan = { title: "W", sessions: [
      { date: "2027-06-01", sport: "rest", title: "Rest" },
      { date: "2027-06-02", sport: "run", title: "Easy", duration_min: 50 },
      { date: "2027-06-03", sport: "run", title: "Tempo", duration_min: 50, intensity: "tempo" },
      { date: "2027-06-04", sport: "run", title: "Easy", duration_min: 50 },
      { date: "2027-06-05", sport: "strength", title: "Gym", duration_min: 40 },
      { date: "2027-06-06", sport: "run", title: "Easy", duration_min: 50 },
      { date: "2027-06-07", sport: "run", title: "Long run", duration_min: 60, intensity: "long" },
    ] };
    expect(codes(validatePlan(w, run))).toEqual(["long_run"]);
    expect(validatePlan(w, { weekly_hours: 6 })).toEqual([]);
    expect(validatePlan({ sessions: [] }, run)[0].code).toBe("empty");
  });
});
