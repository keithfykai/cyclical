import { describe, expect, it } from "vitest";
import type { DailyWellness, Readiness } from "../../app/types.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import {
  DAY_MS, activityLoads, activityRollup, bestBaseEffort, formatDuration, formatPace, garminVo2, loadRatio, loadStatus,
  personalRecords, predictRace, predictRuns, raceTarget, riegel, startOfWeek, usualDistance, weeklyBySport, weeklyTrend,
  CUTOFFS, checkCutoffs, climbSeconds, longestRecentRun, predictRideLeg, predictRunLeg, predictSwimLeg, predictTriathlon,
  rideDurationFactor, runFatigue, transitions,
} from "./analytics.ts";
import { buildCoachSummary } from "./coachSummary.ts";
import { readinessFromWellness } from "./readiness.ts";
import { suggestTarget } from "./suggestion.ts";
import { detailCandidates } from "./garminSync.ts";

const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime(); // Monday 7 Dec 2026, noon local

let n = 0;
function act(p: Partial<TrainingActivity> & { daysAgo: number }): TrainingActivity {
  const { daysAgo, ...rest } = p;
  const startTime = NOW - daysAgo * DAY_MS;
  return { id: `a${n++}`, name: "x", type: "running", startTime, endTime: startTime, distance: 0, duration: 0, avgPace: 0, source: "garmin", ...rest };
}

describe("readiness (run_bro readiness.ts)", () => {
  const day = (date: string, w: Partial<DailyWellness>): DailyWellness => ({ date, ...w });
  it("is unknown without data", () => {
    expect(readinessFromWellness([]).level).toBe("unknown");
    expect(readinessFromWellness([day("2026-12-07", {})])).toMatchObject({ level: "unknown", score: null, label: "No data" });
  });
  it("scores today against the 14-day baseline", () => {
    const prior = Array.from({ length: 14 }, (_, i) => day(`2026-11-${String(i + 10).padStart(2, "0")}`, { hrv: 50, restingHeartRate: 50 }));
    // HRV +10 % → 75; RHR at baseline → 50; sleep score 80; body battery 90 → mean 73.75 → 74
    const r = readinessFromWellness([...prior, day("2026-12-07", { hrv: 55, restingHeartRate: 50, sleepScore: 80, bodyBatteryHigh: 90 })]);
    expect(r).toMatchObject({ level: "ready", score: 74, label: "Ready · 74", color: "#59f2e4" });
    // HRV −20 % → 0; RHR +5 → 10; sleep 6 h (no score) → 63.75; → mean 24.6 → 25
    const bad = readinessFromWellness([...prior, day("2026-12-07", { hrv: 40, restingHeartRate: 55, sleepSeconds: 6 * 3600 })]);
    expect(bad).toMatchObject({ level: "recover", score: 25 });
    const mid = readinessFromWellness([day("2026-12-07", { sleepScore: 60 })]);
    expect(mid).toMatchObject({ level: "moderate", score: 60 });
  });
});

describe("weeks and volume", () => {
  it("starts weeks on Monday", () => {
    expect(new Date(startOfWeek(NOW)).getDay()).toBe(1);
    expect(startOfWeek(new Date(2026, 11, 13, 23).getTime())).toBe(new Date(2026, 11, 7).getTime());
  });
  it("sums distance and time by sport per week", () => {
    const acts = [
      act({ daysAgo: 0, type: "cycling", distance: 40, duration: 3600 }),
      act({ daysAgo: 0.1, type: "running", distance: 10, duration: 3000 }),
      act({ daysAgo: 0.2, type: "swimming", distance: 1.5, duration: 1800 }),
      act({ daysAgo: 0.3, type: "strength", distance: 0, duration: 1200 }),
      act({ daysAgo: 3, type: "cycling", distance: 20, duration: 1800 }), // last week (Fri)
    ];
    const w = weeklyBySport(acts, 2, NOW);
    expect(w).toHaveLength(2);
    expect(w[1]).toMatchObject({ ride: { km: 40, minutes: 60, count: 1 }, run: { km: 10, minutes: 50 }, swim: { km: 1.5, minutes: 30 }, other: { minutes: 20 } });
    expect(w[0]?.ride).toEqual({ km: 20, minutes: 30, count: 1 });
  });
  it("computes pace, speed and HR trends with gaps", () => {
    const acts = [
      act({ daysAgo: 0, type: "running", distance: 10, duration: 3000, avgPace: 300, avgHeartRate: 150 }),
      act({ daysAgo: 0, type: "running", distance: 5, duration: 1600, avgPace: 320, avgHeartRate: 160 }),
      act({ daysAgo: 0, type: "cycling", distance: 30, duration: 3600, movingTime: 3000 }),
    ];
    expect(weeklyTrend(acts, "pace", { weeks: 2, now: NOW }).map((p) => p.value)).toEqual([null, 310]);
    expect(weeklyTrend(acts, "speed", { weeks: 2, now: NOW }).map((p) => p.value)).toEqual([null, 36]);
    expect(weeklyTrend(acts, "hr", { weeks: 1, now: NOW, sport: "run" })[0]?.value).toBe(155);
  });
});

