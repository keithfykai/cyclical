// The account-stored Garmin key client (/garmin-key), the Firebase-authenticated proxy requests,
// the migration of keys older builds left in localStorage, and older-Worker detection.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config.ts", () => ({
  CFG: { COACH_URL: "https://coach.test/chat", GARMIN_PROXY_URL: "" },
}));

import {
  authedFetch, fetchKeyStatus, GarminAuthError, migrateLocalKey, removeKeyFromAccount, saveKeyToAccount, setIdTokenProvider,
} from "./garminAuth.ts";
import { fetchProfileSettings, GarminApiError, isNoGarminKey } from "./garminApi.ts";
import { legacyApiKeyKey, legacyTokenKey } from "./config.ts";

const UID = "user-1";
const KEY_URL = "https://coach.test/garmin-key";

interface Call { url: string; method: string; auth: string | null; body: string | null }
let calls: Call[];
let store: Map<string, string>;
let tokenCalls: boolean[];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Stub fetch with a handler; records every call (URL, method, Authorization, body). */
function stubFetch(handler: (url: string, init: RequestInit, n: number) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers);
    calls.push({ url, method: init.method ?? "GET", auth: headers.get("Authorization"), body: typeof init.body === "string" ? init.body : null });
    return handler(url, init, calls.length);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  calls = [];
  tokenCalls = [];
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
  });
  setIdTokenProvider(async (force) => {
    tokenCalls.push(force);
    return force ? "fresh-id-token" : "id-token";
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  setIdTokenProvider(null);
});

describe("Firebase-authenticated requests", () => {
  it("sends Authorization: Firebase <ID token> and never a Garmin key", async () => {
    stubFetch(() => json({ connected: true, last4: "3f9a", savedAt: 1 }));
    const status = await fetchKeyStatus();
    expect(status).toEqual({ connected: true, last4: "3f9a", savedAt: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: KEY_URL, method: "GET", auth: "Firebase id-token" });
  });

  it("proxy requests use the Firebase token too", async () => {
    stubFetch(() => json({ displayName: "Keith" }));
    await fetchProfileSettings();
    expect(calls[0]!.url).toBe("https://coach.test/garmin/userprofile-service/userprofile/settings");
    expect(calls[0]!.auth).toBe("Firebase id-token");
  });

  it("retries a 401 once with a force-refreshed ID token", async () => {
    stubFetch((_u, _i, n) => (n === 1 ? json({ error: "invalid_token" }, 401) : json({ connected: false })));
    expect(await fetchKeyStatus()).toEqual({ connected: false });
    expect(tokenCalls).toEqual([false, true]);
    expect(calls.map((c) => c.auth)).toEqual(["Firebase id-token", "Firebase fresh-id-token"]);
  });

  it("retries only once, then reports the expired sign-in", async () => {
    stubFetch(() => json({ error: "invalid_token" }, 401));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "unauthorized", status: 401 });
    expect(calls).toHaveLength(2);
  });

  it("the proxy retries an invalid_token 401 once with forceRefresh", async () => {
    stubFetch((_u, _i, n) => (n === 1 ? json({ error: "invalid_token" }, 401) : json([])));
    await authedFetch("https://coach.test/garmin/x");
    expect(tokenCalls).toEqual([false, true]);
  });

  it("does not retry Garmin's own 401 (no JSON), and reports it as a refused key", async () => {
    stubFetch(() => new Response("", { status: 401 }));
    const err = await fetchProfileSettings().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GarminApiError);
    expect(err).toMatchObject({ code: "rejected", status: 401 });
    expect(calls).toHaveLength(1);
    expect(tokenCalls).toEqual([false]);
  });

  it("an invalid_token 401 on the proxy after the retry is an expired sign-in", async () => {
    stubFetch(() => json({ error: "invalid_token" }, 401));
    await expect(fetchProfileSettings()).rejects.toMatchObject({ code: "unauthorized", status: 401 });
    expect(calls).toHaveLength(2);
  });

  it("refuses to call anything when signed out", async () => {
    setIdTokenProvider(async () => null);
    const f = stubFetch(() => json({}));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "signed_out" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("/garmin-key", () => {
  it("PUTs the trimmed key as JSON", async () => {
    stubFetch(() => json({ connected: true, last4: "cdef", savedAt: 5 }));
    expect(await saveKeyToAccount("  abcdef  ")).toEqual({ connected: true, last4: "cdef", savedAt: 5 });
    expect(calls[0]).toMatchObject({ method: "PUT", body: JSON.stringify({ apiKey: "abcdef" }) });
  });

  it("rejects empty or oversized keys without a request", async () => {
    const f = stubFetch(() => json({}));
    await expect(saveKeyToAccount("   ")).rejects.toMatchObject({ code: "bad_key" });
    await expect(saveKeyToAccount("x".repeat(513))).rejects.toMatchObject({ code: "bad_key" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps 422 to a rejected key, without echoing the key", async () => {
    stubFetch(() => json({ error: "Garmin rejected the key" }, 422));
    const err = await saveKeyToAccount("secret-key-1234").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GarminAuthError);
    expect(err).toMatchObject({ code: "rejected", status: 422 });
    expect((err as Error).message).not.toContain("secret-key");
  });

  it("maps 429 and 503", async () => {
    stubFetch(() => json({ error: "rate limited" }, 429));
    await expect(saveKeyToAccount("k")).rejects.toMatchObject({ code: "rate_limited" });
    stubFetch(() => json({ error: "not configured" }, 503));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("DELETE returns disconnected", async () => {
    stubFetch(() => json({ connected: false }));
    expect(await removeKeyFromAccount()).toEqual({ connected: false });
    expect(calls[0]).toMatchObject({ url: KEY_URL, method: "DELETE", auth: "Firebase id-token" });
  });
});

describe("older Worker detection", () => {
  it("a plain-text 404 means the Worker predates /garmin-key", async () => {
    stubFetch(() => new Response("Not found", { status: 404 }));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "outdated", message: "Garmin sync needs the latest coach server" });
  });

  it("an empty 404 is outdated too, but a JSON 404 isn't", async () => {
    stubFetch(() => new Response(null, { status: 404 }));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "outdated" });
    stubFetch(() => json({ error: "something" }, 404));
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "server" });
  });

  it("a CORS failure on /garmin-key while /races still answers is outdated (the original Worker)", async () => {
    // The Worker from before the Garmin proxy: /garmin-key and /garmin are plain 404s without CORS
    // headers (network errors in a browser), but /races answers with CORS.
    stubFetch((url) => {
      if (url === "https://coach.test/races") return json({ races: [] });
      throw new TypeError("Failed to fetch");
    });
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "outdated" });
    expect(calls[calls.length - 1]).toMatchObject({ url: "https://coach.test/races", auth: null });
  });

  it("a CORS failure on /garmin-key while only /garmin answers is outdated", async () => {
    stubFetch((url) => {
      if (url === "https://coach.test/garmin") return new Response("Not found", { status: 404 });
      throw new TypeError("Failed to fetch");
    });
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "outdated" });
    expect(calls[calls.length - 1]).toMatchObject({ url: "https://coach.test/garmin", auth: null });
  });

  it("offline is a network error, not outdated", async () => {
    stubFetch(() => { throw new TypeError("Failed to fetch"); });
    await expect(fetchKeyStatus()).rejects.toMatchObject({ code: "network" });
  });
});

