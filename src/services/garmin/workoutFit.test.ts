import { Decoder, Stream } from "@garmin/fitsdk";
import { describe, expect, it } from "vitest";
import { garminFilename, garminStepText, garminWorkout } from "../../lib/garminWorkout.ts";
import type { PlanSession } from "../../lib/index.ts";
import { workoutFit } from "./workoutFit.ts";

const read = (bytes: Uint8Array) => {
  const d = new Decoder(Stream.fromByteArray(bytes));
  expect(d.isFIT()).toBe(true);
  expect(d.checkIntegrity()).toBe(true);
  const { messages, errors } = d.read();
  expect(errors).toEqual([]);
  return messages as unknown as Record<string, Record<string, unknown>[]>;
};

const base: PlanSession = { date: "2026-12-21", sport: "ride", title: "Sweet spot intervals", intensity: "intervals", duration_min: 60 };

describe("Garmin workout files", () => {
  it("writes the coach's ride steps as % of FTP, with repeats", () => {
    const s: PlanSession = { ...base, indoor_ride: true, steps: [
      { minutes: 10, power: 45, power_to: 65 },
      { minutes: 8, power: 92, repeat: 3, rest_minutes: 4, rest_power: 55, cadence: 90 },
      { minutes: 5, power: 60, power_to: 40 },
    ] };
    const w = garminWorkout(s)!;
    expect(w.exact).toBe(true);
    const m = read(workoutFit(w));
    expect(m.fileIdMesgs[0].type).toBe("workout");
    expect(m.workoutMesgs[0]).toMatchObject({ wktName: "Sweet spot intervals 21 Dec", sport: "cycling", subSport: "indoorCycling", numValidSteps: 5 });
    const st = m.workoutStepMesgs;
    expect(st[0]).toMatchObject({ durationTime: 600, targetType: "power", customTargetPowerLow: 45, customTargetPowerHigh: 65, intensity: "warmup" });
    expect(st[1]).toMatchObject({ wktStepName: "Work · 90 rpm", durationTime: 480, customTargetPowerLow: 89, customTargetPowerHigh: 95, intensity: "active" });
    expect(st[2]).toMatchObject({ durationTime: 240, customTargetPowerLow: 52, customTargetPowerHigh: 58, intensity: "recovery" });
    expect(st[3]).toMatchObject({ durationType: "repeatUntilStepsCmplt", durationStep: 1, repeatSteps: 3 });
    expect(st[4]).toMatchObject({ durationTime: 300, customTargetPowerLow: 40, customTargetPowerHigh: 60, intensity: "cooldown" });
    expect(garminFilename(w)).toBe("sweet-spot-intervals-21-dec.fit");
  });

  it("builds a run from its effort, in heart-rate zones, warm-up and cool-down included", () => {
    const w = garminWorkout({ date: "2026-12-22", sport: "run", title: "Track intervals", intensity: "intervals", duration_min: 50, indoor_run: true })!;
    const m = read(workoutFit(w));
    expect(m.workoutMesgs[0]).toMatchObject({ sport: "running", subSport: "treadmill" });
    const st = m.workoutStepMesgs;
    expect(st[0]).toMatchObject({ durationTime: 600, targetType: "heartRate", targetHrZone: 1, intensity: "warmup" });
    expect(st[1]).toMatchObject({ durationTime: 180, targetHrZone: 5 });
    expect(st[2]).toMatchObject({ durationTime: 120, targetHrZone: 1, intensity: "recovery" });
    expect(st[3]).toMatchObject({ durationStep: 1, repeatSteps: 7 }); // 35 min of 3 + 2
    expect(st.at(-1)).toMatchObject({ durationTime: 300, intensity: "cooldown" });
    // 10 warm + 7 × 5 + 5 cool = 50 minutes
    const secs = 600 + 7 * 300 + 300;
    expect(secs).toBe(50 * 60);
  });

  it("uses distance for an easy run planned by distance", () => {
    const w = garminWorkout({ date: "2026-12-26", sport: "run", title: "Long run", intensity: "easy", distance_km: 16 })!;
    const st = read(workoutFit(w)).workoutStepMesgs;
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ durationType: "distance", durationDistance: 16000, targetHrZone: 2 });
  });

  it("keeps an outdoor ride without steps on heart rate, and a brick to its ride leg", () => {
    const ride = garminWorkout({ ...base, intensity: "steady", duration_min: 120 })!;
    expect(ride).toMatchObject({ sport: "cycling", subSport: "generic", steps: [{ kind: "step", target: { type: "hr", zone: 3 } }] });
    const brick = garminWorkout({ ...base, sport: "brick", intensity: "race_pace", ride_km: 40, run_km: 8, duration_min: undefined })!;
    expect(brick.leg).toBe("ride");
    expect(read(workoutFit(brick)).workoutMesgs[0].sport).toBe("cycling");
  });

  it("leaves out swims, strength, rest and sessions too short to know", () => {
    for (const sport of ["swim", "strength", "rest"] as const) expect(garminWorkout({ ...base, sport })).toBeNull();
    expect(garminWorkout({ date: "2026-12-21", sport: "run", title: "Jog" })).toBeNull();
  });

  it("describes the steps in words", () => {
    const w = garminWorkout({ date: "2026-12-22", sport: "run", title: "Tempo", intensity: "tempo", duration_min: 45 })!;
    expect(garminStepText(w.steps)).toEqual([
      "Warm up: 10 min, heart rate zone 1",
      "Tempo, zone 3: 10 min, heart rate zone 3",
      "Easy: 3 min, heart rate zone 1",
      "Repeat the last 2 steps 2 times in all",
      "Easy: 4 min, heart rate zone 2",
      "Cool down: 5 min, heart rate zone 1",
    ]);
  });
});
