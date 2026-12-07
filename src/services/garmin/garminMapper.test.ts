import { describe, expect, it } from "vitest";
import {
  mapBodyBattery, mapDailySummaries, mapDisplayName, mapGarminActivity, mapHrv, mapHrZones, mapProfileAge, mapSleep,
  mapType, mapVo2, mergeWellness, num, parseGarminLocal,
} from "./garminMapper.ts";
import { garminKeyUrl, garminProxyBase } from "./config.ts";
import { buildQuery } from "./garminApi.ts";
import { maskApiKey } from "./garminAuth.ts";

describe("mapType", () => {
  it("maps Garmin type keys to activity types", () => {
    expect(mapType("trail_running")).toBe("trail_running");
    expect(mapType("running")).toBe("running");
    expect(mapType("treadmill_running")).toBe("running");
    expect(mapType("road_biking")).toBe("cycling");
    expect(mapType("virtual_ride")).toBe("cycling");
    expect(mapType("gravel_cycling")).toBe("cycling");
    expect(mapType("lap_swimming")).toBe("swimming");
    expect(mapType("open_water_swimming")).toBe("swimming");
    expect(mapType("hiking")).toBe("walking");
    expect(mapType("strength_training")).toBe("strength");
    expect(mapType("yoga")).toBe("other");
    expect(mapType(undefined, "Morning Run")).toBe("running");
  });
});

describe("mapGarminActivity", () => {
  it("maps a ride summary", () => {
    const a = mapGarminActivity({
      activityId: 123,
      activityName: "Evening Ride",
      activityType: { typeKey: "road_biking" },
      startTimeLocal: "2026-12-06 07:01:23",
      distance: 40_000,
      duration: 4000,
      movingDuration: 3600,
      averageSpeed: 11.11,
      averageHR: 141.4,
      maxHR: 170,
      elevationGain: 210.6,
      averageBikingCadenceInRevPerMinute: 88.6,
      averageRunningCadenceInStepsPerMinute: 999,
      activityTrainingLoad: 120.4,
      vO2MaxValue: 52,
      hrTimeInZone_1: 60.4, hrTimeInZone_2: 1800, hrTimeInZone_3: 900,
    });
    expect(a.id).toBe("garmin_123");
    expect(a.type).toBe("cycling");
    expect(a.startTime).toBe(new Date("2026-12-06T07:01:23").getTime());
    expect(a.endTime).toBe(a.startTime + 4000 * 1000);
    expect(a.distance).toBe(40);
    expect(a.duration).toBe(4000);
    expect(a.movingTime).toBe(3600);
    expect(a.avgPace).toBe(90); // moving 3600 s / 40 km
    expect(a.avgSpeed).toBe(40); // 11.11 m/s
    expect(a.avgHeartRate).toBe(141);
    expect(a.elevationGain).toBe(211);
    expect(a.avgCadence).toBe(89); // biking cadence for rides
    expect(a.trainingLoad).toBe(120);
    expect(a.vo2Max).toBe(52);
    expect(a.hrZones).toEqual({ zone1: 60, zone2: 1800, zone3: 900, zone4: 0, zone5: 0 });
    expect(a.isIndoor).toBe(false);
    expect("avgPower" in a).toBe(false); // missing fields are absent, not undefined
  });

  it("tolerates a bare summary and flags indoor sessions", () => {
    const a = mapGarminActivity({ activityId: 9, activityType: { typeKey: "treadmill_running" }, beginTimestamp: 1_700_000_000_000 });
    expect(a.name).toBe("Activity");
    expect(a.type).toBe("running");
    expect(a.startTime).toBe(1_700_000_000_000);
    expect(a.distance).toBe(0);
    expect(a.avgPace).toBe(0);
    expect(a.isIndoor).toBe(true);
    expect(a.hrZones).toBeUndefined();
  });

  it("parses Garmin local timestamps", () => {
    expect(parseGarminLocal(undefined)).toBeNull();
    expect(parseGarminLocal("nonsense")).toBeNull();
  });
});

