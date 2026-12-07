// Where the browser sends Garmin Personal API calls, and the localStorage keys the Garmin
// integration uses. Garmin rejects browser CORS preflights, so every call goes through the coach
// Worker's allow-listed /garmin passthrough (coach-worker/src/garmin.js).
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
 * Garmin is a signed-in feature, so everything it stores is scoped to the signed-in account: the
 * keys below end in ":<uid>". Signing out hides the data (nothing is deleted, because Garmin shows
 * a key only once); another account on the same browser never sees it. With nobody signed in the
 * keys end in ":signed-out", which nothing writes.
 */
let scopeUid: string | null = null;
export function setGarminScope(uid: string | null): void { scopeUid = uid; }
export function garminScope(): string | null { return scopeUid; }
const scoped = (k: string) => `${k}:${scopeUid ?? "signed-out"}`;

/** localStorage keys (bases listed in src/shared/storage.ts). The API key stays in this browser only. */
export const GARMIN_KEYS = {
  get apiKey() { return scoped(STORAGE_KEYS.garminApiKey); },
  get token() { return scoped(STORAGE_KEYS.garminToken); },
  get wellness() { return scoped(STORAGE_KEYS.garminWellness); },
  get activities() { return scoped(STORAGE_KEYS.garminActivities); },
  get lastSync() { return scoped(STORAGE_KEYS.garminLastSync); },
  get cursor() { return scoped(STORAGE_KEYS.garminCursor); },
  get athlete() { return scoped(STORAGE_KEYS.garminAthlete); },
  get hrZones() { return scoped(STORAGE_KEYS.garminHrZones); },
  get profile() { return scoped(STORAGE_KEYS.garminProfile); },
};
