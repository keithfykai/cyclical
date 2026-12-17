// A cleared training plan must not come back from the account, whatever the sync was doing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerService, resetAppStore } from "../../app/store.ts";
import type { ConditionsService } from "../../app/types.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";
import { CoachEngine } from "../coach/coachEngine.ts";
import { AccountEngine } from "./accountEngine.ts";

const KEY = "coach:planCleared";
const week = (title = "Old week") => ({ title, week_start: "2026-12-17", sessions: ["17", "18", "19"].map((d) => ({ date: `2026-12-${d}`, sport: "run", title: "Run" })) });
const at = (ms: number) => ({ toMillis: () => ms });
type Doc = Record<string, unknown> & { plan?: { title?: string; sessions: unknown[]; season?: unknown } | null };

/** A fake account: `gate` holds reads back, `offline` fails them, `writeFails` fails writes. */
function cloud(doc: Doc) {
  const c = { docs: { "users/u1": doc } as Record<string, Doc>, offline: false, writeFails: false, writes: 0, gate: Promise.resolve() };
  const F = {
    doc: (_db: unknown, ...path: string[]) => path.join("/"),
    getDoc: async (ref: string) => {
      const d = c.docs[ref];
      await c.gate;
      if (c.offline) throw new Error("offline");
      return { exists: () => !!d, data: () => d };
    },
    setDoc: async (ref: string, d: Doc) => {
      if (c.writeFails) throw new Error("offline");
      c.writes++;
      c.docs[ref] = { ...c.docs[ref], ...d, updatedAt: at(Date.now()) };
    },
    serverTimestamp: () => null,
  };
  return Object.assign(c, { fb: { auth: {}, db: {}, A: {}, F } as unknown as FirebaseHandles });
}

/** Open the page: a coach holding `plan`, and an account not yet told who is signed in. */
function page(c: ReturnType<typeof cloud>, plan: unknown = week()) {
  const coach = new CoachEngine("https://coach.test/chat");
  coach.setState({ profile: { name: "Ann" }, plan: plan as never });
  registerService("coach", coach.service());
  registerService("conditions", { setHome() {} } as unknown as ConditionsService);
  const account = new AccountEngine({ emulators: false, telegramBot: "" });
  account.fb = c.fb;
  registerService("account", account.service());
  const signIn = (uid: string | null) => (account as unknown as { onUser(u: unknown): Promise<void> }).onUser(uid && { uid, email: null, displayName: null, photoURL: null });
  return { coach, account, signIn };
}
const planOf = (c: ReturnType<typeof cloud>, uid = "u1") => c.docs[`users/${uid}`].plan;

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
});
afterEach(() => { resetAppStore(); vi.unstubAllGlobals(); });