describe("training load", () => {
  it("classifies the ratio", () => {
    expect(loadStatus(0.7)).toBe("low");
    expect(loadStatus(1)).toBe("optimal");
    expect(loadStatus(1.4)).toBe("high");
    expect(loadStatus(1.6)).toBe("spike");
  });
  it("uses minutes when no activity has Garmin load", () => {
    // 60 min/week for 4 weeks → acute 60, chronic 60, ratio 1
    const acts = [1, 8, 15, 22].map((d) => act({ daysAgo: d, duration: 3600 }));
    expect(loadRatio(acts, NOW)).toMatchObject({ acute: 60, chronic: 60, ratio: 1, basis: "minutes", status: "optimal" });
  });
  it("uses Garmin load and fills gaps from the median load per minute", () => {
    const acts = [
      act({ daysAgo: 1, duration: 3600, trainingLoad: 120 }), // 2 / min
      act({ daysAgo: 2, duration: 1800 }), // estimated 60
    ];
    expect(activityLoads(acts)).toEqual({ loads: [120, 60], basis: "garmin" });
    // acute 180, chronic 180 / 4 = 45 → 4
    expect(loadRatio(acts, NOW)).toMatchObject({ acute: 180, chronic: 45, ratio: 4, status: "spike" });
  });
  it("has no ratio without training", () => {
    expect(loadRatio([], NOW)).toMatchObject({ ratio: null, status: null });
  });
});

