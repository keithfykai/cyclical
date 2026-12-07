/**
 * Garmin Connect Personal API key, stored on the signed-in account.
 *
 * The user creates a Personal API key in Garmin Connect web (Settings → Personal API Key) and
 * pastes it into their account dialog. The app sends it ONCE to the coach Worker's /garmin-key
 * endpoint, which checks it with Garmin, encrypts it and stores it under the Firebase account. From
 * then on every device the user signs in on can sync: the Worker mints and caches the short-lived
 * Garmin token itself, so this browser never holds the key or the Garmin token.
 *
 * Every request authenticates with `Authorization: Firebase <Firebase ID token>`; a 401 is retried
 * once with a freshly minted ID token. Nothing here logs or stores the key or any token.
 *
 * Older builds kept the key in localStorage ("garmin:apiKey:<uid>"). migrateLocalKey moves it to
 * the account on sign-in and deletes the local copy only once the Worker has it.
 */
import { readStorage, writeStorage } from "../../shared/storage.ts";
import { garminKeyUrl, garminProxyBase, legacyApiKeyKey, legacyTokenKey } from "./config.ts";

/** Longest key the Worker accepts. */
export const MAX_KEY_LENGTH = 512;

export type GarminErrorCode =
  | "signed_out" // no Firebase user
  | "not_configured" // no proxy URL on this site
  | "network" // the Worker couldn't be reached
  | "unauthorized" // the Worker refused the Firebase token (401 after a refresh)
  | "outdated" // the Worker predates /garmin-key
  | "rejected" // Garmin rejected the key (422)
  | "bad_key" // empty or oversized key (400)
  | "rate_limited" // 429
  | "unavailable" // the Worker has no GARMIN_KEY_SECRET / KV (503)
  | "no_garmin_key" // proxy: no key stored for this account
  | "server"; // anything else

export const OUTDATED_MESSAGE = "Garmin sync needs the latest coach server";

export class GarminAuthError extends Error {
  readonly status: number | undefined;
  readonly code: GarminErrorCode;
  constructor(message: string, status?: number, code: GarminErrorCode = "server") {
    super(message);
    this.name = "GarminAuthError";
    this.status = status;
    this.code = code;
  }
}

export type GarminKeyStatus = { connected: true; last4: string; savedAt: number | null } | { connected: false };

/** The proxy base or a friendly error when the app has no proxy configured. */
export function requireProxy(): string {
  const base = garminProxyBase();
  if (!base) throw new GarminAuthError("Garmin sync isn't configured on this site (no Garmin proxy URL).", undefined, "not_configured");
  return base;
}

function requireKeyUrl(): string {
  requireProxy();
  const url = garminKeyUrl();
  if (!url) throw new GarminAuthError("Garmin sync isn't configured on this site (no Garmin proxy URL).", undefined, "not_configured");
  return url;
}

/** Masked form of the key's last 4 characters for display, e.g. "••••••••3f9a". */
export function maskApiKey(last4: string | null | undefined): string {
  if (!last4) return "";
  return `${"•".repeat(8)}${last4.slice(-4)}`;
}

// ─── Firebase ID token ──────────────────────────────────────────────────────

/** Returns the signed-in user's Firebase ID token (null when signed out). */
export type IdTokenProvider = (forceRefresh: boolean) => Promise<string | null>;
let idTokenProvider: IdTokenProvider | null = null;

/** Wired by the training module to the account service; tests pass a stub. */
export function setIdTokenProvider(provider: IdTokenProvider | null): void {
  idTokenProvider = provider;
}

async function idToken(forceRefresh: boolean): Promise<string> {
  let token: string | null = null;
  try {
    token = idTokenProvider ? await idTokenProvider(forceRefresh) : null;
  } catch {
    throw new GarminAuthError("Couldn't check your sign-in. Try again.", undefined, "network");
  }
  if (!token) throw new GarminAuthError("Sign in to use Garmin.", undefined, "signed_out");
  return token;
}

/**
 * fetch() with `Authorization: Firebase <ID token>`. When the Worker refuses the ID token (401
 * {error:"invalid_token"}) it mints a fresh ID token and retries once. Any other 401 (on the
 * proxy, Garmin refusing the Worker's freshly minted Garmin token) is returned as is: a new ID
 * token can't fix it, and a retry would only spend the rate limit.
 * Throws GarminAuthError("network") when the Worker can't be reached.
 */
