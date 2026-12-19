import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

// The coach is for signed-in accounts: every test starts signed in unless it says otherwise.
beforeEach(() => {
  registerService("account", { changed() {}, open() {}, getIdToken: async () => "id-token" } as unknown as AccountService);
});

describe("coach sign-in", () => {
  it("sends the Firebase sign-in with every request", async () => {
    const headers: Headers[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { headers.push(new Headers(init.headers)); return reply({ role: "assistant", content: "Hi" }); }));
    await new CoachEngine(URL).send("hello");
    expect(headers[0].get("authorization")).toBe("Firebase id-token");
  });

  it("signed out: no request, a sign-in prompt, and the text is kept", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const open = vi.fn();
    registerService("account", { changed() {}, open, getIdToken: async () => null } as unknown as AccountService);
    const e = new CoachEngine(URL);
    expect(await e.send("Plan my week")).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(e.s.view.map((v) => v.type)).toEqual(["user", "signin"]);
    expect(e.s.messages).toEqual([]);
    expect(e.draft).toBe("Plan my week");
    // Automatic checks don't run at all when signed out.
    expect(await e.send("Automatic check", "Synced a ride", "auto")).toBe(false);
    expect(e.s.view).toHaveLength(2);
  });

  it("a 401 is retried once with a fresh token, then asks to sign in", async () => {
    const tokens: boolean[] = [];
    registerService("account", { changed() {}, open() {}, getIdToken: async (force?: boolean) => { tokens.push(!!force); return "t"; } } as unknown as AccountService);
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "Sign in to use the AI Coach.", code: "sign_in" }), { status: 401 }));
    vi.stubGlobal("fetch", f);
    const e = new CoachEngine(URL);
    expect(await e.send("hello")).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
    expect(tokens).toContain(true);
    expect(e.s.view.at(-1)).toEqual({ type: "signin" });
    expect(e.s.messages).toEqual([]);
  });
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
    registerService("account", { changed, open() {}, getIdToken: async () => "id-token" } as AccountService);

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
    registerService("account", { changed, open() {}, getIdToken: async () => "id-token" } as AccountService);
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
    const r = await e.runTool("save_week_plan", { title: "Week 1", sessions: [
      { date: "2026-12-08", sport: "run", title: "Easy run", distance_km: 8 },
      ...[9, 10, 11, 12, 13].map((d) => ({ date: `2026-12-${String(d).padStart(2, "0")}`, sport: "run", title: "Easy run", distance_km: 6 })),
      { date: "2026-12-14", sport: "rest", title: "Rest" },
    ] });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true, saved: true, sessions: 7 });
    expect(e.s.plan?.title).toBe("Week 1");
    expect(e.s.view.at(-1)?.type).toBe("plan");
    expect(await e.runTool("get_live_route_status", {})).toEqual({ active: false, note: "Live sessions aren't available here." });
  });
});

// ---------- Season plan, plan history and plan checks ----------

const TODAY = "2026-12-16";
const day = (start: string, i: number) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10);
/** A sound IRONMAN week (11 h). `thin` drops the brick and long run, and has one swim and no rest. */
function week(start: string, title = "Week", thin = false) {
  const d = (i: number) => day(start, i);
  const sessions = thin
    ? [0, 1, 2, 3, 4, 5].map((i) => ({ date: d(i), sport: "ride", title: "Ride", duration_min: 90, intensity: "easy" })).concat([{ date: d(6), sport: "swim", title: "Swim", duration_min: 45, intensity: "easy" }])
    : [
      { date: d(0), sport: "rest", title: "Rest" },
      { date: d(1), sport: "swim", title: "Swim", duration_min: 60, intensity: "easy" },
      { date: d(1), sport: "run", title: "Intervals", duration_min: 60, intensity: "intervals" },
      { date: d(2), sport: "brick", title: "Brick", duration_min: 90, ride_km: 40, run_km: 5 },
      { date: d(3), sport: "swim", title: "CSS", duration_min: 60, intensity: "tempo" },
      { date: d(4), sport: "swim", title: "Easy swim", duration_min: 60, intensity: "easy" },
      { date: d(5), sport: "ride", title: "Long ride", duration_min: 240, distance_km: 110, intensity: "long" },
      { date: d(6), sport: "run", title: "Long run", duration_min: 90, distance_km: 14, intensity: "long" },
    ];
  return { title, week_start: start, focus: "f", sessions };
}
const IRON = { race_type: "ironman" as const, race_date: "2027-09-12", weekly_hours: 12 };