describe("Riegel predictions", () => {
  it("applies T2 = T1 × (D2/D1)^1.06", () => {
    expect(riegel(1200, 5, 5)).toBe(1200);
    expect(Math.round(riegel(1200, 5, 10))).toBe(Math.round(1200 * Math.pow(2, 1.06)));
    expect(Math.round(riegel(1200, 5, 10))).toBe(2502);
    expect(Number.isNaN(riegel(0, 5, 10))).toBe(true);
  });
  it("predicts the standard distances from the best recent run", () => {
    const acts = [
      act({ daysAgo: 3, distance: 5, avgPace: 240, duration: 1200 }), // 20:00 5K
      act({ daysAgo: 10, distance: 10, avgPace: 270, duration: 2700 }), // 45:00 10K (predicts slower)
      act({ daysAgo: 200, distance: 5, avgPace: 200, duration: 1000 }), // too old
      act({ daysAgo: 1, distance: 2, avgPace: 180, duration: 360 }), // too short
      act({ daysAgo: 1, type: "cycling", distance: 40, avgPace: 90, duration: 3600 }),
    ];
    const base = bestBaseEffort(acts, NOW);
    expect(base).toMatchObject({ km: 5, seconds: 1200 });
    const p = predictRuns(base!);
    expect(p.map((x) => x.key)).toEqual(["5k", "10k", "half", "full"]);
    expect(p[0]?.seconds).toBe(1200);
    expect(p[1]?.seconds).toBe(2502);
    expect(p[3]?.seconds).toBe(Math.round(1200 * Math.pow(42.195 / 5, 1.06)));
    expect(bestBaseEffort([], NOW)).toBeNull();
  });
  it("reads the coach's race and predicts its legs", () => {
    expect(raceTarget(null)).toBeNull();
    expect(raceTarget({ race_type: "none" })).toBeNull();
    const oly = raceTarget({ race_name: "OSIM Triathlon", race_type: "olympic", race_date: "2027-04-10" });
    expect(oly).toMatchObject({ name: "OSIM Triathlon", runKm: 10, legs: { swimKm: 1.5, rideKm: 40, runKm: 10 } });
    expect(raceTarget({ race_name: "Standard Chartered Half Marathon" })?.runKm).toBe(21.0975);
    expect(raceTarget({ race_name: "Sundown Marathon" })?.runKm).toBe(42.195);
    expect(raceTarget({ race_name: "Shape Run 15km" })?.runKm).toBe(15);
    const acts = [
      act({ daysAgo: 3, distance: 5, avgPace: 240, duration: 1200 }),
      act({ daysAgo: 5, type: "cycling", distance: 30, duration: 3600 }), // 30 km/h → 40 km in 80 min
      act({ daysAgo: 6, type: "swimming", distance: 1, duration: 1200 }), // 2:00/100m → 1.5 km in 30 min
    ];
    const pr = predictRace(oly!, acts, NOW);
    // Legs adjusted for race conditions (see "triathlon predictions"); flat fields are the likely times.
    // Swim +8 % open water; bike 80 min off 1 h rides: (1/1.333)^0.07 slower; run 10 km +7 % (5 km longest run
    // is 2/3 of the 7.5 km 'ready' mark, so between 8 % and 6.5 %); transitions 5 min.
    expect(pr.swim).toBe(1944);
    expect(pr.ride).toBe(Math.round(4800 / Math.pow(1 / (4800 / 3600), 0.07)));
    expect(pr.run).toBe(Math.round(riegel(1200, 5, 10) * 1.07));
    expect(pr.total).toBe(pr.swim! + pr.ride! + pr.run! + 300);
    expect(pr.tri?.cutoff).toBeNull(); // olympic: no standard cut-off
  });
  it("reads running, cycling and swim races from the race type", () => {
    expect(raceTarget({ race_type: "marathon", race_name: "Sundown Marathon" })).toMatchObject({ name: "Sundown Marathon", sport: "run", km: 42.195, runKm: 42.195, legs: null, typeLabel: "Marathon" });
    expect(raceTarget({ race_type: "5k" })).toMatchObject({ name: "5K", sport: "run", km: 5, runKm: 5 });
    expect(raceTarget({ race_type: "10k" })?.km).toBe(10);
    expect(raceTarget({ race_type: "half_marathon" })?.km).toBe(21.0975);
    expect(raceTarget({ race_type: "ultra" })).toMatchObject({ sport: "run", km: 50, typeLabel: "Ultra (50 km)" });
    expect(raceTarget({ race_type: "ultra", race_distance_km: 100 })?.km).toBe(100);
    expect(raceTarget({ race_type: "ride", race_name: "Gran Fondo", race_distance_km: 120 })).toMatchObject({ sport: "ride", km: 120, runKm: null, legs: null, typeLabel: "Cycling event (120 km)" });
    expect(raceTarget({ race_type: "ride" })).toMatchObject({ sport: "ride", km: null });
    expect(raceTarget({ race_type: "swim", race_distance_km: 2 })).toMatchObject({ sport: "swim", km: 2, runKm: null, legs: null });
    expect(raceTarget({ race_type: "ironman" })).toMatchObject({ sport: "triathlon", km: null, legs: { swimKm: 3.8, rideKm: 180, runKm: 42.195 } });
    // No race type: the name still gives a run distance.
    expect(raceTarget({ race_name: "Sundown Marathon" })).toMatchObject({ sport: "run", runKm: 42.195 });
    expect(raceTarget({ race_name: "Some Race" })).toMatchObject({ sport: null, runKm: null, km: null });
  });
  it("predicts run, ultra, ride and swim races", () => {
    const acts = [
      act({ daysAgo: 3, distance: 5, avgPace: 240, duration: 1200 }), // 20:00 5K
      act({ daysAgo: 5, type: "cycling", distance: 30, duration: 3600 }), // 30 km/h
      act({ daysAgo: 8, type: "cycling", distance: 40, duration: 3000, isIndoor: true }), // indoor: ignored
      act({ daysAgo: 70, type: "cycling", distance: 40, duration: 2400 }), // too old: ignored
      act({ daysAgo: 6, type: "swimming", distance: 1, duration: 1200 }), // 2:00/100m
    ];
    const run = predictRace(raceTarget({ race_type: "marathon" })!, acts, NOW);
    expect(run).toEqual({ run: Math.round(1200 * Math.pow(42.195 / 5, 1.06)), ride: null, swim: null, total: null });
    const ultra = predictRace(raceTarget({ race_type: "ultra", race_distance_km: 100 })!, acts, NOW);
    expect(ultra.run).toBe(Math.round(1200 * Math.pow(100 / 5, 1.06)));
    expect(ultra.total).toBeNull();
    expect(predictRace(raceTarget({ race_type: "ride", race_distance_km: 120 })!, acts, NOW)).toEqual({ run: null, ride: 14400, swim: null, total: null });
    expect(predictRace(raceTarget({ race_type: "swim", race_distance_km: 3 })!, acts, NOW)).toEqual({ run: null, ride: null, swim: 3600, total: null });
    expect(predictRace(raceTarget({ race_type: "ride" })!, acts, NOW)).toEqual({ run: null, ride: null, swim: null, total: null });
    // Triathlon: likely legs plus transitions. 5 km longest run = the whole sprint leg, so +4 % (mid).
    const sprint = predictRace(raceTarget({ race_type: "sprint" })!, acts, NOW);
    expect(sprint).toMatchObject({ run: 1248, ride: 2400, swim: 972, total: 1248 + 2400 + 972 + 240 });
    // No training: nothing to predict.
    expect(predictRace(raceTarget({ race_type: "10k" })!, [], NOW)).toEqual({ run: null, ride: null, swim: null, total: null });
  });
});