export async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = async (forceRefresh: boolean): Promise<Response> => {
    const token = await idToken(forceRefresh);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Firebase ${token}`);
    try {
      return await fetch(url, { ...init, headers });
    } catch {
      throw new GarminAuthError("Could not reach the coach server. Check your connection.", undefined, "network");
    }
  };
  const first = await send(false);
  if (!(await isIdTokenRefused(first))) return first;
  return send(true);
}

/** Did the Worker refuse the Firebase ID token (401 {error:"invalid_token"})? */
export async function isIdTokenRefused(resp: Response): Promise<boolean> {
  if (resp.status !== 401) return false;
  const body = await readJsonObject(resp.clone());
  return body?.error === "invalid_token";
}

/** The body as a JSON object, or null when it's empty or not JSON. */
export async function readJsonObject(resp: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await resp.text();
    const v: unknown = text ? JSON.parse(text) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * An older Worker has no /garmin-key route. Its plain 404 carries no CORS headers, so a browser
 * sees a network error instead. Tell that apart from being offline by checking whether the same
 * Worker answers a cheap request that does carry CORS headers and no credentials: /races (every
 * coach Worker version has it, including those from before the Garmin proxy), then bare /garmin.
 */
async function workerReachable(keyUrl: string): Promise<boolean> {
  const origin = new URL(keyUrl).origin;
  for (const path of ["/races", "/garmin"]) {
    try {
      await fetch(`${origin}${path}`, { method: "GET" });
      return true;
    } catch {
      // try the next one
    }
  }
  return false;
}

const outdated = () => new GarminAuthError(OUTDATED_MESSAGE, 404, "outdated");

// ─── /garmin-key ────────────────────────────────────────────────────────────

function toStatus(body: Record<string, unknown>): GarminKeyStatus {
  if (body.connected !== true) return { connected: false };
  const last4 = typeof body.last4 === "string" ? body.last4.slice(-4) : "";
  const savedAt = typeof body.savedAt === "number" && Number.isFinite(body.savedAt) ? body.savedAt : null;
  return { connected: true, last4, savedAt };
}

async function keyRequest(method: "GET" | "PUT" | "DELETE", body?: { apiKey: string }): Promise<GarminKeyStatus> {
  const url = requireKeyUrl();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  let resp: Response;
  try {
    resp = await authedFetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch (e) {
    if (e instanceof GarminAuthError && e.code === "network" && (await workerReachable(url))) throw outdated();
    throw e;
  }
  const json = await readJsonObject(resp);
  if (resp.ok) {
    if (json && typeof json.connected === "boolean") return toStatus(json);
    throw new GarminAuthError("The coach server sent an unexpected reply.", resp.status, "server");
  }
  // The server's own error text is never shown: it never contains the key, but keep it that way.
  switch (resp.status) {
    case 404:
      // A current Worker always answers /garmin-key with JSON; a plain 404 means an older one.
      throw json && typeof json.error === "string"
        ? new GarminAuthError("The coach server couldn't find your Garmin key.", 404, "server")
        : outdated();
    case 401:
      throw new GarminAuthError("Your sign-in has expired. Sign out and in again to use Garmin.", 401, "unauthorized");
    case 422:
      throw new GarminAuthError(
        "Garmin rejected this API key. It may be expired or deleted — create a new one in Garmin Connect.",
        422,
        "rejected",
      );
    case 400:
      throw new GarminAuthError("That doesn't look like a Garmin Personal API key.", 400, "bad_key");
    case 429:
      throw new GarminAuthError("Too many Garmin requests. Try again in a minute.", 429, "rate_limited");
    case 503:
      throw new GarminAuthError("Garmin sync isn't set up on the coach server yet.", 503, "unavailable");
    default:
      throw new GarminAuthError(`The coach server couldn't handle the Garmin key (${resp.status}).`, resp.status, "server");
  }
}

/** Is a Garmin key saved on the signed-in account? */
export function fetchKeyStatus(): Promise<GarminKeyStatus> {
  return keyRequest("GET");
}

/** Check the key with Garmin (on the Worker), then save it, encrypted, to the account. */
export async function saveKeyToAccount(apiKey: string): Promise<GarminKeyStatus> {
  const key = apiKey.trim();
  if (!key) throw new GarminAuthError("Paste your Garmin Personal API key first.", undefined, "bad_key");
  if (key.length > MAX_KEY_LENGTH) throw new GarminAuthError("That doesn't look like a Garmin Personal API key.", undefined, "bad_key");
  return keyRequest("PUT", { apiKey: key });
}

/** Remove the key (and the Worker's cached Garmin token) from the account. */
export function removeKeyFromAccount(): Promise<GarminKeyStatus> {
  return keyRequest("DELETE");
}

// ─── Migration from browser-held keys ───────────────────────────────────────

/** Delete an older build's local key and token for this account. */
export function clearLegacyCredentials(uid: string): void {
  writeStorage(legacyApiKeyKey(uid), null);
  writeStorage(legacyTokenKey(uid), null);
}

/**
 * Run on sign-in. Returns the account's key status. If this browser still holds a key from an
 * older build: when the account already has one, the local copy is just deleted; otherwise it is
 * uploaded, and deleted only after the Worker accepts it (2xx). A failed upload keeps the local
 * copy for the next sign-in. Throws only when the status itself can't be read.
 */
export async function migrateLocalKey(uid: string): Promise<GarminKeyStatus> {
  const status = await fetchKeyStatus();
  const localKey = readStorage(legacyApiKeyKey(uid))?.trim() ?? "";
  if (!localKey) {
    writeStorage(legacyTokenKey(uid), null);
    return status;
  }
  if (status.connected) {
    clearLegacyCredentials(uid);
    return status;
  }
  try {
    const saved = await saveKeyToAccount(localKey);
    clearLegacyCredentials(uid);
    return saved;
  } catch {
    return status;
  }
}
