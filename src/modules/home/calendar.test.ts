import { describe, expect, it } from "vitest";
import type { PlanSession } from "../../lib/coach.ts";
import type { ActivityType, TrainingActivity } from "../../services/garmin/types.ts";
import {
  activeStreak, activitiesByDate, addDays, isSessionDone, mondayOf, monthGrid, monthLabel, monthTotals,
  rateText, sessionStatus, sessionsByDate, sgDate, shiftMonth, weekDays, weekLabel, weekdayMon0, words,
} from "./calendar.ts";

let seq = 0;
function act(type: ActivityType, iso: string, extra: Partial<TrainingActivity> = {}): TrainingActivity {
  return {
    id: `a${++seq}`, name: type, type, startTime: Date.parse(iso), endTime: Date.parse(iso) + 3600_000,
    distance: 10, duration: 3600, avgPace: 360, source: "garmin", ...extra,
  };
}
const sess = (date: string, sport: PlanSession["sport"], extra: Partial<PlanSession> = {}): PlanSession => ({ date, sport, title: sport, ...extra });

describe("Singapore dates", () => {
  it("an activity at 23:30 UTC lands on the next SG day", () => {
    expect(sgDate(Date.parse("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
    expect(sgDate(Date.parse("2026-12-06T15:59:59Z"))).toBe("2026-12-06");
    expect(sgDate(Date.parse("2026-12-06T16:00:00Z"))).toBe("2026-12-07");
  });
  it("groups activities by SG date, sorted by start", () => {
    const late = act("running", "2026-12-06T23:30:00Z");
    const early = act("cycling", "2026-12-06T22:00:00Z");
    const m = activitiesByDate([late, early]);
    expect([...m.keys()]).toEqual(["2026-12-07"]);
    expect(m.get("2026-12-07")!.map((a) => a.id)).toEqual([early.id, late.id]);
  });
  it("date arithmetic crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-01");
    expect(shiftMonth("2026-01-31", -1)).toBe("2025-12-01");
  });
  it("weeks start on Monday", () => {
    expect(weekdayMon0("2026-12-07")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-06")).toBe(6); // Sunday
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(weekDays("2026-12-09")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
  it("labels", () => {
    expect(monthLabel("2026-12-07")).toBe("December 2026");
    expect(weekLabel("2026-12-09")).toBe("7–13 Dec 2026");
    expect(weekLabel("2026-12-30")).toBe("28 Dec–3 Jan 2027");
  });
});

describe("monthGrid", () => {
  it("a month starting on Sunday has 6 leading days", () => {
    const g = monthGrid("2026-11-20"); // 1 Nov 2026 is a Sunday
    expect(g[0][0]).toEqual({ date: "2026-10-26", inMonth: false });
    expect(g[0].filter((d) => !d.inMonth)).toHaveLength(6);
    expect(g[0][6]).toEqual({ date: "2026-11-01", inMonth: true });
    expect(g).toHaveLength(6);
    expect(g[5][6]).toEqual({ date: "2026-12-06", inMonth: false });
  });
  it("a month starting on Monday has no leading days", () => {
    const g = monthGrid("2027-02-10"); // 1 Feb 2027 is a Monday, 28 days
    expect(g[0][0]).toEqual({ date: "2027-02-01", inMonth: true });
    expect(g).toHaveLength(4);
    expect(g.flat().every((d) => d.inMonth)).toBe(true);
  });
  it("fills the last week with the next month's days", () => {
    const g = monthGrid("2026-12-01");
    const last = g[g.length - 1];
    expect(last[0].date).toBe("2026-12-28");
    expect(last[6]).toEqual({ date: "2027-01-03", inMonth: false });
    expect(g.every((w) => w.length === 7)).toBe(true);
  });
});

describe("planned vs done", () => {
  const day = "2026-12-05";
  const ride = act("cycling", "2026-12-05T00:00:00Z");
  const run = act("running", "2026-12-05T02:00:00Z");
  it("matches by sport", () => {
    expect(isSessionDone(sess(day, "ride"), [ride])).toBe(true);
    expect(isSessionDone(sess(day, "run"), [ride])).toBe(false);
    expect(isSessionDone(sess(day, "run"), [act("trail_running", "2026-12-05T00:00:00Z")])).toBe(true);
    expect(isSessionDone(sess(day, "strength"), [act("strength", "2026-12-05T00:00:00Z")])).toBe(true);
    expect(isSessionDone(sess(day, "swim"), [])).toBe(false);
  });
  it("the plan's own done flag counts", () => {
    expect(isSessionDone(sess(day, "swim", { done: true }), [])).toBe(true);
  });
  it("a brick needs both a ride and a run that day", () => {
    expect(isSessionDone(sess(day, "brick"), [ride])).toBe(false);
    expect(isSessionDone(sess(day, "brick"), [run])).toBe(false);
    expect(isSessionDone(sess(day, "brick"), [ride, run])).toBe(true);
  });
  it("statuses: rest is never missed, today's undone session isn't missed", () => {
    const today = "2026-12-07";
    expect(sessionStatus(sess("2026-12-01", "rest"), [], today)).toBe("rest");
    expect(sessionStatus(sess("2026-12-01", "run"), [], today)).toBe("missed");
    expect(sessionStatus(sess(today, "run"), [], today)).toBe("today");
    expect(sessionStatus(sess("2026-12-09", "run"), [], today)).toBe("upcoming");
    expect(sessionStatus(sess(day, "ride"), [ride], today)).toBe("done");
  });
  it("sessionsByDate skips invalid dates and survives a missing plan", () => {
    const m = sessionsByDate([sess("2026-12-07", "run"), sess("bad", "ride"), sess("2026-12-07", "swim")]);
    expect(m.get("2026-12-07")).toHaveLength(2);
    expect(m.size).toBe(1);
    expect(sessionsByDate(null).size).toBe(0);
  });
});

describe("totals and streak", () => {
  it("monthTotals counts only that month's SG days, per sport", () => {
    const acts = [
      act("cycling", "2026-11-30T16:30:00Z", { distance: 40, duration: 4000 }), // 1 Dec SG
      act("cycling", "2026-11-30T15:00:00Z", { distance: 99 }), // 30 Nov SG
      act("running", "2026-12-31T10:00:00Z", { distance: 8, duration: 2400, movingTime: 2300 }),
      act("running", "2026-12-31T17:00:00Z", { distance: 5 }), // 1 Jan SG
      act("walking", "2026-12-10T01:00:00Z", { distance: 3 }),
    ];
    const t = monthTotals(acts, "2026-12-15");
    expect(t.ride).toEqual({ n: 1, km: 40, s: 4000 });
    expect(t.run).toEqual({ n: 1, km: 8, s: 2300 });
    expect(t.other.n).toBe(1);
    expect(t.swim.n).toBe(0);
  });
  it("counts consecutive active days up to today", () => {
    const set = new Set(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-03"]);
    expect(activeStreak(set, "2026-12-07")).toBe(3);
  });
  it("a today without an activity yet doesn't break the streak", () => {
    expect(activeStreak(new Set(["2026-12-05", "2026-12-06"]), "2026-12-07")).toBe(2);
    expect(activeStreak(new Set(["2026-12-05"]), "2026-12-07")).toBe(0);
    expect(activeStreak(new Set<string>(), "2026-12-07")).toBe(0);
  });
});

describe("activity text", () => {
  it("gives speed for rides, pace for runs and swims, nothing when unknown", () => {
    expect(rateText(act("cycling", "2026-12-07T07:00:00+08:00", { distance: 30, duration: 3600 }))).toBe("30.0 km/h");
    expect(rateText(act("cycling", "2026-12-07T07:00:00+08:00", { avgSpeed: 27.25 }))).toBe("27.3 km/h");
    expect(rateText(act("cycling", "2026-12-07T07:00:00+08:00", { distance: 0, duration: 0 }))).toBe("");
    expect(rateText(act("running", "2026-12-07T07:00:00+08:00", { avgPace: 330 }))).toBe("5:30/km");
    expect(rateText(act("swimming", "2026-12-07T07:00:00+08:00", { distance: 1.5, avgPace: 1200 }))).toBe("2:00/100m");
    expect(rateText(act("running", "2026-12-07T07:00:00+08:00", { avgPace: 0 }))).toBe("");
    expect(rateText(act("running", "2026-12-07T07:00:00+08:00", { avgPace: undefined as unknown as number }))).toBe("");
  });
  it("turns plan codes into words", () => {
    expect(words("early_morning")).toBe("early morning");
    expect(words(undefined)).toBe("");
  });
});
