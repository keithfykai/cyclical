import { describe, expect, it } from "vitest";
import { findRestingHr, mapDailyHeartRate, mapDailySummaries, mapSleep } from "./garminMapper.ts";

describe("resting heart rate, however Garmin names it", () => {
  it("finds it at the top level or nested, under any of Garmin's names", () => {
    expect(findRestingHr({ restingHeartRate: 49 })).toBe(49);
    expect(findRestingHr({ restingHeartRateInBeatsPerMinute: 51 })).toBe(51);
    expect(findRestingHr({ heartRate: { restingHeartRateValue: 47.6 } })).toBe(48);
    expect(findRestingHr({ summary: { rhr: { value: 52 } } })).toBe(52);
    expect(findRestingHr({ restingHeartRate: 0, maxHeartRate: 180 })).toBeUndefined(); // 0 means no reading
    expect(findRestingHr(null)).toBeUndefined();
  });

  it("reads it from daily summaries, sleep summaries and the daily heart rate", () => {
    expect(mapDailySummaries({ data: [{ calendarDate: "2026-12-19", restingHeartRateInBeatsPerMinute: 50, totalSteps: 9000 }] })[0]).toMatchObject({ date: "2026-12-19", restingHeartRate: 50, steps: 9000 });
    expect(mapSleep({ data: [{ calendarDate: "2026-12-19", dailySleepDTO: { calendarDate: "2026-12-19", sleepTimeSeconds: 27000 }, restingHeartRate: 46 }] })[0]).toMatchObject({ restingHeartRate: 46, sleepSeconds: 27000 });
    expect(mapDailyHeartRate({ restingHeartRate: 48, minHeartRate: 44, maxHeartRate: 160 }, "2026-12-20")).toEqual([{ date: "2026-12-20", restingHeartRate: 48 }]);
    expect(mapDailyHeartRate({ maxHeartRate: 160 }, "2026-12-20")).toEqual([]);
  });
});
