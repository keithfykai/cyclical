// Garmin connection and sync: port of run_bro src/stores/garminStore.ts (MobX) to a small module
// store. Writes the shared `store.garmin` slice (connected, syncing, lastSync, error, readiness,
// wellness, activities rollup) and keeps the full activity list, HR zones and Garmin profile bits
// in module state (persisted to localStorage, never Firestore).
//
// Differences from run_bro:
//  - No sign-in requirement (run_bro needed Firestore for activities; here they stay in this browser).
//  - FIT enrichment covers rides as well as runs, and the details go to IndexedDB, not Firestore.
//  - Also fetches HR zones and the profile's birth date (for live HR zones).
import { getAppState, updateSlice } from "../../app/store.ts";
import type { DailyWellness, GarminState } from "../../app/types.ts";
import { readJson, readStorage, writeStorage } from "../../shared/storage.ts";
import { GARMIN_KEYS, garminProxyBase, garminScope, setGarminScope } from "../../services/garmin/config.ts";
import { clearGarminCredentials, loadApiKey, maskApiKey, saveApiKey, verifyApiKey } from "../../services/garmin/garminAuth.ts";
import {
  fetchAllActivities, fetchBodyBattery, fetchDailySummaries, fetchDailyVo2Max, fetchHeartRateZones,
  fetchHrvSummaries, fetchProfileSettings, fetchSleepSummaries, fetchDailyStress, fetchDailySteps, isoDate,
} from "../../services/garmin/garminApi.ts";
import {
  mapBodyBattery, mapDailySummaries, mapDailyStress, mapDailySteps, mapDisplayName, mapGarminActivity, mapHrv, mapHrZones, mapProfileAge,
  mapSleep, mapVo2, mergeWellness,
} from "../../services/garmin/garminMapper.ts";
import type { GarminZoneSet } from "../../services/garmin/garminMapper.ts";
import { GarminApiError } from "../../services/garmin/garminApi.ts";
import {
  clearActivityDetails, fetchActivityDetails, putActivityDetails, storedDetailIds,
} from "../../services/garmin/activityDetails.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { activityRollup, DAY_MS } from "./analytics.ts";
import { readinessFromWellness } from "./readiness.ts";

/** How far back the first sync reaches. */
const FULL_SYNC_DAYS = 365 * 2;
/** Re-pull a couple of days on incremental syncs to catch late uploads/edits. */
const CURSOR_OVERLAP_DAYS = 2;
/** Wellness history kept and charted. Garmin caps sleep/body-battery ranges at 31 days a call. */
const WELLNESS_DAYS = 90;
const WELLNESS_CHUNK_DAYS = 28;
/** FIT enrichment (splits + GPS track): recent outdoor runs and rides only, newest first. */
const DETAIL_LOOKBACK_DAYS = 90;
const MAX_DETAILS_PER_SYNC = 20;
const DETAIL_CONCURRENCY = 3;
const DETAIL_TYPES = new Set(["running", "trail_running", "cycling"]);
/** Auto-sync when the page opens and the last sync is older than this. */
export const STALE_AFTER_MS = 15 * 60 * 1000;

// ─── Module state (non-shared detail) ───────────────────────────────────────

export interface TrainingData {
  activities: TrainingActivity[];
  zones: GarminZoneSet[];
  /** Age from Garmin's profile (birth date), for 220 − age. */
  garminAge: number | null;
  athleteName: string | null;
  maskedKey: string;
  connecting: boolean;
  progress: number;
  configured: boolean;
  /** Activity ids with splits + a GPS track stored in IndexedDB. */
  detailIds: string[];
  /** Activity files still downloading in the current sync (0 when idle). */
  detailsPending: number;
}

let data: TrainingData = {
  activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", connecting: false, progress: 0,
  configured: false, detailIds: [], detailsPending: 0,
};
const listeners = new Set<() => void>();