describe("a cleared plan and the account", () => {
  it("is saved as usual once synced, then forgotten", async () => {
    const c = cloud({ plan: week(), updatedAt: at(1) });
    const p = page(c);
    await p.signIn("u1");
    expect(c.writes).toBe(0); // an ordinary sign-in writes nothing
    p.coach.clearPlan();
    expect(store.has(KEY)).toBe(true);
    await p.account.flush();
    expect(planOf(c)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("stays cleared, race and season included, when cleared during the first sync", async () => {
    const season = { title: "To race day", phases: [] };
    const c = cloud({ profile: { name: "Cloud", race_name: "Old Half", race_date: "2027-03-21", goal: "Sub 2", ride_setting: "indoor" }, plan: { ...week(), season }, updatedAt: at(1) });
    let open!: () => void;
    c.gate = new Promise((r) => { open = r; });
    const p = page(c);
    const syncing = p.signIn("u1");
    p.coach.clearPlan();
    open();
    await syncing;
    expect(p.coach.weeks).toEqual([]);
    expect(p.coach.season).toBeNull();
    expect(p.coach.s.profile).toEqual({ name: "Cloud", ride_setting: "indoor" });
    expect(planOf(c)).toBeNull();
    expect(c.docs["users/u1"].profile).toEqual({ name: "Cloud", ride_setting: "indoor" });
    expect(store.has(KEY)).toBe(false);
  });

  it("stays cleared when cleared before the sign-in is restored", async () => {
    const c = cloud({ plan: week(), updatedAt: at(1) });
    const p = page(c);
    p.coach.clearPlan();
    await p.signIn("u1");
    expect(p.coach.currentPlan).toBeNull();
    expect(planOf(c)).toBeNull();
  });

  it("is removed from the account on the next visit when syncing had failed", async () => {
    const c = cloud({ plan: week(), updatedAt: at(1) });
    c.offline = true;
    const p = page(c);
    await p.signIn("u1");
    p.coach.clearPlan();
    expect(planOf(c)).not.toBeNull();
    c.offline = false;
    const next = page(c);
    await next.signIn("u1");
    expect(next.coach.currentPlan).toBeNull();
    expect(planOf(c)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("is kept for later when the write fails", async () => {
    const c = cloud({ plan: week(), updatedAt: at(1) });
    const p = page(c);
    await p.signIn("u1");
    c.writeFails = true;
    p.coach.clearPlan();
    await p.account.flush();
    expect(store.has(KEY)).toBe(true);
    c.writeFails = false;
    await page(c).signIn("u1");
    expect(planOf(c)).toBeNull();
  });

  it("removes only the race when there's no plan, even if syncing had failed", async () => {
    const c = cloud({ profile: { name: "Ann", race_name: "Old Half", goal: "Sub 2" }, plan: null, updatedAt: at(1) });
    c.offline = true;
    const p = page(c, null);
    p.coach.s.profile = { name: "Ann", race_name: "Old Half", goal: "Sub 2" };
    await p.signIn("u1");
    p.coach.removeRace();
    expect(p.coach.s.profile).toEqual({ name: "Ann" });
    c.offline = false;
    const next = page(c, null);
    await next.signIn("u1");
    expect(next.coach.s.profile).toEqual({ name: "Ann" });
    expect(c.docs["users/u1"].profile).toEqual({ name: "Ann" });
    expect(store.has(KEY)).toBe(false);
  });

  it("keeps the weekly plan when only the race is removed", async () => {
    const c = cloud({ profile: { race_name: "Old Half" }, plan: week(), updatedAt: at(1) });
    const p = page(c);
    await p.signIn("u1");
    p.coach.removeRace();
    await p.account.flush();
    expect(p.coach.weeks).toHaveLength(1);
    expect(planOf(c)?.sessions).toHaveLength(3);
    expect(p.coach.s.profile).toBeNull();
  });

  it("never removes a newer plan saved from another device", async () => {
    store.set(KEY, JSON.stringify({ uid: "u1", at: 1000 }));
    const c = cloud({ plan: week("New week"), updatedAt: at(2000) });
    const p = page(c);
    await p.signIn("u1");
    expect(p.coach.currentPlan?.title).toBe("New week");
    expect(c.writes).toBe(0);
    expect(store.has(KEY)).toBe(false);
  });

  it("never touches another account, or a plan cleared while signed out", async () => {
    store.set(KEY, JSON.stringify({ uid: "someone-else", at: Date.now() + 1e6 }));
    const c = cloud({ plan: week(), updatedAt: at(1) });
    const p = page(c);
    await p.signIn(null);
    p.coach.clearPlan();
    await p.signIn("u1");
    expect(p.coach.currentPlan?.sessions).toHaveLength(3);
    expect(planOf(c)?.sessions).toHaveLength(3);
    expect(c.writes).toBe(0);
  });
});

describe("refreshing from the account", () => {
  it("brings in another device's plan, but keeps changes made here", async () => {
    const c = cloud({ plan: week("Old"), updatedAt: at(1) });
    const p = page(c);
    expect(await p.account.refresh()).toBe(false); // not signed in yet
    await p.signIn("u1");
    c.docs["users/u1"] = { plan: week("From my phone"), updatedAt: at(2) };
    expect(await p.account.refresh()).toBe(true);
    expect(p.coach.currentPlan?.title).toBe("From my phone");
    p.coach.setDone(0, true); // unsaved here: goes up instead of being overwritten
    expect(await p.account.refresh()).toBe(true);
    expect(p.coach.currentPlan?.sessions[0].done).toBe(true);
    expect((planOf(c)?.sessions[0] as { done?: boolean }).done).toBe(true);
    c.offline = true;
    expect(await p.account.refresh()).toBe(false);
  });
});