describe("proxy: no_garmin_key", () => {
  it("404 {error:'no_garmin_key'} means not connected", async () => {
    stubFetch(() => json({ error: "no_garmin_key" }, 404));
    const err = await fetchProfileSettings().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GarminApiError);
    expect(isNoGarminKey(err)).toBe(true);
  });

  it("Garmin's own 404 is not no_garmin_key", async () => {
    stubFetch(() => new Response("{}", { status: 404 }));
    const err = await fetchProfileSettings().catch((e: unknown) => e);
    expect(isNoGarminKey(err)).toBe(false);
    expect(err).toMatchObject({ status: 404 });
  });
});

describe("migrateLocalKey", () => {
  beforeEach(() => {
    store.set(legacyApiKeyKey(UID), "local-key-9876");
    store.set(legacyTokenKey(UID), JSON.stringify({ accessToken: "t", expiresAt: 1 }));
  });

  it("PUTs the local key, then deletes the local key and token after a 2xx", async () => {
    stubFetch((_u, init) =>
      init.method === "PUT" ? json({ connected: true, last4: "9876", savedAt: 7 }) : json({ connected: false }),
    );
    expect(await migrateLocalKey(UID)).toEqual({ connected: true, last4: "9876", savedAt: 7 });
    expect(calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(calls[1]!.body).toBe(JSON.stringify({ apiKey: "local-key-9876" }));
    expect(store.has(legacyApiKeyKey(UID))).toBe(false);
    expect(store.has(legacyTokenKey(UID))).toBe(false);
  });

  it("keeps the local copy when the PUT fails", async () => {
    for (const status of [422, 429, 500]) {
      calls = [];
      stubFetch((_u, init) => (init.method === "PUT" ? json({ error: "nope" }, status) : json({ connected: false })));
      expect(await migrateLocalKey(UID)).toEqual({ connected: false });
      expect(calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
      expect(store.get(legacyApiKeyKey(UID))).toBe("local-key-9876");
      expect(store.has(legacyTokenKey(UID))).toBe(true);
    }
  });

  it("when the account already has a key, deletes the local copy without a PUT", async () => {
    stubFetch(() => json({ connected: true, last4: "aaaa", savedAt: 3 }));
    expect(await migrateLocalKey(UID)).toEqual({ connected: true, last4: "aaaa", savedAt: 3 });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(store.has(legacyApiKeyKey(UID))).toBe(false);
    expect(store.has(legacyTokenKey(UID))).toBe(false);
  });

  it("leaves everything alone when the Worker is outdated", async () => {
    stubFetch(() => new Response("Not found", { status: 404 }));
    await expect(migrateLocalKey(UID)).rejects.toMatchObject({ code: "outdated" });
    expect(store.get(legacyApiKeyKey(UID))).toBe("local-key-9876");
  });

  it("only touches the signed-in account's key", async () => {
    store.set(legacyApiKeyKey("someone-else"), "other-key");
    stubFetch(() => json({ connected: true, last4: "aaaa", savedAt: 3 }));
    await migrateLocalKey(UID);
    expect(store.get(legacyApiKeyKey("someone-else"))).toBe("other-key");
  });
});
