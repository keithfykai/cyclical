import { afterEach, describe, expect, it } from "vitest";
import * as L from "../../lib/index.ts";
import {
  CONTEXT_BUDGET, WORKER_CONTEXT_LIMIT, appendExtraContext, buildCoachContext, clearCoachContextProviders,
  collectExtraContext, registerCoachContextProvider,
} from "./coachContext.ts";

const base = L.coachContext({ name: "Ann", race_type: "olympic" }, null, "2026-12-07");

afterEach(() => clearCoachContextProviders());

describe("coach context providers", () => {
  it("leaves the context unchanged with no providers", async () => {
    expect(await buildCoachContext(base)).toEqual(base);
  });

  it("appends provider text as `training`, in registration order", async () => {
    registerCoachContextProvider(() => "Readiness: ready (82)");
    registerCoachContextProvider(async () => "Last 7 days: 3 rides, 120 km");
    const ctx = await buildCoachContext(base);
    expect(ctx).toEqual({ ...base, training: "Readiness: ready (82)\n\nLast 7 days: 3 rides, 120 km" });
  });

  it("skips providers that throw, reject, time out or return blanks", async () => {
    registerCoachContextProvider(() => { throw new Error("boom"); });
    registerCoachContextProvider(() => Promise.reject(new Error("nope")));
    registerCoachContextProvider(() => new Promise<string>(() => {}));
    registerCoachContextProvider(() => "   ");
    registerCoachContextProvider(() => "ok");
    expect(await collectExtraContext(30)).toEqual(["ok"]);
  });

  it("unregisters", async () => {
    const off = registerCoachContextProvider(() => "x");
    off();
    expect(await collectExtraContext()).toEqual([]);
  });

  it("keeps the whole context under the Worker's 16,000 character limit", () => {
    const huge = "line with \"quotes\"\n".repeat(5000);
    const ctx = appendExtraContext(base, [huge]);
    const n = JSON.stringify(ctx).length;
    expect(n).toBeLessThanOrEqual(CONTEXT_BUDGET);
    expect(n).toBeLessThan(WORKER_CONTEXT_LIMIT);
    expect(ctx.training?.endsWith("…")).toBe(true);
  });

  it("drops the extra text when the base context leaves no room", () => {
    const big = { ...base, profile: { notes: "x".repeat(CONTEXT_BUDGET) } } as typeof base;
    expect(appendExtraContext(big, ["more"])).toBe(big);
  });
});
