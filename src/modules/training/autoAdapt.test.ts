// The plan adapts by itself to the athlete's own training: once, safely, and with an undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerService, resetAppStore, setAppState, updateSlice } from "../../app/store.ts";
import type { AccountService, LiveService } from "../../app/types.ts";
import { CoachEngine } from "../coach/coachEngine.ts";
import { addDays } from "../home/calendar.ts";
import { todaySg } from "./coachData.ts";

const T = todaySg(), d = (n: number) => addDays(T, n);
const hoisted = vi.hoisted(() => ({ activities: [] as unknown[], stale: false }));
vi.mock("./garminSync.ts", () => ({ getTrainingData: () => ({ activities: hoisted.activities }), isStale: () => hoisted.stale }));
const A = await import("./autoAdapt.ts");

const run = (id: string, day: number, km: number) => ({ id, name: "x", type: "running", startTime: Date.parse(`${d(day)}T06:00:00+08:00`), endTime: 0, distance: km, duration: km * 340, avgPace: 340, source: "garmin" });
const PLAN = () => ({ title: "W", week_start: d(-2), sessions: [
  { date: d(-2), sport: "run" as const, title: "Easy run", distance_km: 8 }, { date: d(-1), sport: "rest" as const, title: "Rest" },
  { date: d(1), sport: "run" as const, title: "Intervals", distance_km: 10 }, { date: d(2), sport: "run" as const, title: "Long run", distance_km: 16 },
] });
const call = (sessions: unknown[]) => ({ role: "assistant", content: "", tool_calls: [{ id: "c", type: "function", function: { name: "update_plan_sessions", arguments: JSON.stringify({ reason: "r", sessions }) } }] });
const say = (content: string) => ({ role: "assistant", content });
let replies: unknown[], asked: { role: string; content: unknown }[], refresh: ReturnType<typeof vi.fn>, engine: CoachEngine, store: Map<string, string>;
const titles = (e = engine) => e.currentPlan?.sessions.map((s) => s.title);

beforeEach(() => {
  store = new Map(); asked = []; hoisted.stale = false; hoisted.activities = [run("own", -1, 15)];
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("fetch", vi.fn(async (_u: string, o: { body: string }) => {
    asked.push(JSON.parse(o.body).messages.at(-1));
    const m = replies.shift();
    return m ? new Response(JSON.stringify({ message: m })) : new Response(JSON.stringify({ error: "down" }), { status: 502 });
  }));
  refresh = vi.fn(async () => true);
  registerService("account", { changed() {}, open() {}, refresh, getIdToken: async () => "id-token" } as unknown as AccountService);
  setAppState({ accountReady: true, coachOpen: false });
  updateSlice("garmin", { connected: true, syncing: false });
  engine = new CoachEngine("https://coach.test/chat");
  engine.setState({ plan: PLAN() as never });
  replies = [call([{ date: d(1), sport: "rest", title: "Recover" }]), say("Tomorrow is now rest.")];
  A.resetAutoAdapt();
});
afterEach(() => { vi.unstubAllGlobals(); resetAppStore(); });