describe("wellness mappers", () => {
  it("maps VO2 max (run and cycling)", () => {
    expect(mapVo2([
      { generic: { calendarDate: "2026-12-01", vo2MaxPreciseValue: 51.3 }, cycling: { vo2MaxValue: 55 } },
      { generic: { calendarDate: "2026-12-02" } },
    ])).toEqual([{ date: "2026-12-01", vo2Max: 51.3, vo2MaxCycling: 55 }]);
    expect(mapVo2(null)).toEqual([]);
  });

  it("maps HRV from either shape", () => {
    expect(mapHrv({ hrvSummaries: [{ calendarDate: "2026-12-01", lastNightAvg: 48, weeklyAvg: "50", status: "BALANCED" }] }))
      .toEqual([{ date: "2026-12-01", hrv: 48, hrvWeeklyAvg: 50, hrvStatus: "BALANCED" }]);
    expect(mapHrv([{ calendarDate: "2026-12-02", hrvSummary: { lastNightAvg: 44 } }])).toEqual([{ date: "2026-12-02", hrv: 44 }]);
  });

  it("maps sleep", () => {
    expect(mapSleep([{ dailySleepDTO: { calendarDate: "2026-12-01", sleepTimeSeconds: 27000, sleepScores: { overall: { value: 81 } } } }]))
      .toEqual([{ date: "2026-12-01", sleepSeconds: 27000, sleepScore: 81 }]);
  });

  it("maps body battery from the values array", () => {
    expect(mapBodyBattery([{ date: "2026-12-01", bodyBatteryValuesArray: [[1, 30], [2, 88], [3, null], [4, 12]], charged: 60 }]))
      .toEqual([{ date: "2026-12-01", bodyBatteryHigh: 88, bodyBatteryLow: 12, bodyBatteryCharged: 60 }]);
  });

  it("maps daily summaries", () => {
    expect(mapDailySummaries({ data: [{ calendarDate: "2026-12-01", restingHeartRate: 52, averageStressLevel: 30, totalSteps: 9000 }] }))
      .toEqual([{ date: "2026-12-01", restingHeartRate: 52, avgStress: 30, steps: 9000 }]);
  });

  it("merges partial days and sorts by date", () => {
    expect(mergeWellness([{ date: "2026-12-02", hrv: 40 }, { date: "2026-12-01", hrv: 50 }], [{ date: "2026-12-02", sleepScore: 70, hrv: undefined }]))
      .toEqual([{ date: "2026-12-01", hrv: 50 }, { date: "2026-12-02", hrv: 40, sleepScore: 70 }]);
  });

  it("num reads the first finite number", () => {
    expect(num(undefined, "x", "", "42", 3)).toBe(42);
    expect(num(NaN, null)).toBeUndefined();
  });
});

describe("HR zones and profile", () => {
  it("maps Garmin zone sets and drops broken ones", () => {
    const sets = mapHrZones([
      { sport: "DEFAULT", trainingMethod: "HR_MAX_BASED", zone1Floor: 95, zone2Floor: 114, zone3Floor: 133, zone4Floor: 152, zone5Floor: 171, maxHeartRateUsed: 190, restingHeartRateUsed: 50 },
      { sport: "cycling", zone1Floor: 90, zone2Floor: 110, zone3Floor: 130, zone4Floor: 150, zone5Floor: 165, maxHeartRateUsed: 182 },
      { sport: "RUNNING", zone1Floor: 95, zone2Floor: 90, zone3Floor: 133, zone4Floor: 152, zone5Floor: 171, maxHeartRateUsed: 190 },
      { sport: "SWIMMING" },
    ]);
    expect(sets).toEqual([
      { sport: "DEFAULT", floors: [95, 114, 133, 152, 171], maxHr: 190, restingHr: 50, method: "HR_MAX_BASED" },
      { sport: "CYCLING", floors: [90, 110, 130, 150, 165], maxHr: 182 },
    ]);
    expect(mapHrZones(null)).toEqual([]);
  });

  it("reads age and display name", () => {
    const now = new Date(2026, 11, 7);
    expect(mapProfileAge({ userData: { birthDate: "1990-12-08" } }, now)).toBe(35);
    expect(mapProfileAge({ userData: { birthDate: "1990-12-07" } }, now)).toBe(36);
    expect(mapProfileAge({}, now)).toBeUndefined();
    expect(mapDisplayName({ displayName: "keith" })).toBe("keith");
    expect(mapDisplayName(null)).toBe("");
  });
});