export function getTrainingData(): TrainingData { return data; }
export function subscribeTrainingData(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
function setData(patch: Partial<TrainingData>) {
  data = { ...data, ...patch };
  for (const l of [...listeners]) l();
}
function setGarmin(patch: Partial<GarminState>) {
  updateSlice("garmin", patch);
}

// ─── Restore ────────────────────────────────────────────────────────────────

let restored = false;

/**
 * Garmin belongs to the signed-in account. Called when the account changes (sign in, sign out,
 * switch): points storage at that account's keys and reloads, or hides everything when signed out.
 * Nothing is deleted on sign-out.
 */
export function setGarminAccount(uid: string | null): void {
  if (uid === garminScope() && restored) return;
  setGarminScope(uid);
  restored = false;
  syncing = false;
  setData({ activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", connecting: false, progress: 0, detailIds: [], detailsPending: 0 });
  setGarmin({ connected: false, syncing: false, lastSync: null, error: null, readiness: null, wellness: [], activities: null });
  if (uid) {
    initGarmin();
    void syncIfStale();
  }
}

/** Restore persisted state into the store. Safe to call more than once. No-op when signed out. */
export function initGarmin(): void {
  if (restored || !garminScope()) return;
  restored = true;
  const key = loadApiKey();
  const wellness = readJson<DailyWellness[]>(GARMIN_KEYS.wellness) ?? [];
  const activities = readJson<TrainingActivity[]>(GARMIN_KEYS.activities) ?? [];
  const lastSync = Number(readStorage(GARMIN_KEYS.lastSync)) || null;
  const prof = readJson<{ age?: number }>(GARMIN_KEYS.profile);
  setData({
    activities: Array.isArray(activities) ? activities : [],
    zones: readJson<GarminZoneSet[]>(GARMIN_KEYS.hrZones) ?? [],
    garminAge: prof?.age ?? null,
    athleteName: readStorage(GARMIN_KEYS.athlete) || null,
    maskedKey: maskApiKey(key),
    configured: !!garminProxyBase(),
  });
  void storedDetailIds().then((ids) => setData({ detailIds: [...ids] }));
  setGarmin({
    connected: !!key,
    lastSync,
    wellness: Array.isArray(wellness) ? wellness : [],
    readiness: wellness.length ? readinessFromWellness(wellness) : null,
    activities: activities.length ? activityRollup(activities) : null,
  });
}

export function isStale(): boolean {
  const last = getAppState().garmin.lastSync;
  return !last || Date.now() - last > STALE_AFTER_MS;
}

// ─── Connect / sync / disconnect ────────────────────────────────────────────

const errMsg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Save the API key the user pasted, verify it with Garmin, then run a full sync. */
export async function connectGarmin(apiKey: string): Promise<boolean> {
  if (!garminScope()) {
    setGarmin({ error: "Sign in to connect Garmin." });
    return false;
  }
  setData({ connecting: true });
  setGarmin({ error: null });
  try {
    // Exchange first so a bad key is never saved; the token it mints is cached.
    await verifyApiKey(apiKey);
    saveApiKey(apiKey, { keepToken: true });
    let name = "";
    try {
      const settings = await fetchProfileSettings();
      name = mapDisplayName(settings);
      const age = mapProfileAge(settings);
      writeStorage(GARMIN_KEYS.profile, JSON.stringify(age ? { age } : {}));
      setData({ garminAge: age ?? null });
    } catch {
      // Name and age are optional; ignore.
    }
    writeStorage(GARMIN_KEYS.athlete, name);
    setData({ connecting: false, athleteName: name || null, maskedKey: maskApiKey(apiKey.trim()) });
    setGarmin({ connected: true });
    await syncGarmin({ forceFullSync: true });
    return true;
  } catch (e) {
    setData({ connecting: false });
    setGarmin({ error: errMsg(e, "Could not connect to Garmin.") });
    return false;
  }
}

let syncing = false;

/** Thrown when the signed-in account changes during a sync, so nothing lands in the wrong account. */
class AccountChanged extends Error {}
function guardScope(scope: string | null): () => void {
  return () => { if (garminScope() !== scope) throw new AccountChanged(); };
}

/** Pull activities + wellness (and HR zones) from Garmin and merge them into local state. */
export async function syncGarmin(options: { forceFullSync?: boolean } = {}): Promise<void> {
  if (!garminScope() || !getAppState().garmin.connected || syncing) return;
  const scope = garminScope();
  const guard = guardScope(scope);
  syncing = true;
  setData({ progress: 0 });
  setGarmin({ syncing: true, error: null });
  try {
    const now = Date.now();
    const cursor = Number(readStorage(GARMIN_KEYS.cursor)) || null;
    const fromMs = !options.forceFullSync && cursor ? cursor - CURSOR_OVERLAP_DAYS * DAY_MS : now - FULL_SYNC_DAYS * DAY_MS;

    const raw = await fetchAllActivities({
      startDate: isoDate(new Date(fromMs)),
      endDate: isoDate(new Date(now)),
      onProgress: (n) => { if (garminScope() === scope) setData({ progress: n }); },
    });
    guard();
    const incoming = raw.map(mapGarminActivity);
    const merged = new Map(data.activities.map((a) => [a.id, a]));
    for (const a of incoming) merged.set(a.id, a);
    const cutoff = now - FULL_SYNC_DAYS * DAY_MS;
    const activities = [...merged.values()].filter((a) => a.startTime >= cutoff).sort((a, b) => b.startTime - a.startTime);
    writeStorage(GARMIN_KEYS.activities, JSON.stringify(activities));
    setData({ activities });
    setGarmin({ activities: activityRollup(activities, now) });

    // Wellness failures shouldn't fail the activity sync.
    let wellnessError: string | null = null;
    await syncWellness(guard).catch((e: unknown) => {
      if (e instanceof AccountChanged) throw e;
      wellnessError = `Activities synced, but health data failed: ${errMsg(e, String(e))}`;
    });
    // Splits + GPS tracks from the original files. Failures never fail the sync.
    await enrichDetails(activities, now, guard).catch((e: unknown) => { if (e instanceof AccountChanged) throw e; });

    // HR zones are optional (fallback: profile max HR or 220 − age).
    try {
      const zones = mapHrZones(await fetchHeartRateZones());
      guard();
      if (zones.length) {
        writeStorage(GARMIN_KEYS.hrZones, JSON.stringify(zones));
        setData({ zones });
      }
    } catch (e) { if (e instanceof AccountChanged) throw e; /* else keep the previous zones */ }

    const latestStart = activities.reduce((max, a) => (a.startTime > max ? a.startTime : max), cursor ?? 0);
    writeStorage(GARMIN_KEYS.lastSync, String(now));
    writeStorage(GARMIN_KEYS.cursor, String(latestStart));
    setData({ progress: incoming.length });
    setGarmin({ syncing: false, lastSync: now, error: wellnessError });
  } catch (e) {
    if (e instanceof AccountChanged) return; // setGarminAccount already reset the state
    setGarmin({ syncing: false, error: errMsg(e, "Garmin sync failed.") });
  } finally {
    if (garminScope() === scope) syncing = false;
  }
}

/** Sync only if the last sync is older than STALE_AFTER_MS (used when the page opens). */
export async function syncIfStale(): Promise<void> {
  initGarmin();
  if (getAppState().garmin.connected && isStale()) await syncGarmin();
}

/** Activities that should get splits + a GPS track and don't have them yet, newest first. */
export function detailCandidates(activities: TrainingActivity[], stored: Set<string>, now: number): TrainingActivity[] {
  const cutoff = now - DETAIL_LOOKBACK_DAYS * DAY_MS;
  return activities
    .filter((a) => a.garminId && DETAIL_TYPES.has(a.type) && !a.isIndoor && a.distance > 0 && a.startTime >= cutoff && !stored.has(a.id))
    .sort((a, b) => b.startTime - a.startTime)
    .slice(0, MAX_DETAILS_PER_SYNC);
}

async function enrichDetails(activities: TrainingActivity[], now: number, guard: () => void): Promise<void> {
  const stored = await storedDetailIds();
  guard();
  const queue = detailCandidates(activities, stored, now);
  if (!queue.length) {
    setData({ detailIds: [...stored] });
    return;
  }
  setData({ detailsPending: queue.length });
  let rateLimited = false;
  const worker = async () => {
    while (queue.length && !rateLimited) {
      const a = queue.shift()!;
      try {
        const details = await fetchActivityDetails(a.id, a.garminId!);
        guard();
        if (await putActivityDetails(details)) {
          stored.add(a.id);
          setData({ detailIds: [...stored] });
        }
      } catch (e) {
        if (e instanceof AccountChanged) throw e;
        // One bad file never stops the others; a rate limit stops this round.
        if (e instanceof GarminApiError && e.status === 429) rateLimited = true;
      } finally {
        setData({ detailsPending: Math.max(0, data.detailsPending - 1) });
      }
    }
  };
  await Promise.all(Array.from({ length: DETAIL_CONCURRENCY }, worker));
  setData({ detailsPending: 0 });
}

async function syncWellness(guard: () => void): Promise<void> {
  const end = new Date();
  const chunks: [string, string][] = [];
  for (let back = 0; back < WELLNESS_DAYS; back += WELLNESS_CHUNK_DAYS) {
    const e = new Date(end.getTime() - back * DAY_MS);
    const s = new Date(end.getTime() - Math.min(back + WELLNESS_CHUNK_DAYS - 1, WELLNESS_DAYS - 1) * DAY_MS);
    chunks.push([isoDate(s), isoDate(e)]);
  }

  const settle = async <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const results = await Promise.all(
    chunks.map(async ([s, e]) => {
      const [vo2, hrv, sleep, bb, daily, stress, steps] = await Promise.all([
        settle(fetchDailyVo2Max(s, e)),
        settle(fetchHrvSummaries(s, e)),
        settle(fetchSleepSummaries(s, e)),
        settle(fetchBodyBattery(s, e)),
        settle(fetchDailySummaries(s, e)),
        settle(fetchDailyStress(s, e)),
        settle(fetchDailySteps(s, e)),
      ]);
      return [mapDailySummaries(daily), mapDailySteps(steps), mapDailyStress(stress), mapVo2(vo2), mapHrv(hrv), mapSleep(sleep), mapBodyBattery(bb)];
    }),
  );

  guard();
  const merged = mergeWellness(...results.flat());
  if (!merged.length) return;
  // Keep previously-synced days that weren't re-fetched.
  const combined = trimCurves(mergeWellness(getAppState().garmin.wellness.map((w) => ({ ...w })), merged).slice(-WELLNESS_DAYS));
  writeStorage(GARMIN_KEYS.wellness, JSON.stringify(combined));
  setGarmin({ wellness: combined, readiness: readinessFromWellness(combined) });
}

/** Keep Body Battery curves only for the latest few days, so localStorage stays small. */
const CURVE_DAYS = 3;
export function trimCurves(days: DailyWellness[]): DailyWellness[] {
  return days.map((d, i) => {
    if (i >= days.length - CURVE_DAYS || !d.bodyBatteryCurve) return d;
    const { bodyBatteryCurve: _drop, ...rest } = d;
    return rest;
  });
}

/** Forget the key and everything synced from Garmin in this browser. */
export function disconnectGarmin(): void {
  clearGarminCredentials();
  for (const k of [GARMIN_KEYS.lastSync, GARMIN_KEYS.cursor, GARMIN_KEYS.athlete, GARMIN_KEYS.wellness, GARMIN_KEYS.activities, GARMIN_KEYS.hrZones, GARMIN_KEYS.profile]) {
    writeStorage(k, null);
  }
  void clearActivityDetails();
  setData({ activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", progress: 0, connecting: false, detailIds: [], detailsPending: 0 });
  setGarmin({ connected: false, syncing: false, lastSync: null, error: null, readiness: null, wellness: [], activities: null });
}

/** "Dec 6, 7:01 AM" or "Never" (run_bro lastSyncLabel). */
export function lastSyncLabel(lastSync: number | null): string {
  if (!lastSync) return "Never";
  return new Date(lastSync).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
