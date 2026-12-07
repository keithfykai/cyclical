import { afterEach, describe, expect, it, vi } from "vitest";
import { CoachEngine } from "./coachEngine.ts";
import { clearCoachContextProviders, registerCoachContextProvider } from "./coachContext.ts";
import { registerService, resetAppStore } from "../../app/store.ts";
import type { AccountService } from "../../app/types.ts";

const URL = "https://coach.example/chat";

function reply(message: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => (message === undefined ? { error: "bad" } : { message }) } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearCoachContextProviders();
  resetAppStore();
});

describe("coach agent loop", () => {
  it("sends {messages, session, context}, runs tools and shows the reply", async () => {
    registerCoachContextProvider(() => "Garmin: ready");
    const bodies: Record<string, unknown>[] = [];
    const answers = [
      reply({ role: "assistant", content: "", tool_calls: [{ id: "t1", function: { name: "get_athlete_profile", arguments: "{}" } }] }),
      reply({ role: "assistant", content: "Here is your **week**." }),
    ];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return answers.shift() as Response;
    }));
    const changed = vi.fn();
    registerService("account", { changed, open() {} } as AccountService);

    const e = new CoachEngine(URL);
    await e.send("Plan my training week");

    expect(bodies).toHaveLength(2);
    expect(Object.keys(bodies[0]).sort()).toEqual(["context", "messages", "session"]);
    expect((bodies[0].context as { training?: string }).training).toBe("Garmin: ready");
    expect((bodies[0].context as { today?: string }).today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const msgs = bodies[1].messages as { role: string; content: string }[];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    expect(JSON.parse(msgs[2].content)).toEqual({ saved: false });
    expect(e.s.view.map((v) => v.type)).toEqual(["user", "coach"]);
    expect(e.busy).toBe(false);
    expect(changed).toHaveBeenCalledWith("coach");
  });

  it("drops the half-finished turn and gives the text back on errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(undefined, false, 502)));
    const e = new CoachEngine(URL);
    await e.send("hello");
    expect(e.s.messages).toEqual([]);
    expect(e.draft).toBe("hello");
    expect(e.s.view.at(-1)).toEqual({ type: "error", text: "bad Your message wasn't answered; try again." });
  });

  it("explains when no coach URL is configured", async () => {
    const e = new CoachEngine("");
    await e.send("hi");
    expect(e.s.view.at(-1)).toEqual({ type: "error", text: "The AI Coach isn't connected on this site yet: config.js has no COACH_URL." });
  });

  it("setState applies remote data without reporting it back; reset forgets", () => {
    const changed = vi.fn();
    registerService("account", { changed, open() {} } as AccountService);
    const e = new CoachEngine(URL);
    expect(e.setState({ profile: { name: "Ann" }, plan: null, messages: [], view: [], session: "abc" })).toBe(true);
    expect(e.getState()).toMatchObject({ profile: { name: "Ann" }, session: "abc" });
    expect(changed).not.toHaveBeenCalled();
    e.reset();
    expect(e.getState().profile).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });

  it("save_week_plan tool stores the plan and shows it", async () => {
    const e = new CoachEngine(URL);
    const r = await e.runTool("save_week_plan", { title: "Week 1", sessions: [{ date: "2026-12-08", sport: "run", title: "Easy run", distance_km: 8 }] });
    expect(r).toMatchObject({ ok: true, sessions: 1 });
    expect(e.s.plan?.title).toBe("Week 1");
    expect(e.s.view.at(-1)?.type).toBe("plan");
    expect(await e.runTool("get_live_route_status", {})).toEqual({ active: false, note: "Live sessions aren't available here." });
  });
});

describe("clearPlan", () => {
  it("removes the saved plan, saves it to the account and notifies subscribers", () => {
    const changed = vi.fn();
    registerService("account", { changed, open() {} } as AccountService);
    const e = new CoachEngine(URL);
    e.s.plan = { title: "Base week", sessions: [{ date: "2026-12-07", sport: "run", title: "Easy run" }] };
    const seen = vi.fn();
    e.subscribe(seen);
    e.clearPlan();
    expect(e.s.plan).toBeNull();
    expect(changed).toHaveBeenCalledWith("coach");
    expect(seen).toHaveBeenCalled();
    // Nothing to clear: no save, no notification.
    changed.mockClear();
    e.clearPlan();
    expect(changed).not.toHaveBeenCalled();
  });
});
