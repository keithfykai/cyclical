import { describe, expect, it } from "vitest";
import { intervalsEvents, intervalsWorkoutText, mapIntervalsActivity, mapIntervalsType, mapIntervalsWellness } from "./intervalsSync.ts";
import type { PlanSession } from "../../lib/index.ts";

describe("Intervals.icu mapping", () => {
  it("maps activity types", () => {
    expect(["Ride", "VirtualRide", "GravelRide", "Run", "TrailRun", "VirtualRun", "Swim", "OpenWaterSwim", "Walk", "WeightTraining", "Yoga"].map(mapIntervalsType))
      .toEqual(["cycling", "cycling", "cycling", "running", "trail_running", "running", "swimming", "swimming", "walking", "strength", "other"]);
  });

  it("maps a workout, and skips Strava stubs Intervals can't share", () => {
    const a = mapIntervalsActivity({
      id: "i987", name: "Morning ride", type: "VirtualRide", start_date: "2026-12-19T22:30:00Z", distance: 40210, moving_time: 4800, elapsed_time: 5000,
      total_elevation_gain: 120.4, average_heartrate: 141.6, max_heartrate: 171, icu_average_watts: 205.3, icu_training_load: 88, trainer: true,
    });
    expect(a).toMatchObject({ id: "icu:i987", type: "cycling", source: "intervals", startTime: Date.parse("2026-12-19T22:30:00Z"), distance: 40.21, duration: 5000, movingTime: 4800,
      avgHeartRate: 142, avgPower: 205, trainingLoad: 88, elevationGain: 120, isIndoor: true, avgSpeed: 30.2 });
    expect(mapIntervalsActivity({ id: "s1", type: "Run", start_date: "2026-12-19T22:30:00Z", name: "Strava run" })).toBeNull();
    expect(mapIntervalsActivity({ type: "Run" })).toBeNull();
  });

  it("maps wellness days from WHOOP, Oura and others, ignoring empty ones", () => {
    expect(mapIntervalsWellness({ id: "2026-12-19", restingHR: 48, hrv: 71.4, sleepSecs: 27000, sleepScore: 84, vo2max: 55.2, readiness: 70 }))
      .toEqual({ date: "2026-12-19", restingHeartRate: 48, hrv: 71, sleepSeconds: 27000, sleepScore: 84, vo2Max: 55.2 });
    expect(mapIntervalsWellness({ id: "2026-12-18" })).toBeNull();
    expect(mapIntervalsWellness({ id: "bad" })).toBeNull();
  });

  it("writes planned rides and runs as Intervals.icu workouts, with repeats", () => {
    const ride: PlanSession = { date: "2026-12-21", sport: "ride", title: "Sweet spot", indoor_ride: true, duration_min: 60, details: "Stay seated.", steps: [
      { minutes: 10, power: 45, power_to: 65 }, { minutes: 12, power: 90, repeat: 3, rest_minutes: 4, rest_power: 55 }, { minutes: 5, power: 60, power_to: 40 },
    ] };
    const text = intervalsWorkoutText(ride) as string;
    expect(text).toBe("Stay seated.\n\n- Warm up 10m 45-65%\n\n3x\n- Work 12m 87-93%\n- Easy 4m 52-58%\n\n- Cool down 5m 40-60%");
    const run: PlanSession = { date: "2026-12-22", sport: "run", title: "Long run", distance_km: 16, intensity: "easy" };
    expect(intervalsWorkoutText(run)).toBe("- Easy, zone 2 16km Z2 HR");
    const ev = intervalsEvents([ride, run, { date: "2026-12-20", sport: "run", title: "Past", duration_min: 30 }, { date: "2026-12-23", sport: "swim", title: "Swim", swim_m: 2000 }], "2026-12-21");
    expect(ev.map((e) => [e.type, e.start_date_local, e.external_id])).toEqual([["VirtualRide", "2026-12-21T00:00:00", "cyclical-2026-12-21-0"], ["Run", "2026-12-22T00:00:00", "cyclical-2026-12-22-0"]]);
    expect(ev[0]).toMatchObject({ category: "WORKOUT", moving_time: 3600, indoor: true, name: "Sweet spot" });
  });
});
