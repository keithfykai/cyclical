// Where the browser sends Garmin Personal API calls, and the localStorage keys the Garmin
// integration uses. Garmin rejects browser CORS preflights, so every call goes through the coach
// Worker's allow-listed /garmin passthrough (coach-worker/src/garmin.js). The user's Garmin key is
// stored, encrypted, on the Worker (/garmin-key, next to /garmin); this browser never holds it.
import { CFG } from "../../config.ts";
import { STORAGE_KEYS } from "../../shared/storage.ts";

/**
 * The proxy base, without a trailing slash: VITE_GARMIN_PROXY_URL, else the coach Worker's origin
 * + "/garmin" (VITE_COACH_URL is the Worker's /chat URL). Empty when neither is configured.
 */
export function garminProxyBase(cfg: { GARMIN_PROXY_URL: string; COACH_URL: string } = CFG): string {
  if (cfg.GARMIN_PROXY_URL) return cfg.GARMIN_PROXY_URL.replace(/\/+$/, "");
  if (!cfg.COACH_URL) return "";
  try {
    return `${new URL(cfg.COACH_URL).origin}/garmin`;
  } catch {
    return "";
  }
}

/**
 * The Worker's /garmin-key endpoint, without a trailing slash: the proxy base with its trailing
 * "/garmin" swapped for "/garmin-key", else the proxy's origin + "/garmin-key". Empty when no proxy
 * is configured.
 */
export function garminKeyUrl(cfg: { GARMIN_PROXY_URL: string; COACH_URL: string } = CFG): string {
  const base = garminProxyBase(cfg);
  if (!base) return "";
  if (/\/garmin$/.test(base)) return `${base}-key`;
  try {
    return `${new URL(base).origin}/garmin-key`;
  } catch {
    return "";
  }
}

/**
 * Cached { connected, last4 } from GET /garmin-key, for a fast first paint. Not in
 * src/shared/storage.ts yet (that file isn't owned by the Garmin slice): add it there.
 */
export const GARMIN_STATUS_KEY_BASE = "garmin:keyStatus";

/**
 * Garmin is a signed-in feature, so everything it stores is scoped to the signed-in account: the
 * keys below end in ":<uid>". Signing out hides the data (nothing is deleted, because Garmin shows
 * a key only once); another account on the same browser never sees it. With nobody signed in the
 * keys end in ":signed-out", which nothing writes.
 */
let scopeUid: string | null = null;
export function setGarminScope(uid: string | null): void { scopeUid = uid; }
export function garminScope(): string | null { return scopeUid; }
const scoped = (k: string) => `${k}:${scopeUid ?? "signed-out"}`;

/**
 * localStorage keys (bases listed in src/shared/storage.ts). apiKey and token are LEGACY: older
 * builds kept the key and token in the browser. They are only read by the one-time migration to the
 * account (migrateLocalKey) and then deleted; nothing writes them any more.
 */
export const legacyApiKeyKey = (uid: string) => `${STORAGE_KEYS.garminApiKey}:${uid}`;
export const legacyTokenKey = (uid: string) => `${STORAGE_KEYS.garminToken}:${uid}`;

export const GARMIN_KEYS = {
  get status() { return scoped(GARMIN_STATUS_KEY_BASE); },
  get wellness() { return scoped(STORAGE_KEYS.garminWellness); },
  get activities() { return scoped(STORAGE_KEYS.garminActivities); },
  get lastSync() { return scoped(STORAGE_KEYS.garminLastSync); },
  get cursor() { return scoped(STORAGE_KEYS.garminCursor); },
  get athlete() { return scoped(STORAGE_KEYS.garminAthlete); },
  get hrZones() { return scoped(STORAGE_KEYS.garminHrZones); },
  get profile() { return scoped(STORAGE_KEYS.garminProfile); },
};