describe("triathlon predictions", () => {
  it("adds open-water time to pool pace", () => {
    // 2:00/100 m = 1200 s/km; 3.8 km = 4560 s; +3 % / +8 %.
    expect(predictSwimLeg(1200, 3.8)).toEqual({ best: 4697, likely: 4925 });
  });
  it("slows the bike for race length, not for shorter races", () => {
    expect(rideDurationFactor(1, 2, 0.07)).toBe(1);
    expect(rideDurationFactor(7.2, 2, 0.07)).toBeCloseTo(Math.pow(2 / 7.2, 0.07), 10);
    expect(rideDurationFactor(7.2, 2, 0.07)).toBeCloseTo(0.914, 3);
    // Training length is clamped (0.75–4 h): a 10-minute ride doesn't make everything look long.
    expect(rideDurationFactor(2, 0.1, 0.07)).toBeCloseTo(Math.pow(0.75 / 2, 0.07), 10);
    expect(rideDurationFactor(3, 6, 0.07)).toBe(1);
  });
  it("adds time for bike climbing, more for slower riders", () => {
    expect(climbSeconds(0, 25, 150)).toBe(0);
    expect(climbSeconds(1000, 27, 150)).toBe(1500); // 10 × 150 s at the reference speed
    expect(climbSeconds(1000, 20, 150)).toBeCloseTo(1500 * 27 / 20, 6);
    expect(climbSeconds(1000, 50, 150)).toBe(1200); // scale floored at 0.8
    expect(climbSeconds(1000, 10, 150)).toBe(2250); // capped at 1.5
  });
  it("builds the bike leg: flat, then with climbing", () => {
    // 25 km/h (144 s/km), 2 h training rides, 180 km.
    const flat = predictRideLeg(144, 2, 180, null);
    expect(flat.best).toBe(Math.round(25920 / Math.pow(2 / 7.2, 0.04)));
    expect(flat.likely).toBe(Math.round(25920 / Math.pow(2 / 7.2, 0.07)));
    const hilly = predictRideLeg(144, 2, 180, 1400);
    expect(Math.abs(hilly.likely - flat.likely - climbSeconds(1400, 180 / (flat.likely / 3600), 150))).toBeLessThanOrEqual(1);
    expect(hilly.best).toBeLessThan(hilly.likely);
  });
  it("slows the run off the bike by race type and long-run evidence", () => {
    // No long runs: slow end of the range.
    const none = runFatigue("ironman", 0, 42.195);
    expect(none.best).toBeCloseTo(0.225, 10);
    expect(none.likely).toBeCloseTo(0.30, 10);
    // Long run of 75 % of the leg or more: fast end.
    const ready = runFatigue("ironman", 32, 42.195);
    expect(ready.best).toBeCloseTo(0.15, 10);
    expect(ready.likely).toBeCloseTo(0.225, 10);
    const half = runFatigue("ironman", 0.75 * 42.195 / 2, 42.195);
    expect(half.best).toBeCloseTo(0.1875, 10);
    expect(half.likely).toBeCloseTo(0.2625, 10);
    expect(runFatigue("sprint", 10, 5).best).toBeCloseTo(0.03, 10);
    expect(runFatigue("sprint", 10, 5).likely).toBeCloseTo(0.04, 10);
    expect(runFatigue("olympic", 0, 10).likely).toBeCloseTo(0.08, 10);
    expect(runFatigue("70.3", 0, 21.0975).likely).toBeCloseTo(0.15, 10);
    expect(predictRunLeg(10000, { best: 0.1, likely: 0.2 })).toEqual({ best: 11000, likely: 12000 });
  });
  it("adds transitions by race type", () => {
    expect(transitions("sprint").total.likely).toBe(240);
    expect(transitions("olympic").total.likely).toBe(300);
    expect(transitions("70.3").total.likely).toBe(480);
    expect(transitions("ironman")).toEqual({ t1: { best: 294, likely: 420 }, t2: { best: 210, likely: 300 }, total: { best: 504, likely: 720 } });
  });
  it("checks the cut-offs", () => {
    const h = 3600;
    expect(checkCutoffs("olympic", { swim: 1800, t1: 180, ride: 4800, total: 9000 })).toBeNull();
    expect(checkCutoffs("ironman", { swim: null, t1: 420, ride: null, total: null })).toBeNull();
    expect(checkCutoffs("ironman", { swim: 1.3 * h, t1: 420, ride: 6 * h, total: 12 * h })).toMatchObject({ status: "comfortable", label: "Comfortably inside every cut-off." });
    // Only the swim known: don't claim every cut-off.
    expect(checkCutoffs("ironman", { swim: 1.3 * h, t1: 420, ride: null, total: null })?.label).toBe("Comfortably inside the swim cut-off. Log rides and runs to check the rest.");
    // 16 h finish: past 90 % of 17 h.
    expect(checkCutoffs("ironman", { swim: 1.3 * h, t1: 420, ride: 7 * h, total: 16 * h })).toMatchObject({ status: "close", point: "finish", limit: CUTOFFS.ironman!.finish });
    // Off the bike at 10:42: past the 10:30 bike cut-off, even with a 16:30 finish.
    const risk = checkCutoffs("ironman", { swim: 1.5 * h, t1: 720, ride: 9 * h, total: 16.5 * h });
    expect(risk).toMatchObject({ status: "at_risk", point: "bike", likely: 1.5 * h + 720 + 9 * h });
    expect(risk?.label).toBe("At risk of missing the bike cut-off (10:30:00): likely 10:42:00.");
    // 70.3 swim at 1:12 misses 1:10.
    expect(checkCutoffs("70.3", { swim: 72 * 60, t1: 300, ride: 3 * h, total: 6 * h })).toMatchObject({ status: "at_risk", point: "swim" });
    expect(checkCutoffs("70.3", { swim: 40 * 60, t1: 300, ride: 3 * h, total: 8 * h })).toMatchObject({ status: "close", point: "finish" });
  });
  it("predicts an Ironman: 50:00 10 km, 25 km/h rides, 2:00/100 m, 1400 m of climbing", () => {
    const acts = [
      act({ daysAgo: 4, distance: 10, avgPace: 300, duration: 3000 }), // 50:00 10 km
      act({ daysAgo: 9, distance: 16, avgPace: 360, duration: 5760 }), // longest run 16 km
      act({ daysAgo: 5, type: "cycling", distance: 50, duration: 7200 }), // 25 km/h, 2 h
      act({ daysAgo: 12, type: "cycling", distance: 50, duration: 7200 }),
      act({ daysAgo: 6, type: "swimming", distance: 2, duration: 2400 }), // 2:00/100 m
    ];
    expect(longestRecentRun(acts, NOW)).toBe(16);
    const tri = predictTriathlon("ironman", acts, { bikeElevationM: 1400, now: NOW });
    expect(tri.climbM).toBe(1400);
    expect(tri.swim).toEqual(predictSwimLeg(1200, 3.8));
    expect(tri.ride).toEqual(predictRideLeg(144, 2, 180, 1400));
    const fatigue = runFatigue("ironman", 16, 42.195);
    expect(tri.runFatigue).toEqual(fatigue);
    const open = riegel(3000, 10, 42.195); // ≈ 3:49:50 fresh
    expect(tri.run).toEqual(predictRunLeg(open, fatigue));
    expect(tri.transitions).toEqual({ best: 504, likely: 720 });
    expect(tri.total).toEqual({
      best: tri.swim!.best + tri.ride!.best + tri.run!.best + 504,
      likely: tri.swim!.likely + tri.ride!.likely + tri.run!.likely + 720,
    });
    // Sanity: a realistic age-group Ironman, well slower than the fresh legs added up (~13 h 18 m).
    expect(tri.total!.likely).toBeGreaterThan(14.5 * 3600);
    expect(tri.total!.likely).toBeLessThan(15.5 * 3600);
    expect(tri.total!.best).toBeLessThan(tri.total!.likely);
    // Off the bike around 10 h: inside the 10:30 cut-off but close to it.
    expect(tri.cutoff).toMatchObject({ status: "close", point: "bike" });
    // No climbing given: a flat course is assumed and the bike is quicker.
    const flat = predictTriathlon("ironman", acts, { now: NOW });
    expect(flat.climbM).toBeNull();
    expect(flat.ride!.likely).toBeLessThan(tri.ride!.likely);
  });
  it("reads the course climbing from the profile and passes it through predictRace", () => {
    const t = raceTarget({ race_type: "ironman", race_bike_elevation_m: 1400 } as Parameters<typeof raceTarget>[0]);
    expect(t).toMatchObject({ triType: "ironman", bikeElevationM: 1400 });
    expect(raceTarget({ race_type: "ironman" })?.bikeElevationM).toBeNull();
    expect(raceTarget({ race_type: "70.3", race_bike_elevation_m: "lots" } as unknown as Parameters<typeof raceTarget>[0])?.bikeElevationM).toBeNull();
    const acts = [act({ daysAgo: 5, type: "cycling", distance: 50, duration: 7200 })];
    const pr = predictRace(t!, acts, NOW);
    expect(pr.ride).toBe(predictRideLeg(144, 2, 180, 1400).likely);
    expect(pr.tri?.climbM).toBe(1400);
    expect(pr.run).toBeNull();
    expect(pr.total).toBeNull();
  });
});

