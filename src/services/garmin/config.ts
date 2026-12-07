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

/** localStorage keys (listed in src/shared/storage.ts). The API key stays in this browser only. */
export const GARMIN_KEYS = {
  apiKey: STORAGE_KEYS.garminApiKey,
  token: STORAGE_KEYS.garminToken,
  wellness: STORAGE_KEYS.garminWellness,
  activities: STORAGE_KEYS.garminActivities,
  lastSync: STORAGE_KEYS.garminLastSync,
  cursor: STORAGE_KEYS.garminCursor,
  athlete: STORAGE_KEYS.garminAthlete,
  hrZones: STORAGE_KEYS.garminHrZones,
  profile: STORAGE_KEYS.garminProfile,
} as const;