describe("auth and api helpers", () => {
  it("masks keys", () => {
    expect(maskApiKey(null)).toBe("");
    expect(maskApiKey("3456")).toBe("••••••••3456");
    expect(maskApiKey("abcdef123456")).toBe("••••••••3456");
  });
  it("derives the /garmin-key URL next to the proxy", () => {
    expect(garminKeyUrl({ GARMIN_PROXY_URL: "", COACH_URL: "https://coach.example.workers.dev/chat" })).toBe("https://coach.example.workers.dev/garmin-key");
    expect(garminKeyUrl({ GARMIN_PROXY_URL: "https://p.example/garmin/", COACH_URL: "" })).toBe("https://p.example/garmin-key");
    expect(garminKeyUrl({ GARMIN_PROXY_URL: "https://p.example/proxy", COACH_URL: "" })).toBe("https://p.example/garmin-key");
    expect(garminKeyUrl({ GARMIN_PROXY_URL: "", COACH_URL: "" })).toBe("");
  });
  it("builds queries without empty values", () => {
    expect(buildQuery({ start: 0, limit: 100, startDate: "2026-01-01", endDate: undefined, x: "" })).toBe("start=0&limit=100&startDate=2026-01-01");
  });
  it("derives the proxy URL from the coach URL", () => {
    expect(garminProxyBase({ GARMIN_PROXY_URL: "https://p.example/garmin/", COACH_URL: "" })).toBe("https://p.example/garmin");
    expect(garminProxyBase({ GARMIN_PROXY_URL: "", COACH_URL: "https://coach.example.workers.dev/chat" })).toBe("https://coach.example.workers.dev/garmin");
    expect(garminProxyBase({ GARMIN_PROXY_URL: "", COACH_URL: "" })).toBe("");
    expect(garminProxyBase({ GARMIN_PROXY_URL: "", COACH_URL: "not a url" })).toBe("");
  });
});

describe("home-page wellness mappers", () => {
  it("reads daily stress with the time at each level", async () => {
    const { mapDailyStress } = await import("./garminMapper.ts");
    expect(mapDailyStress([{ calendarDate: "2026-12-06", values: { overallStressLevel: 31, restStressDuration: 28800, lowStressDuration: 14400, mediumStressDuration: 3600, highStressDuration: 600 } }])).toEqual([
      { date: "2026-12-06", avgStress: 31, stressRestSeconds: 28800, stressLowSeconds: 14400, stressMediumSeconds: 3600, stressHighSeconds: 600 },
    ]);
    // Garmin uses -1/-2 for "not enough data"; those days are skipped.
    expect(mapDailyStress([{ calendarDate: "2026-12-05", values: { overallStressLevel: -1 } }])).toEqual([]);
    expect(mapDailyStress(null)).toEqual([]);
  });
  it("reads daily steps and goal", async () => {
    const { mapDailySteps } = await import("./garminMapper.ts");
    expect(mapDailySteps([{ calendarDate: "2026-12-06", totalSteps: 9120, stepGoal: 8000 }])).toEqual([{ date: "2026-12-06", steps: 9120, stepGoal: 8000 }]);
    expect(mapDailySteps({ values: [{ calendarDate: "2026-12-06", values: { totalSteps: 10 } }] })).toEqual([{ date: "2026-12-06", steps: 10 }]);
  });
  it("keeps the Body Battery curve and sleep stages", async () => {
    const { mapBodyBattery, mapSleep } = await import("./garminMapper.ts");
    const t = Date.UTC(2026, 11, 6);
    const [bb] = mapBodyBattery([{ date: "2026-12-06", bodyBatteryValuesArray: [[t + 60000, 40], [t, 35], [t + 120000, null], ["x", 5]] }]);
    expect(bb.bodyBatteryCurve).toEqual([[t, 35], [t + 60000, 40]]);
    expect(bb.bodyBatteryHigh).toBe(40);
    const [sl] = mapSleep([{ dailySleepDTO: { calendarDate: "2026-12-06", sleepTimeSeconds: 27000, deepSleepSeconds: 5400, lightSleepSeconds: 14400, remSleepSeconds: 7200, awakeSleepSeconds: 600 } }]);
    expect(sl).toMatchObject({ deepSleepSeconds: 5400, remSleepSeconds: 7200, awakeSleepSeconds: 600 });
  });
  it("reads intensity minutes and step goal from daily summaries", async () => {
    const { mapDailySummaries } = await import("./garminMapper.ts");
    expect(mapDailySummaries({ data: [{ calendarDate: "2026-12-06", moderateIntensityMinutes: 30, vigorousIntensityMinutes: 12, dailyStepGoal: 7000 }] })[0])
      .toMatchObject({ moderateIntensityMinutes: 30, vigorousIntensityMinutes: 12, stepGoal: 7000 });
  });
});
