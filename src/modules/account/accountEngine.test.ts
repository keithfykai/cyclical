// The Firestore document shapes must stay identical to account.js (firestore.rules depends on them).
import { afterEach, describe, expect, it, vi } from "vitest";
import * as L from "../../lib/index.ts";
import { AccountEngine } from "./accountEngine.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";
import { registerService, resetAppStore, setAppState } from "../../app/store.ts";
import type { CoachService, ConditionsService } from "../../app/types.ts";

const TS = { ts: true };

function fakeFb(docs: Record<string, unknown>) {
  const setDoc = vi.fn(async () => {});
  const F = {
    doc: (_db: unknown, ...path: string[]) => path.join("/"),
    getDoc: vi.fn(async (ref: string) => ({ exists: () => ref in docs, data: () => docs[ref] })),
    setDoc,
    serverTimestamp: () => TS,
  };
  return { fb: { auth: {}, db: {}, A: {}, F } as unknown as FirebaseHandles, setDoc };
}

function services() {
  const state = { profile: { name: "Ann" }, plan: null, messages: [{ role: "user" as const, content: "hi" }], view: [], session: "s1" };
  const coach = { open() {}, liveAlert() {}, getState: () => state, setState: vi.fn(() => true), reset: vi.fn() };
  const conditions = { setHome: vi.fn() };
  registerService("coach", coach as unknown as CoachService);
  registerService("conditions", conditions as unknown as ConditionsService);
  return { coach, conditions };
}

afterEach(() => resetAppStore());

describe("account sync", () => {
  it("first sign-in uploads this browser's data with the original document shapes", async () => {
    services();
    setAppState({ home: { p: [103.8, 1.35], label: "Home" } });
    const { fb, setDoc } = fakeFb({});
    const e = new AccountEngine({ emulators: false, telegramBot: "" });
    e.fb = fb;
    await (e as unknown as { onUser(u: unknown): Promise<void> }).onUser({ uid: "u1", email: "a@b.c", displayName: null, photoURL: null });
    expect(setDoc).toHaveBeenCalledTimes(2);
    expect(setDoc).toHaveBeenCalledWith(
      "users/u1",
      { profile: { name: "Ann" }, plan: null, home: { p: [103.8, 1.35], label: "Home" }, updatedAt: TS },
      { mergeFields: [...L.USER_DOC_FIELDS] },
    );
    const [ref, body] = setDoc.mock.calls[1] as unknown as [string, { data: string; updatedAt: unknown }];
    expect(ref).toBe("users/u1/coach/chat");
    expect(Object.keys(body).sort()).toEqual(["data", "updatedAt"]);
    expect(L.parseChatDoc(body.data)).toEqual({ messages: [{ role: "user", content: "hi" }], view: [], session: "s1" });
    expect(e.ready).toBe(true);
  });

  it("later sign-ins apply the cloud copy as remote data", async () => {
    const { coach, conditions } = services();
    const { fb, setDoc } = fakeFb({
      "users/u1": { profile: { name: "Cloud" }, plan: null, home: { p: [103.9, 1.3], label: "Flat" }, telegram: { chat_id: 5 } },
      "users/u1/coach/chat": { data: JSON.stringify({ messages: [], view: [], session: "s2" }) },
    });
    const e = new AccountEngine({ emulators: false, telegramBot: "bot" });
    e.fb = fb;
    const changed = vi.spyOn(e, "changed");
    await (e as unknown as { onUser(u: unknown): Promise<void> }).onUser({ uid: "u1", email: null, displayName: "Cloud", photoURL: null });
    expect(setDoc).not.toHaveBeenCalled();
    expect(conditions.setHome).toHaveBeenCalledWith([103.9, 1.3], "Flat", { remote: true });
    expect(coach.setState).toHaveBeenCalledWith({ profile: { name: "Cloud" }, plan: null, messages: [], view: [], session: "s2" }, { remote: true });
    expect(changed).not.toHaveBeenCalled();
    expect(e.telegram).toEqual({ chat_id: 5 });
  });
});