describe("PRs, VO2 max, rollup", () => {
  it("finds run PRs by pace × distance and per-sport bests", () => {
    const acts = [
      act({ daysAgo: 1, distance: 10.2, avgPace: 280, id: "r1" }),
      act({ daysAgo: 2, distance: 5.1, avgPace: 250, id: "r2" }),
      act({ daysAgo: 3, type: "cycling", distance: 80, avgSpeed: 31.2, id: "c1" }),
      act({ daysAgo: 4, type: "cycling", distance: 25, avgSpeed: 33.1, id: "c2" }),
    ];
    const prs = Object.fromEntries(personalRecords(acts).map((p) => [p.key, p]));
    expect(prs["5km"]).toMatchObject({ value: formatDuration(1250), activityId: "r2" });
    expect(prs["10km"]).toMatchObject({ value: formatDuration(2800), activityId: "r1" });
    expect(prs.half_marathon).toBeUndefined();
    expect(prs.longest_ride).toMatchObject({ value: "80.0 km", activityId: "c1" });
    expect(prs.fastest_ride).toMatchObject({ value: "33.1 km/h", activityId: "c2" });
  });
  it("prefers Garmin's daily VO2 max series, else activities", () => {
    const w: DailyWellness[] = [{ date: "2026-12-01", vo2Max: 50.04, vo2MaxCycling: 54 }, { date: "2026-12-05", vo2Max: 51 }];
    expect(garminVo2([], w, "run")).toMatchObject({ latest: 51, source: "daily" });
    expect(garminVo2([], w, "ride")).toMatchObject({ latest: 54, source: "daily" });
    expect(garminVo2([act({ daysAgo: 1, type: "cycling", vo2Max: 56 })], [], "ride")).toMatchObject({ latest: 56, source: "activity" });
    expect(garminVo2([], [], "run")).toBeNull();
  });
  it("rolls up the last 28 days for the store", () => {
    const r = activityRollup([act({ daysAgo: 1, type: "cycling", distance: 30, duration: 3600, name: "Ride" }), act({ daysAgo: 40, distance: 5 })], NOW);
    expect(r).toMatchObject({ count: 1, bySport: { ride: { count: 1, km: 30, minutes: 60 } }, lastActivity: { sport: "ride", name: "Ride", km: 30 } });
    expect(activityRollup([], NOW)).toMatchObject({ count: 0, from: null, lastActivity: null });
  });
  it("formats pace and durations", () => {
    expect(formatPace(299.6)).toBe("5:00");
    expect(formatPace(0)).toBe("--:--");
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(formatDuration(65)).toBe("1:05");
  });
});