describe("automatic adapting", () => {
  it("suggests changes once, changes nothing until Accept, and records the workout for other devices", async () => {
    await A.autoAdapt(engine);
    expect(titles()).toEqual(["Easy run", "Rest", "Intervals", "Long run"]); // nothing changes yet
    expect(String(asked[0].content)).toMatch(/^Automatic check \(sent by the app/);
    expect(engine.s.view[0]).toMatchObject({ type: "auto" });
    const n = A.currentNotice(engine);
    expect(n).toMatchObject({ reply: "Tomorrow is now rest.", proposal: { status: "proposed" } });
    expect(n?.proposal?.changes.map((c) => c.date)).toEqual([d(1)]);
    expect(engine.getState().plan?.adapted).toEqual(["own"]);
    A.acceptAdapt(engine);
    expect(titles()).toEqual(["Easy run", "Rest", "Recover", "Long run"]);
    expect(A.currentNotice(engine)?.proposal?.status).toBe("accepted");
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(2);
    // Another device that only has the synced plan leaves it alone too.
    store.clear();
    const other = new CoachEngine("https://coach.test/chat");
    other.setState({ plan: structuredClone(engine.getState().plan) as never });
    await A.autoAdapt(other);
    expect(asked).toHaveLength(2);
  });

  it("Keep my plan rejects the suggestion and doesn't run again", async () => {
    await A.autoAdapt(engine);
    A.rejectAdapt(engine);
    expect(titles()).toEqual(["Easy run", "Rest", "Intervals", "Long run"]);
    expect(A.currentNotice(engine)).toBeNull();
    const card = engine.s.view.find((v) => v.type === "plan-update");
    expect(card).toMatchObject({ status: "rejected" });
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(2);
  });

  it("accepting in the chat card shows on the Today card too", async () => {
    await A.autoAdapt(engine);
    const id = A.currentNotice(engine)?.proposal?.id as string;
    engine.acceptProposal(id);
    expect(A.currentNotice(engine)?.proposal?.status).toBe("accepted");
    expect(titles()).toEqual(["Easy run", "Rest", "Recover", "Long run"]);
  });

  it("says so when no change was needed", async () => {
    replies = [say("No change needed.")];
    await A.autoAdapt(engine);
    expect(titles()).toEqual(["Easy run", "Rest", "Intervals", "Long run"]);
    expect(A.currentNotice(engine)).toMatchObject({ dates: [], reply: "No change needed." });
  });

  it("ignores sessions the coach resends unchanged, keeping their instructions", async () => {
    const plan = PLAN();
    Object.assign(plan.sessions[2], { details: "6 x 800 m", intensity: "hard" });
    engine.setState({ plan: plan as never });
    replies = [call([{ date: d(1), sport: "run", title: "Intervals", distance_km: 10, intensity: "intervals" }]), say("No change needed.")];
    await A.autoAdapt(engine);
    expect(engine.currentPlan?.sessions[2]).toMatchObject({ details: "6 x 800 m", intensity: "hard" });
    expect(A.currentNotice(engine)?.dates).toEqual([]);
    expect(engine.s.view.some((v) => v.type === "plan-update")).toBe(false);
  });

  it("never lets an automatic check rewrite past days", async () => {
    replies = [call([{ date: d(-2), sport: "rest", title: "Rest" }]), say("ok")];
    await A.autoAdapt(engine);
    expect(titles()?.[0]).toBe("Easy run");
  });

  it("offers the buttons, without retrying, when the coach can't be reached", async () => {
    replies = [];
    await A.autoAdapt(engine);
    expect(titles()).toContain("Intervals");
    expect(A.pendingWorkouts(engine).map((e) => e.id)).toEqual(["own"]);
    expect(A.currentNotice(engine)).toBeNull();
    expect(engine.draft).toBe("");
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(1);
  });

  it("waits while anything else is going on", async () => {
    const still = async (set: () => void, unset: () => void) => { set(); await A.autoAdapt(engine); expect(asked).toHaveLength(0); unset(); };
    await still(() => setAppState({ coachOpen: true }), () => setAppState({ coachOpen: false }));
    await still(() => setAppState({ accountReady: false }), () => setAppState({ accountReady: true }));
    await still(() => updateSlice("garmin", { syncing: true }), () => updateSlice("garmin", { syncing: false }));
    await still(() => { hoisted.stale = true; }, () => { hoisted.stale = false; });
    await still(() => { refresh.mockResolvedValueOnce(false); }, () => {});
    const off = registerService("live", { status: () => ({ active: true }) } as unknown as LiveService);
    await still(() => {}, off);
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(2);
  });

  it("uses the account's newer plan: adapted elsewhere means nothing to do", async () => {
    refresh.mockImplementationOnce(async () => { engine.setState({ plan: { ...PLAN(), adapted: ["own"] } as never }); return true; });
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(0);
  });

  it("does nothing for training that was in the plan", async () => {
    hoisted.activities = [run("p", -2, 8)];
    await A.autoAdapt(engine);
    expect(asked).toHaveLength(0);
  });
});
