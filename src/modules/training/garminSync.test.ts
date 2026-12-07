// Garmin connection state now comes from the account (/garmin-key on the coach Worker).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config.ts", () => ({
  CFG: { COACH_URL: "https://coach.test/chat", GARMIN_PROXY_URL: "" },
}));

import { getAppState, registerService } from "../../app/store.ts";
import type { AccountService } from "../../app/types.ts";
import { GARMIN_KEYS, legacyApiKeyKey } from "../../services/garmin/config.ts";
import { connectGarmin, disconnectGarmin, getTrainingData, setGarminAccount, syncGarmin } from "./garminSync.ts";

const KEY_URL = "https://coach.test/garmin-key";
let store: Map<string, string>;
let calls: { url: string; method: string; auth: string | null }[];
let keyStatus: Record<string, unknown>;
let proxy: (url: string) => Response;
let account = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  store = new Map();
  calls = [];
  keyStatus = { connected: false };
  proxy = () => json([]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, auth: new Headers(init.headers).get("Authorization") });
    if (url === KEY_URL) {
      if (method === "PUT") keyStatus = { connected: true, last4: "beef", savedAt: 1 };
      if (method === "DELETE") keyStatus = { connected: false };
      return json(keyStatus);
    }
    return proxy(url);
  }));
  registerService("account", {
    changed() {}, open() {},
    getIdToken: async () => "id-token",
  } as AccountService);
});

afterEach(async () => {
  await vi.waitFor(() => expect(getAppState().garmin.syncing).toBe(false));
  setGarminAccount(null);
  vi.unstubAllGlobals();
});

/** A fresh account id per test, so module state never carries over. */
const signIn = () => {
  const uid = `u${++account}`;
  setGarminAccount(uid);
  return uid;
};

describe("garmin connection from the account", () => {
  it("connected comes from GET /garmin-key and is cached with last4", async () => {
    keyStatus = { connected: true, last4: "3f9a", savedAt: 1 };
    signIn();
    await vi.waitFor(() => expect(getAppState().garmin.connected).toBe(true));
    expect(getTrainingData().maskedKey).toBe("••••••••3f9a");
    expect(JSON.parse(store.get(GARMIN_KEYS.status)!)).toEqual({ connected: true, last4: "3f9a" });
    expect(calls.every((c) => c.auth === "Firebase id-token")).toBe(true);
  });

  it("migrates this browser's old key on sign-in", async () => {
    const uid = `u${account + 1}`;
    store.set(legacyApiKeyKey(uid), "old-local-key");
    signIn();
    await vi.waitFor(() => expect(getAppState().garmin.connected).toBe(true));
    expect(calls.filter((c) => c.url === KEY_URL).map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(store.has(legacyApiKeyKey(uid))).toBe(false);
  });

  it("no_garmin_key from the proxy means disconnected", async () => {
    keyStatus = { connected: true, last4: "3f9a", savedAt: 1 };
    signIn();
    await vi.waitFor(() => expect(getAppState().garmin.connected).toBe(true));
    await vi.waitFor(() => expect(getAppState().garmin.syncing).toBe(false));
    proxy = () => json({ error: "no_garmin_key" }, 404);
    await syncGarmin({ forceFullSync: true });
    expect(getAppState().garmin.connected).toBe(false);
    expect(getAppState().garmin.error).toBeNull();
    expect(JSON.parse(store.get(GARMIN_KEYS.status)!)).toEqual({ connected: false });
  });

  it("an older Worker shows the 'needs the latest coach server' state", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not found", { status: 404 })));
    signIn();
    await vi.waitFor(() => expect(getTrainingData().serverOutdated).toBe(true));
    expect(getAppState().garmin.connected).toBe(false);
  });

  it("connect PUTs the key; disconnect DELETEs it and clears this browser's synced data", async () => {
    signIn();
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(await connectGarmin("new-key")).toBe(true);
    expect(getAppState().garmin.connected).toBe(true);
    expect(getTrainingData().maskedKey).toBe("••••••••beef");
    expect(store.has(GARMIN_KEYS.lastSync)).toBe(true);

    vi.stubGlobal("confirm", () => true);
    expect(await disconnectGarmin()).toBe(true);
    expect(calls.some((c) => c.url === KEY_URL && c.method === "DELETE")).toBe(true);
    expect(getAppState().garmin.connected).toBe(false);
    expect(store.has(GARMIN_KEYS.lastSync)).toBe(false);
    expect(store.has(GARMIN_KEYS.activities)).toBe(false);
  });

  it("removing the key mid-sync drops the sync's results", async () => {
    keyStatus = { connected: true, last4: "3f9a", savedAt: 1 };
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let zonesRequested = false;
    signIn();
    await vi.waitFor(() => expect(getAppState().garmin.connected).toBe(true));
    await vi.waitFor(() => expect(getAppState().garmin.syncing).toBe(false));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url === KEY_URL) return json(init.method === "DELETE" ? { connected: false } : keyStatus);
      if (url.includes("heartRateZones")) { zonesRequested = true; await gate; return json({ error: "no_garmin_key" }, 404); }
      return json([]);
    }));
    store.delete(GARMIN_KEYS.lastSync);
    const sync = syncGarmin({ forceFullSync: true });
    await vi.waitFor(() => expect(zonesRequested).toBe(true));
    expect(await disconnectGarmin()).toBe(true);
    release();
    await sync;
    expect(store.has(GARMIN_KEYS.lastSync)).toBe(false);
    expect(store.has(GARMIN_KEYS.cursor)).toBe(false);
    expect(getAppState().garmin.lastSync).toBeNull();
  });

  it("a failed DELETE keeps everything", async () => {
    keyStatus = { connected: true, last4: "3f9a", savedAt: 1 };
    signIn();
    await vi.waitFor(() => expect(getAppState().garmin.connected).toBe(true));
    await vi.waitFor(() => expect(getAppState().garmin.syncing).toBe(false));
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "rate limited" }, 429)));
    expect(await disconnectGarmin()).toBe(false);
    expect(getAppState().garmin.connected).toBe(true);
    expect(getAppState().garmin.error).toMatch(/Try again/);
  });
});
