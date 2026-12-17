import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addDaysIso } from "../../lib/index.ts";
import { resetAppStore } from "../../app/store.ts";
import { todaySG } from "./appContext.ts";
import { CoachEngine } from "./coachEngine.ts";

beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} }));
afterEach(() => { vi.unstubAllGlobals(); resetAppStore(); });

it("the one plan button asks for a season only when there's a race to build to and none is saved", () => {
  const day = (n: number) => addDaysIso(todaySG(), n);
  const week = (n: number) => ({ title: "W", sessions: [{ date: day(n), sport: "run" as const, title: "Run" }] });
  const asks = (profile: object | null, plan: object | null) => {
    const e = new CoachEngine("https://coach.test/chat");
    e.setState({ profile: profile as never, plan: plan as never });
    const ask = vi.spyOn(e, "ask").mockImplementation(() => {});
    e.planTraining();
    return ask.mock.calls[0][0];
  };
  const both = "Plan my training: map out my season to race day, then plan my training week";
  expect(asks({ race_date: day(90) }, null)).toBe(both);
  expect(asks({ race_date: day(90) }, week(-3))).toBe(both); // last plan has ended
  expect(asks({ race_date: day(90) }, week(2))).toContain("then plan my next training week");
  expect(asks({ race_date: day(90) }, { ...week(-3), season: { title: "S", phases: [], weeks: [], milestones: [] } })).toBe("Plan my training week");
  expect(asks({ race_date: day(10) }, null)).toBe("Plan my training week");
  expect(asks(null, null)).toBe("Plan my training week");
  expect(asks(null, week(2))).toBe("Plan my next training week, after the one I have");
});