describe("plan history and checks in the engine", () => {
  afterEach(() => { vi.useRealTimers(); });
  const engine = () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${TODAY}T02:00:00Z`));
    const e = new CoachEngine(URL);
    e.s.profile = { ...IRON };
    return e;
  };

  it("saving a future week keeps the current week for Today and the calendar", async () => {
    const e = engine();
    expect(await e.runTool("save_week_plan", week("2026-12-14", "This week"))).toMatchObject({ saved: true, is_current_week: true });
    const r = await e.runTool("save_week_plan", week("2027-08-02", "Peak week"));
    expect(r).toMatchObject({ ok: true, saved: true, is_current_week: false });
    expect(e.getState().plan?.title).toBe("This week");
    expect(e.getState().plan?.sessions[0].date).toBe("2026-12-14");
    expect(e.weeks.map((w) => w.title)).toEqual(["This week", "Peak week"]);
    expect(await e.runTool("get_app_context", {})).toMatchObject({ has_saved_plan: true, saved_plan_title: "This week", stored_weeks: ["2026-12-14", "2027-08-02"] });
  });

  it("sends a week with check errors back twice, then saves it with the issues shown", async () => {
    const e = engine();
    const thin = week("2027-08-02", "Peak week", true);
    const r1 = await e.runTool("save_week_plan", thin) as { saved: boolean; issues: { code: string; level: string }[]; hint: string };
    expect(r1.saved).toBe(false);
    expect(r1.issues.filter((x) => x.level === "error").map((x) => x.code)).toEqual(expect.arrayContaining(["brick", "long_run", "rest", "swims"]));
    expect(r1.hint).toMatch(/Fix the errors/);
    expect(e.s.plan).toBeNull();
    expect(await e.runTool("save_week_plan", thin)).toMatchObject({ saved: false });
    const r3 = await e.runTool("save_week_plan", thin);
    expect(r3).toMatchObject({ ok: true, saved: true });
    expect(e.weeks[0].issues?.length).toBeGreaterThan(2);
    expect(e.s.view.at(-1)).toMatchObject({ type: "plan" });
  });

  it("returns warnings with a saved plan", async () => {
    const e = engine();
    const r = await e.runTool("save_week_plan", week("2026-12-14")) as { saved: boolean; issues: { code: string; message: string }[] };
    expect(r.saved).toBe(true);
    expect(r.issues.map((x) => x.code)).toEqual(["strength"]); // base week, 12 h: add strength
    expect(e.currentPlan?.issues).toEqual([r.issues[0].message]);
  });

  it("checks a week against the season target and last week's load", async () => {
    const e = engine();
    await e.runTool("save_season_plan", {
      title: "Road to Hokkaido", race_date: "2027-09-12",
      phases: [{ phase: "base", start: "2026-12-14", end: "2027-03-28", weekly_hours: 8 }, { phase: "build", start: "2027-03-29", end: "2027-07-04", weekly_hours: 12 }],
      weeks: [{ week_start: "2026-12-21", hours: 6, recovery: true }],
    });
    const r = await e.runTool("save_week_plan", week("2026-12-14")) as { saved: boolean; issues: { code: string }[] };
    expect(r.saved).toBe(false);
    expect(r.issues.map((x) => x.code)).toContain("hours_high"); // 11 h against an 8 h target
  });

  it("save_season_plan stores the season, shows it and feeds this week's target to the coach", async () => {
    const e = engine();
    const bodies: { context: { season?: { this_week?: { phase: string; hours: number } } } }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return reply({ role: "assistant", content: "ok" });
    }));
    const r = await e.runTool("save_season_plan", {
      title: "Road to Hokkaido", phases: [{ phase: "base", start: "2026-12-14", end: "2027-03-28", weekly_hours: 8 }],
      milestones: [{ date: "2027-01-10", kind: "test", title: "FTP test" }],
    });
    expect(r).toMatchObject({ ok: true, saved: true, phases: 1, milestones: 1, this_week: { phase: "base", hours: 8 } });
    expect(e.s.view.at(-1)?.type).toBe("season");
    expect(e.season?.title).toBe("Road to Hokkaido");
    expect(await e.runTool("save_season_plan", { phases: [] })).toMatchObject({ ok: false });
    await e.send("Plan my week");
    expect(bodies[0].context.season?.this_week).toMatchObject({ phase: "base", hours: 8 });
    // The season survives a week being saved and cleared.
    await e.runTool("save_week_plan", week("2026-12-14"));
    e.clearPlan();
    expect(e.season?.title).toBe("Road to Hokkaido");
    expect(e.weeks).toEqual([]);
    e.clearSeason();
    expect(e.s.plan).toBeNull();
  });

  it("loads an older single-week plan and ticks sessions in any stored week", async () => {
    const e = engine();
    expect(e.setState({ profile: IRON, plan: week("2026-12-14", "Old plan") as never, messages: [], view: [], session: "s" })).toBe(true);
    expect(e.currentPlan?.title).toBe("Old plan");
    e.setDone(1, true);
    expect(e.getState().plan?.sessions[1].done).toBe(true);
    expect(e.getState().plan?.weeks?.[0].sessions[1].done).toBe(true);
    await e.runTool("save_week_plan", week("2027-08-02", "Peak"));
    expect(await e.runTool("set_session_done", { date: "2027-08-08", done: true })).toMatchObject({ ok: true });
    expect(e.weeks[1].sessions.at(-1)?.done).toBe(true);
    expect(await e.runTool("set_session_done", { date: "2030-01-01", done: true })).toMatchObject({ ok: false });
  });

  it("update_plan_sessions proposes; Accept changes the stored week holding each date", async () => {
    const e = engine();
    await e.runTool("save_week_plan", week("2026-12-14", "Now"));
    await e.runTool("save_week_plan", week("2027-08-02", "Peak"));
    const r = await e.runTool("update_plan_sessions", { reason: "Sore calf", sessions: [{ date: "2027-08-08", sport: "rest", title: "Rest the calf" }] });
    expect(r).toMatchObject({ ok: true, saved: false, proposed: true, changes: [{ date: "2027-08-08", from: "Long run", to: "Rest: Rest the calf" }] });
    expect(e.weeks[1].sessions.at(-1)?.sport).not.toBe("rest"); // nothing changes yet
    const card = e.s.view.at(-1) as { type: string; id: string; status: string };
    expect(card).toMatchObject({ type: "plan-update", status: "proposed" });
    expect(e.acceptProposal(card.id)).toEqual([{ date: "2027-08-08", from: "Long run", to: "Rest: Rest the calf" }]);
    expect(e.weeks[1].sessions.at(-1)?.sport).toBe("rest");
    expect(e.proposalStatus(card.id)).toBe("accepted");
    expect(e.acceptProposal(card.id)).toBeNull(); // only once
    expect(e.currentPlan?.title).toBe("Now");
  });

  it("Reject keeps the plan; a proposal applies to the plan as it is when accepted", async () => {
    const e = engine();
    await e.runTool("save_week_plan", week("2027-08-02", "Peak"));
    const before = JSON.stringify(e.weeks);
    await e.runTool("update_plan_sessions", { reason: "Tired", sessions: [{ date: "2027-08-08", sport: "rest", title: "Rest" }] });
    const a = (e.s.view.at(-1) as { id: string }).id;
    e.rejectProposal(a);
    expect(JSON.stringify(e.weeks)).toBe(before);
    expect(e.proposalStatus(a)).toBe("rejected");
    expect(e.acceptProposal(a)).toBeNull();
    // Accepting from the Today card after the chat moved to History uses the kept sessions.
    expect(e.acceptProposal("gone", [{ date: "2027-08-08", sport: "rest", title: "Rest" }] as never)).not.toBeNull();
    expect(e.weeks[0].sessions.find((x) => x.date === "2027-08-08")?.sport).toBe("rest");
  });

  it("update_plan_sessions is only blocked by errors the change adds, not ones already in the week", async () => {
    const e = engine();
    const thin = week("2027-08-02", "Peak", true); // brick, long run, rest and swim errors
    for (let i = 0; i < 3; i++) await e.runTool("save_week_plan", thin); // saved on the third try, issues shown
    expect(e.weeks).toHaveLength(1);
    // Easing a day must go through, though the week still has its old errors.
    const ease = await e.runTool("update_plan_sessions", { reason: "Feeling ill", sessions: [{ date: "2027-08-03", sport: "rest", title: "Rest" }] });
    expect(ease).toMatchObject({ ok: true, proposed: true });
    // A change that adds a new error (hard days back to back) is sent back, with a hint not to resend the week.
    const hard = await e.runTool("update_plan_sessions", { reason: "More work", sessions: [
      { date: "2027-08-05", sport: "run", title: "Intervals", duration_min: 60, intensity: "intervals" },
      { date: "2027-08-06", sport: "run", title: "Tempo", duration_min: 60, intensity: "tempo" },
    ] }) as { saved: boolean; issues: { code: string }[]; hint: string };
    expect(hard.saved).toBe(false);
    expect(hard.issues.map((x) => x.code)).toEqual(["hard_back_to_back"]);
    expect(hard.hint).toMatch(/update_plan_sessions again/);
  });

  it("tells the coach about recent weeks: planned vs done", async () => {
    const e = engine();
    const bodies: { context: { recent_weeks?: { week_start: string; done: number }[] } }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return reply({ role: "assistant", content: "ok" });
    }));
    const past = week("2026-12-07", "Last week");
    past.sessions = past.sessions.map((x, i) => (i < 3 ? { ...x, done: true } : x)) as typeof past.sessions;
    e.setState({ profile: IRON, plan: { ...week("2026-12-14", "Now"), weeks: [past, week("2026-12-14", "Now")] } as never, messages: [], view: [], session: "s" });
    await e.send("How am I doing?");
    expect(bodies[0].context.recent_weeks).toEqual([{ week_start: "2026-12-07", title: "Last week", planned_h: 11, done_h: 2, sessions: 7, done: 2 }]);
  });
});

describe("clearPlan", () => {
  it("removes the saved plan, saves it to the account and notifies subscribers", () => {
    const changed = vi.fn();
    registerService("account", { changed, open() {}, getIdToken: async () => "id-token" } as AccountService);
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
