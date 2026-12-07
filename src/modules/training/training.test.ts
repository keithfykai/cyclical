import { describe, expect, it } from "vitest";
import type { DailyWellness, Readiness } from "../../app/types.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import {
  DAY_MS, activityLoads, activityRollup, bestBaseEffort, formatDuration, formatPace, garminVo2, loadRatio, loadStatus,
  personalRecords, predictRace, predictRuns, raceTarget, riegel, startOfWeek, usualDistance, weeklyBySport, weeklyTrend,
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
    expect(pr).toEqual({ run: 2502, ride: 4800, swim: 1800, total: 2502 + 4800 + 1800 });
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
    // Triathlon unchanged: legs and a total.
    expect(predictRace(raceTarget({ race_type: "sprint" })!, acts, NOW)).toEqual({ run: 1200, ride: 2400, swim: 900, total: 1200 + 2400 + 900 });
    // No training: nothing to predict.
    expect(predictRace(raceTarget({ race_type: "10k" })!, [], NOW)).toEqual({ run: null, ride: null, swim: null, total: null });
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
    expect(suggestTarget({ readiness: r("ready"), mode: "ride", usualKm: 140, currentKm: 30 })?.distanceKm).toBe(150);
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
