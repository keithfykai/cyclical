import { describe, expect, it } from "vitest";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { rateText, thumbPath } from "./ActivitiesFeed.tsx";

const base: TrainingActivity = {
  id: "garmin_1", name: "x", type: "running", startTime: 0, endTime: 0, distance: 10, duration: 3000, avgPace: 300, source: "garmin",
};

describe("rateText (pace, speed or swim pace by sport)", () => {
  it("runs show pace per km", () => expect(rateText(base)).toBe("5:00/km"));
  it("rides show speed, from avgSpeed or distance over time", () => {
    expect(rateText({ ...base, type: "cycling", avgSpeed: 28.84 })).toBe("28.8 km/h");
    expect(rateText({ ...base, type: "cycling", distance: 30, duration: 3600 })).toBe("30.0 km/h");
  });
  it("swims show pace per 100 m", () => {
    expect(rateText({ ...base, type: "swimming", distance: 2, duration: 2400, avgPace: 1200 })).toBe("2:00/100m");
  });
});

describe("thumbPath", () => {
  it("fits a track inside the box", () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ latitude: 1.3 + i * 0.001, longitude: 103.9 + i * 0.002, timestamp: i }));
    const d = thumbPath(pts, 56, 40);
    expect(d.startsWith("M")).toBe(true);
    const nums = d.replace(/[ML]/g, " ").trim().split(/\s+/).map(Number);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(0); expect(nums[i]).toBeLessThanOrEqual(56);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(0); expect(nums[i + 1]).toBeLessThanOrEqual(40);
    }
  });
});