describe("readiness suggestion", () => {
  const r = (level: Readiness["level"]): Readiness => ({ level, score: 50, label: "", color: "", advice: "advice" });
  it("scales the usual distance by readiness", () => {
    expect(suggestTarget({ readiness: r("recover"), mode: "ride", usualKm: 40, currentKm: 30 })).toMatchObject({ distanceKm: 24, gainM: 0, flat: true, allowLong: false });
    expect(suggestTarget({ readiness: r("moderate"), mode: "ride", usualKm: 40, currentKm: 30 })).toMatchObject({ distanceKm: 34, flat: false });
    expect(suggestTarget({ readiness: r("ready"), mode: "run", usualKm: 10, currentKm: 5 })).toMatchObject({ distanceKm: 13, gainM: 130, allowLong: true });
  });
  it("falls back to the current target and clamps to the mode's range", () => {
    expect(suggestTarget({ readiness: r("recover"), mode: "run", usualKm: null, currentKm: 1 })?.distanceKm).toBe(1);
    expect(suggestTarget({ readiness: r("ready"), mode: "ride", usualKm: 190, currentKm: 30 })?.distanceKm).toBe(200);
  });
  it("is null for swims and unknown readiness", () => {
    expect(suggestTarget({ readiness: r("ready"), mode: "swim", usualKm: 2, currentKm: 2 })).toBeNull();
    expect(suggestTarget({ readiness: r("unknown"), mode: "ride", usualKm: 30, currentKm: 30 })).toBeNull();
    expect(suggestTarget({ readiness: null, mode: "ride", usualKm: 30, currentKm: 30 })).toBeNull();
  });
  it("usual distance is the 28-day median", () => {
    const acts = [10, 20, 30].map((km, i) => act({ daysAgo: i + 1, type: "cycling", distance: km }));
    expect(usualDistance(acts, "ride", NOW)).toBe(20);
    expect(usualDistance(acts.slice(0, 1), "ride", NOW)).toBeNull();
  });
});

