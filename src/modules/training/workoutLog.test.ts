import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { actualHours, adaptMessage, buildWorkoutLog, handledWorkouts, markHandled, workoutLogText, workoutsToAdapt } from "./workoutLog.ts";

const TODAY = "2026-12-17"; // a Thursday
let n = 0;
const act = (date: string, type: string, distance: number, min: number, extra: Partial<TrainingActivity> = {}, time = "07:00"): TrainingActivity => ({
  id: `a${++n}`, name: "Secret Road run", type: type as TrainingActivity["type"], startTime: Date.parse(`${date}T${time}:00+08:00`), endTime: 0,
  distance, duration: min * 60, avgPace: 0, source: "garmin", ...extra,
});
const PLAN: PlanSession[] = [
  { date: "2026-12-14", sport: "run", title: "Easy run", distance_km: 8 },
  { date: "2026-12-15", sport: "ride", title: "Endurance ride", distance_km: 40 },
  { date: "2026-12-16", sport: "rest", title: "Rest" },
  { date: "2026-12-17", sport: "run", title: "Tempo", distance_km: 10 },
  { date: "2026-12-19", sport: "run", title: "Long run", distance_km: 18 },
];
const verdicts = (acts: TrainingActivity[], plan = PLAN) => buildWorkoutLog(acts, plan, TODAY).workouts.map((e) => [e.date.slice(8), e.sport, e.verdict]);

describe("workouts against the plan", () => {
  it("compares the real amount with the planned one", () => {
    expect(verdicts([act("2026-12-14", "running", 8.4, 50)])).toEqual([["14", "run", "planned"]]);
    expect(verdicts([act("2026-12-14", "running", 3, 20)])).toEqual([["14", "run", "short"]]);
    expect(verdicts([act("2026-12-14", "trail_running", 14, 90)])).toEqual([["14", "run", "long"]]);
  });

  it("spots own workouts: on a rest day, instead of the plan, and as a second session", () => {
    const log = buildWorkoutLog([
      act("2026-12-16", "running", 15.2, 88, { avgHeartRate: 162, trainingLoad: 210 }),
      act("2026-12-15", "swimming", 1.5, 40),
      act("2026-12-14", "running", 8, 48),
      act("2026-12-14", "running", 4, 25, {}, "19:00"),
    ], PLAN, TODAY);
    expect(log.workouts.map((e) => [e.sport, e.km, e.verdict, e.plan])).toEqual([
      ["run", 15.2, "extra", "rest day"],
      ["swim", 1.5, "extra", "Endurance ride 40 km"],
      ["run", 8, "planned", "Easy run 8 km"],
      ["run", 4, "extra", undefined],
    ]);
    expect(log.missed).toEqual([{ date: "2026-12-15", plan: "Endurance ride 40 km" }]);
  });

  it("matches both legs of a brick and uses Singapore dates", () => {
    const brick: PlanSession[] = [{ date: "2026-12-16", sport: "brick", title: "Brick", ride_km: 30, run_km: 5 }];
    expect(verdicts([act("2026-12-16", "cycling", 31, 70, {}, "00:30"), act("2026-12-16", "running", 5, 30)], brick).map((v) => v[2])).toEqual(["planned", "planned"]);
  });

  it("writes short lines for the coach without activity names, and caps them", () => {
    const text = workoutLogText(buildWorkoutLog([act("2026-12-16", "running", 15.2, 88, { avgHeartRate: 162 })], PLAN, TODAY));
    expect(text).toContain("2026-12-16 run 15.2 km, 88 min, avg HR 162: OWN WORKOUT, not in the plan (planned that day: rest day)");
    expect(text).toContain("Missed: 2026-12-15 Endurance ride 40 km; 2026-12-14 Easy run 8 km.");
    expect(text).not.toContain("Secret");
    const many = Array.from({ length: 60 }, (_, i) => act(`2026-12-${String(4 + (i % 13)).padStart(2, "0")}`, "running", 5, 30));
    expect(workoutLogText(buildWorkoutLog(many, PLAN, TODAY)).split("\n").length).toBeLessThanOrEqual(17);
    expect(workoutLogText(buildWorkoutLog([], [], TODAY))).toBe("");
  });

  it("offers to adapt only to recent, real, unhandled training with sessions left to change", () => {
    const own = act("2026-12-16", "running", 15, 88);
    const acts = [own, act("2026-12-16", "walking", 3, 40), act("2026-12-16", "cycling", 4, 12), act("2026-12-14", "swimming", 2, 50), act("2026-12-17", "running", 10, 60)];
    const ask = (plan = PLAN, handled: string[] = []) => workoutsToAdapt(buildWorkoutLog(acts, plan, TODAY), plan, TODAY, handled).map((e) => e.id);
    expect(ask()).toEqual([own.id]);
    expect(ask(PLAN, [own.id])).toEqual([]);
    expect(ask(PLAN.slice(0, 4))).toEqual([]); // nothing after today to change
    expect(ask([])).toEqual([]);
    expect(adaptMessage(buildWorkoutLog([own], PLAN, TODAY).workouts)).toBe("I did my own training: run 15 km, 88 min on 2026-12-16. Please adapt the rest of my plan to it.");
  });

  it("adds up the hours really trained", () => {
    expect(actualHours([act("2026-12-14", "running", 8, 60), act("2026-12-15", "cycling", 40, 90), act("2026-12-15", "walking", 5, 60), act("2026-12-01", "running", 8, 60)], "2026-12-14", "2026-12-20")).toBe(2.5);
  });
});

describe("handled workouts", () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
  });
  afterEach(() => vi.unstubAllGlobals());
  it("remembers each workout once", () => {
    markHandled(["a", "b"]); markHandled(["b", "c"]);
    expect(handledWorkouts()).toEqual(["a", "b", "c"]);
  });
});

describe("the coach's context", () => {
  it("counts sessions done on the watch, and real hours in recent weeks", () => {
    const last = { title: "Last", sessions: [{ date: "2026-12-08", sport: "run" as const, title: "Run", duration_min: 60 }] };
    const plan = { title: "Now", sessions: PLAN, weeks: [last, { title: "Now", sessions: PLAN }] };
    const actual = { isDone: (s: PlanSession) => s.date === "2026-12-14" || s.date === "2026-12-08", hours: () => 7.5 };
    const status = (a?: typeof actual) => L.coachContext(null, plan, TODAY, a).current_plan?.sessions.map((s) => s.status);
    expect(status()).toEqual(["not done", "not done", "not done", "today", "upcoming"]);
    expect(status(actual)).toEqual(["done", "not done", "not done", "today", "upcoming"]);
    expect(L.coachContext(null, plan, TODAY, actual).recent_weeks).toEqual([expect.objectContaining({ done: 1, done_h: 1, actual_h: 7.5 })]);
    expect(L.coachContext(null, plan, TODAY).recent_weeks?.[0]).not.toHaveProperty("actual_h");
  });
});
