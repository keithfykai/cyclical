import { expect, it } from "vitest";
import { countdown } from "./Dashboard.tsx";

it("counts weeks, days, hours and minutes to midnight on race day, Singapore time", () => {
  const now = Date.parse("2026-12-18T14:25:30+08:00");
  expect(countdown("2027-03-21", now)).toEqual({ w: 13, d: 1, h: 9, m: 34 });
  expect(countdown("2026-12-19", now)).toEqual({ w: 0, d: 0, h: 9, m: 34 });
  expect(countdown("2026-12-18", now)).toBeNull(); // race day has started
  expect(countdown("2026-12-01", now)).toBeNull();
});
