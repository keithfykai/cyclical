import { describe, expect, it } from "vitest";
import * as L from "./index.ts";
import type { PlanSession } from "./index.ts";

const ride = (x: Partial<PlanSession> = {}): PlanSession => ({ date: "2026-12-18", sport: "ride", title: "Sweet-spot intervals", duration_min: 60, intensity: "tempo", indoor_ride: true, ...x });
const STEPS = [{ minutes: 10, power: 50, power_to: 75 }, { minutes: 8, power: 92, repeat: 3, rest_minutes: 4, rest_power: 55, cadence: 90 }, { minutes: 4, power: 60 }, { minutes: 10, power: 65, power_to: 40 }];
const name = (s: PlanSession) => { const m = L.matchZwift(s); return m && [m.workout.name, m.extra]; };

describe("steps", () => {
  it("are checked, and decide the ride's length", () => {
    const { plan, warnings } = L.normalizePlan({ sessions: [ride({ steps: STEPS, duration_min: 90 })] });
    expect(plan.sessions[0].steps).toEqual(STEPS);
    expect(plan.sessions[0].duration_min).toBe(60);
    expect(warnings[0]).toContain("add up to 60 min, not 90");
    expect(L.normalizePlan({ sessions: [ride({ steps: STEPS, indoor_ride: false })] }).plan.sessions[0]).not.toHaveProperty("steps");
    const bad = L.normalizePlan({ sessions: [ride({ steps: [{ minutes: "ten", power: 50 }] as never })] });
    expect(bad.plan.sessions[0]).not.toHaveProperty("steps");
    expect(bad.warnings[0]).toContain("weren't valid");
    expect(L.normalizeSteps([{ minutes: 20, power: 900, power_to: 900 }])).toEqual([{ minutes: 20, power: 200 }]);
    expect(L.normalizeSteps([])).toBeUndefined();
    // A cool-down written upwards (and a warm-up downwards) is turned round; ramps in between are kept.
    const ramp = (power: number, power_to: number) => ({ minutes: 10, power, power_to });
    expect(L.normalizeSteps([ramp(70, 50), ramp(60, 90), ramp(90, 60), ramp(50, 65)])).toEqual([ramp(50, 70), ramp(60, 90), ramp(90, 60), ramp(65, 50)]);
  });

  it("are made from effort and length for plans without them", () => {
    for (const intensity of ["recovery", "easy", "steady", "tempo", "intervals", "long", "race_pace", undefined]) {
      for (const duration_min of [20, 30, 45, 60, 95, 180]) {
        const r = L.rideSteps(ride({ intensity, duration_min }));
        expect(r?.exact).toBe(false);
        expect(L.stepsMinutes(r!.steps)).toBe(duration_min);
      }
    }
    expect(L.rideSteps(ride({ indoor_ride: undefined }))).toBeNull();
    expect(L.rideSteps(ride({ sport: "run" }))).toBeNull();
  });

  it("read well, with watts when FTP is known", () => {
    expect(STEPS.map((s) => L.stepText(s))).toEqual(["10 min from 50% to 75%", "3 × 8 min at 92%, 4 min easy at 55% · 90 rpm", "4 min at 60%", "10 min from 65% to 40%"]);
    expect(L.stepText({ minutes: 0.5, power: 120 }, 250)).toBe("30 sec at 120% (300 W)");
  });
});

describe("the Zwift suggestion", () => {
  it("matches effort and length, topping up with easy riding", () => {
    expect(name(ride({ intensity: "easy", duration_min: 45 }))).toEqual(["Foundation", 0]);
    expect(name(ride({ intensity: "easy", duration_min: 75 }))).toEqual(["Foundation", 25]);
    expect(name(ride({ steps: STEPS }))).toEqual(["SST (Short)", 10]);
    expect(name(ride({ intensity: "intervals", duration_min: 80 }))).toEqual(["2x20min FTP Intervals", 0]);
    expect(name(ride({ intensity: "intervals", title: "VO2max intervals", duration_min: 45 }))).toEqual(["Step By Step", 0]);
  });
  it("stays quiet when nothing is close", () => {
    expect(name(ride({ intensity: "long", duration_min: 180 }))).toBeNull();
    expect(name(ride({ intensity: "recovery", duration_min: 30 }))).toBeNull();
    expect(name(ride({ intensity: "easy", duration_min: 25 }))).toBeNull();
    expect(name(ride({ indoor_ride: undefined }))).toBeNull();
  });
});

describe("the .zwo file", () => {
  it("has every step, as fractions of FTP and seconds", () => {
    const f = L.zwoFile(ride({ steps: STEPS, details: "Keep it smooth & <steady>" }))!;
    expect(f.filename).toBe("sweet-spot-intervals-18-dec.zwo");
    expect(f.xml).toContain("<name>Sweet spot intervals 18 Dec</name>");
    expect(f.xml).toContain("smooth &amp; &lt;steady&gt;");
    expect(f.xml.match(/<(Warmup|IntervalsT|SteadyState|Cooldown) .*/g)).toEqual([
      '<Warmup Duration="600" PowerLow="0.50" PowerHigh="0.75"/>',
      '<IntervalsT Repeat="3" OnDuration="480" OffDuration="240" OnPower="0.92" OffPower="0.55" Cadence="90"/>',
      '<SteadyState Duration="240" Power="0.60"/>',
      '<Cooldown Duration="600" PowerLow="0.65" PowerHigh="0.40"/>',
    ]);
  });
  it("repeats without rests as separate blocks, and is only for indoor rides", () => {
    expect(L.zwoFile(ride({ steps: [{ minutes: 5, power: 70, repeat: 3 }] }))!.xml.match(/<SteadyState/g)).toHaveLength(3);
    expect(L.zwoFile(ride({ indoor_ride: undefined }))).toBeNull();
    expect(L.zwoName(ride({ title: "🚴 ///" }))).toBe("Indoor ride 18 Dec");
  });
});