describe("coach summary", () => {
  it("summarises load, readiness, trends, VO2 and key sessions as text", () => {
    const acts = [
      act({ daysAgo: 1, type: "cycling", distance: 60, duration: 7200, trainingLoad: 180, avgHeartRate: 140 }),
      act({ daysAgo: 2, type: "running", distance: 10, duration: 3000, trainingLoad: 90 }),
    ];
    const wellness: DailyWellness[] = Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${String(i + 24).padStart(2, "0")}`.replace("11-31", "12-01"), hrv: i < 7 ? 40 : 50, restingHeartRate: 50, vo2Max: 52 }));
    const s = buildCoachSummary({ activities: acts, wellness, readiness: { level: "ready", score: 80, label: "", color: "", advice: "" }, now: NOW });
    expect(s?.by_sport).toEqual({ ride: { sessions: 1, km: 60, minutes: 120 }, run: { sessions: 1, km: 10, minutes: 50 } });
    expect(s?.hrv_ms).toBe("50 ms (prev wk 40 ms)");
    expect(s?.resting_hr).toBe("50 bpm (prev wk 50 bpm)");
    expect(s?.vo2max).toEqual({ run: 52 });
    expect(s?.text).toMatch(/Readiness today: ready \(80\/100\)/);
    expect(s?.text).toMatch(/Key sessions: .*ride, 60\.0 km, 120 min, avg HR 140, load 180/);
    expect(s?.text).not.toMatch(/lat|lng|latitude/i);
    expect(buildCoachSummary({ activities: [], wellness: [], readiness: null })).toBeNull();
  });
});

describe("insights (run_bro insightsStore)", async () => {
  const { generateInsights, currentStreak } = await import("./insights.ts");
  it("flags improving pace, mileage spikes and streaks over runs only", () => {
    const acts = [
      ...[0, 1, 2, 3, 4].map((d) => act({ daysAgo: d, distance: 8, avgPace: 290 })),
      act({ daysAgo: 9, distance: 10, avgPace: 310 }),
      act({ daysAgo: 0, type: "cycling", distance: 100, avgPace: 100 }), // ignored
    ];
    const types = generateInsights(acts, NOW).map((i) => i.type);
    expect(types).toContain("pace_improving");
    expect(types).toContain("mileage_spike");
    expect(types).toContain("consistency_good");
    expect(currentStreak(acts.filter((a) => a.type === "running"), NOW)).toBe(5);
    const pace = generateInsights(acts, NOW).find((i) => i.type === "pace_improving");
    expect(pace?.body).toBe("Your average pace this week is 4:50/km — faster than last week's 5:10/km. Keep building on this momentum.");
  });
  it("nudges when there are no runs this week", () => {
    expect(generateInsights([act({ daysAgo: 10, distance: 5, avgPace: 300 })], NOW).map((i) => i.title)).toEqual(["Get Back on Track"]);
    expect(generateInsights([], NOW)).toEqual([]);
  });
});

describe("detailCandidates (which activities get splits + a GPS track)", () => {
  const NOW = Date.UTC(2026, 11, 7);
  const act = (id: string, type: TrainingActivity["type"], daysAgo: number, extra: Partial<TrainingActivity> = {}): TrainingActivity => ({
    id, name: id, type, startTime: NOW - daysAgo * 86_400_000, endTime: NOW, distance: 10, duration: 3600, avgPace: 360,
    source: "garmin", garminId: id.replace("garmin_", ""), ...extra,
  });
  it("picks recent outdoor runs and rides, newest first, skipping stored, indoor, swims and old ones", () => {
    const list = [
      act("garmin_1", "running", 3),
      act("garmin_2", "cycling", 1),
      act("garmin_3", "swimming", 1),
      act("garmin_4", "running", 2, { isIndoor: true }),
      act("garmin_5", "trail_running", 120),
      act("garmin_6", "running", 5),
      act("garmin_7", "running", 4, { garminId: undefined }),
    ];
    const ids = detailCandidates(list, new Set(["garmin_6"]), NOW).map((a) => a.id);
    expect(ids).toEqual(["garmin_2", "garmin_1"]);
  });
  it("caps one sync at 20 downloads", () => {
    const many = Array.from({ length: 30 }, (_, i) => act(`garmin_${i + 1}`, "running", i % 60));
    expect(detailCandidates(many, new Set(), NOW)).toHaveLength(20);
  });
});

describe("trimCurves", () => {
  it("keeps Body Battery curves for the latest 3 days only", async () => {
    const { trimCurves } = await import("./garminSync.ts");
    const days = Array.from({ length: 5 }, (_, i) => ({ date: `2026-12-0${i + 1}`, bodyBatteryCurve: [[i, 50]] as [number, number][] }));
    expect(trimCurves(days).map((d) => !!d.bodyBatteryCurve)).toEqual([false, false, true, true, true]);
  });
});
