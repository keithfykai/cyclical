import { describe, expect, it } from "vitest";
import type { PlanSession, Profile } from "../../lib/coach.ts";
import type { DailyWellness } from "../../app/types.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { raceTarget } from "../training/analytics.ts";
import { assess, assessmentText, goalSeconds, latestEffect, scoreHistory } from "./assessment.ts";
import type { AssessmentInput } from "./assessment.ts";
import { addDays, sgDate } from "./calendar.ts";

const NOW = Date.parse("2026-12-17T20:00:00+08:00"), TODAY = sgDate(NOW), d = (n: number) => addDays(TODAY, n);
const run = (day: number, km: number, paceSec = 360, x: Partial<TrainingActivity> = {}): TrainingActivity => ({
  id: `r${day}-${km}`, name: "Run", type: "running", startTime: Date.parse(`${d(day)}T06:30:00+08:00`), endTime: 0, distance: km, duration: km * paceSec, avgPace: paceSec, avgHeartRate: 150, source: "garmin", ...x,
});
/** A steady runner: three runs a week for `weeks`. */
const steady = (weeks = 9) => Array.from({ length: weeks }, (_, w) => [run(-7 * w - 1, 8), run(-7 * w - 3, 8), run(-7 * w - 5, 14)]).flat();
const planned = (days: number[], km = 8): PlanSession[] => days.map((n) => ({ date: d(n), sport: "run", title: "Run", distance_km: km }));
const HALF: Profile = { race_name: "City Half", race_type: "half_marathon", race_date: d(90), goal: "Sub 2 Hour" };
const base = (x: Partial<AssessmentInput> = {}): AssessmentInput => ({ activities: [], sessions: [], profile: null, connected: true, now: NOW, ...x });
const get = (i: AssessmentInput, k: string) => assess(i).parts.find((p) => p.key === k)!;

describe("goal times", () => {
  const secs = (goal: string, p: Profile = HALF) => goalSeconds(goal, raceTarget(p));
  it("reads clear times and checks they're possible for the race", () => {
    for (const g of ["Sub 2 Hour", "sub 2 hours", "Under 2h", "sub-2", "2:00", "2:00:00", "120 minutes"]) expect(secs(g), g).toBe(7200);
    expect(secs("sub 1:55")).toBe(6900);
    expect(secs("1h45")).toBe(6300);
    expect(secs("1 hour and 50 min")).toBe(6600);
    const ten: Profile = { race_name: "10K", race_type: "10k" };
    expect(secs("sub 50", ten)).toBe(3000);
    expect(secs("48:30", ten)).toBe(2910);
    expect(secs("sub 6 hours", { race_name: "T", race_type: "70.3" })).toBe(21600);
    expect(secs("sub 5:30", { race_name: "T", race_type: "70.3" })).toBe(19800);
  });
  it("skips anything else", () => {
    for (const g of ["Finish strong", "", "Top 10", "Lose 5 kg", "sub 20 min", "run 3 times a week"]) expect(secs(g), g).toBeNull();
    expect(goalSeconds("sub 2 hours", null)).toBeNull();
  });
});

describe("the score", () => {
  it("stays blank without enough data, and never counts a cleared plan against you", () => {
    expect(assess(base())).toMatchObject({ score: null, tone: null });
    expect(assess(base({ activities: [run(-1, 8)] })).score).toBeNull();
    expect(assess(base({ connected: false, sessions: planned([-1]) })).score).toBeNull();
    expect(get(base({ activities: steady() }), "plan").score).toBeNull();
    expect(assess(base({ activities: steady() })).score).toBeGreaterThanOrEqual(70);
  });

  it("works from ticks alone without Garmin", () => {
    const s = planned([-8, -6, -4, -2]);
    expect(assess(base({ connected: false, sessions: s.map((x) => ({ ...x, done: true })) }))).toMatchObject({ score: 100, verdict: "Going really well" });
    expect(assess(base({ connected: false, sessions: [{ ...s[0], done: true }, ...s.slice(1)] })).score).toBe(25);
    expect(assess(base({ connected: false, sessions: s })).score).toBeNull(); // nothing ticked isn't nothing done
    expect(assess(base({ connected: true, activities: steady(9).slice(9), sessions: s })).parts[0].score).toBe(0); // the watch knows
    expect(assess(base({ connected: false, sessions: s })).parts).toHaveLength(1);
  });

  it("credits short and swapped sessions in part, and leaves out rest days and what's still to come", () => {
    const s: PlanSession[] = [...planned([-8, -6, -4, -2, 0, 2]), { date: d(-3), sport: "rest", title: "Rest" }];
    const acts = [run(-8, 8), run(-6, 3), run(-4, 0, 0, { id: "swim", type: "swimming", distance: 2, duration: 3000 })];
    const p = get(base({ sessions: s, activities: acts }), "plan");
    expect(p.score).toBe(Math.round(((1 + 0.6 + 0.7) / 4) * 100));
    expect(p.text).toBe("2 of 4 sessions done in the last 2 weeks, 1 cut short, 1 swapped for your own workout.");
  });

  it("flags a load spike whatever else looks good, and allows easing off in a taper", () => {
    const spike = [...steady(), run(0, 30), run(-2, 28), run(-4, 25)];
    const a = assess(base({ activities: spike, sessions: planned([-8, -6, -4, -2]).map((x) => ({ ...x, done: true })) }));
    expect(a.parts.find((p) => p.key === "load")).toMatchObject({ score: 20, tone: "warn" });
    expect(a).toMatchObject({ verdict: "Ease off a little", tone: "warn" });
    const light = steady().filter((x) => x.startTime < NOW - 5 * 86_400_000);
    expect(get(base({ activities: light }), "load").score).toBeLessThanOrEqual(60);
    expect(get(base({ activities: light, profile: { ...HALF, race_date: d(10) } }), "load").score).toBe(95);
  });

  it("sees fitness improving and slipping from speed at the same heart rate", () => {
    const at = (late: number) => steady(8).map((x) => (x.startTime > NOW - 28 * 86_400_000 ? { ...x, avgPace: late, duration: x.distance * late } : x));
    expect(get(base({ activities: at(342), profile: HALF }), "fitness").score).toBe(100);
    expect(get(base({ activities: at(360), profile: HALF }), "fitness").score).toBe(75);
    const slow = get(base({ activities: at(383), profile: HALF }), "fitness");
    expect(slow.score).toBeLessThan(40);
    expect(slow.text).toContain("slower for the same heart rate");
  });

  it("measures the race goal, and recovery on the readiness ring's own levels", () => {
    const quick = get(base({ activities: [...steady(), run(-6, 10, 300)], profile: HALF }), "race");
    expect(quick.text).toMatch(/^On course for about \d h \d\d, inside your 2 h 00 goal/);
    expect(quick.score).toBeGreaterThan(80);
    expect(get(base({ activities: steady().map((x) => ({ ...x, avgPace: 450, duration: x.distance * 450 })), profile: HALF }), "race").score).toBeLessThan(70);
    expect(get(base({ activities: steady() }), "race").score).toBeNull();
    const nights = (last: number): DailyWellness[] => Array.from({ length: 10 }, (_, n) => ({ date: d(n - 9), hrv: n === 9 ? last : 50, restingHeartRate: 50 }) as DailyWellness);
    expect(get(base({ wellness: nights(60) }), "recovery").tone).toBe("good");
    expect(get(base({ wellness: nights(30) }), "recovery").tone).toBe("warn");
    expect(get(base({ wellness: nights(60).slice(0, 5) }), "recovery").score).toBeNull(); // too old
  });
});

it("gives the tip for what holds the score back most, not for normal recovery", () => {
  const nights = Array.from({ length: 10 }, (_, n) => ({ date: d(n - 9), hrv: 50, restingHeartRate: 50, sleepScore: 60 }) as DailyWellness);
  const a = assess(base({ activities: steady(), wellness: nights, sessions: planned([-8, -6, -4, -2]) }));
  expect(a.parts.find((p) => p.key === "recovery")?.tone).toBe("ok");
  expect(a.next).toMatch(/planned sessions/);
});

describe("after every workout", () => {
  const sessions = planned([-9, -7, -5, -3, -1]);
  const acts = [...steady().filter((a) => a.startTime < NOW - 14 * 86_400_000), run(-9, 8), run(-7, 8), run(-5, 8), run(-1, 8)];
  it("shows what the latest one did", () => {
    const e = latestEffect(base({ activities: acts, sessions }))!;
    expect(e.entry.date).toBe(d(-1));
    expect(e.text).toBe("run 8 km, 48 min: just as planned");
    expect(e.change).toBeGreaterThan(0);
    expect(latestEffect(base({ activities: steady().filter((a) => a.startTime < NOW - 9 * 86_400_000) }))).toBeNull();
  });
  it("keeps a score for each recent workout, judged only on what was known then", () => {
    const h = scoreHistory(base({ activities: acts, sessions }), 4);
    expect(h).toHaveLength(4);
    expect(h[3].score).toBe(assess(base({ activities: acts, sessions, now: acts[acts.length - 1].startTime + 8 * 360 * 1000 + 60_000 })).score);
    const earlier = scoreHistory(base({ activities: acts.slice(0, -1), sessions }), 3);
    expect(h.slice(0, 3)).toEqual(earlier); // a later workout doesn't rewrite them
  });
  it("gives the coach the same numbers", () => {
    const a = assess(base({ activities: acts, sessions, profile: HALF }));
    expect(assessmentText(a)).toContain(`${a.score}/100, ${a.verdict}`);
    expect(assessmentText(assess(base()))).toBe("");
  });
});
