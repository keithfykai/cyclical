// Garmin connection and sync: port of run_bro src/stores/garminStore.ts (MobX) to a small module
// store. Writes the shared `store.garmin` slice (connected, syncing, lastSync, error, readiness,
// wellness, activities rollup) and keeps the full activity list, HR zones and Garmin profile bits
// in module state (persisted to localStorage, never Firestore).
//
// Differences from run_bro:
//  - Garmin is a signed-in feature. The Personal API key is saved once per account, encrypted on the
//    coach Worker (/garmin-key), so every device the user signs in on can sync; this browser holds
//    neither the key nor the Garmin token. The synced data still stays in each browser.
//  - FIT enrichment covers rides as well as runs, and the details go to IndexedDB, not Firestore.
//  - Also fetches HR zones and the profile's birth date (for live HR zones).
import { getAppState, getService, updateSlice } from "../../app/store.ts";
import type { DailyWellness, GarminState } from "../../app/types.ts";
import { readJson, readStorage, writeStorage } from "../../shared/storage.ts";
import { GARMIN_KEYS, garminProxyBase, garminScope, setGarminScope } from "../../services/garmin/config.ts";
import {
  clearLegacyCredentials, GarminAuthError, maskApiKey, migrateLocalKey, removeKeyFromAccount, saveKeyToAccount, setIdTokenProvider,
} from "../../services/garmin/garminAuth.ts";
import type { GarminKeyStatus } from "../../services/garmin/garminAuth.ts";
import {
  fetchAllActivities, fetchBodyBattery, fetchDailySummaries, fetchDailyVo2Max, fetchHeartRateZones,
  fetchHrvSummaries, fetchProfileSettings, fetchSleepSummaries, fetchDailyStress, fetchDailySteps, fetchDailyHeartRate, isoDate,
} from "../../services/garmin/garminApi.ts";
import {
  mapBodyBattery, mapDailyHeartRate, mapDailySummaries, mapDailyStress, mapDailySteps, mapDisplayName, mapGarminActivity, mapHrv, mapHrZones, mapProfileAge,
  mapSleep, mapVo2, mergeWellness,
} from "../../services/garmin/garminMapper.ts";
import type { GarminZoneSet } from "../../services/garmin/garminMapper.ts";
import { GarminApiError, isNoGarminKey } from "../../services/garmin/garminApi.ts";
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
  /** Removing the key from the account is in progress. */
  removing: boolean;
  /** The coach Worker predates /garmin-key: Garmin can't sync until it's redeployed. */
  serverOutdated: boolean;
}

let data: TrainingData = {
  activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", connecting: false, progress: 0,
  configured: false, detailIds: [], detailsPending: 0, removing: false, serverOutdated: false,
};

// Garmin requests authenticate with the signed-in user's Firebase ID token.
setIdTokenProvider((forceRefresh) => getService("account")?.getIdToken?.(forceRefresh) ?? Promise.resolve(null));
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
  confirmedScope = null;
  syncing = false;
  generation++;
  setData({ activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", connecting: false, progress: 0, detailIds: [], detailsPending: 0, removing: false, serverOutdated: false });
  setGarmin({ connected: false, syncing: false, lastSync: null, error: null, readiness: null, wellness: [], activities: null });
  if (uid) {
    initGarmin();
    // Confirm the cached status with the Worker (moving an older build's local key to the account
    // first), then sync if the data is stale.
    void refreshGarminStatus().then((ok) => { if (ok && garminScope() === uid) return syncIfStale(); });
  }
}

/** Bumped whenever this browser's Garmin data is reset, so an in-flight sync drops its results. */
let generation = 0;

interface CachedStatus { connected?: boolean; last4?: string }

/** Record the account's key status: cached for the next first paint, and shown. */
function applyStatus(status: GarminKeyStatus): void {
  writeStorage(GARMIN_KEYS.status, JSON.stringify(status.connected ? { connected: true, last4: status.last4 } : { connected: false }));
  setData({ maskedKey: status.connected ? maskApiKey(status.last4) : "", serverOutdated: false });
  setGarmin({ connected: status.connected });
}

/**
 * Ask the Worker whether the signed-in account has a Garmin key, migrating a key an older build
 * left in this browser. Resolves true when the status is known. If the key was removed elsewhere,
 * this browser's synced Garmin data is cleared too.
 */
export async function refreshGarminStatus(): Promise<boolean> {
  const scope = garminScope();
  if (!scope || !garminProxyBase()) return false;
  const wasConnected = getAppState().garmin.connected;
  try {
    const status = await migrateLocalKey(scope);
    if (garminScope() !== scope) return false;
    if (!status.connected && wasConnected) clearSyncedData();
    applyStatus(status);
    confirmedScope = scope;
    return true;
  } catch (e) {
    if (garminScope() !== scope) return false;
    if (e instanceof GarminAuthError && e.code === "outdated") {
      setData({ serverOutdated: true });
      setGarmin({ connected: false });
    }
    // Offline or a server error: keep the cached status and try again next time.
    return false;
  }
}

/**
 * The account whose stored-key support the Worker has confirmed in this page session. Garmin
 * requests carry the Firebase ID token; an older Worker would pass that header straight on to
 * Garmin, so nothing is sent through /garmin until /garmin-key has answered for this account.
 */
let confirmedScope: string | null = null;

/** Restore persisted state into the store. Safe to call more than once. No-op when signed out. */
export function initGarmin(): void {
  if (restored || !garminScope()) return;
  restored = true;
  const cached = readJson<CachedStatus>(GARMIN_KEYS.status);
  const connected = cached?.connected === true;
  const wellness = readJson<DailyWellness[]>(GARMIN_KEYS.wellness) ?? [];
  const activities = readJson<TrainingActivity[]>(GARMIN_KEYS.activities) ?? [];
  const lastSync = Number(readStorage(GARMIN_KEYS.lastSync)) || null;
  const prof = readJson<{ age?: number }>(GARMIN_KEYS.profile);
  setData({
    activities: Array.isArray(activities) ? activities : [],
    zones: readJson<GarminZoneSet[]>(GARMIN_KEYS.hrZones) ?? [],
    garminAge: prof?.age ?? null,
    athleteName: readStorage(GARMIN_KEYS.athlete) || null,
    maskedKey: connected ? maskApiKey(cached?.last4) : "",
    configured: !!garminProxyBase(),
  });
  void storedDetailIds().then((ids) => setData({ detailIds: [...ids] }));
  setGarmin({
    connected,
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

/**
 * Save the API key the user pasted to the account (the Worker checks it with Garmin first, so a bad
 * key is never saved), then run a full sync.
 */
export async function connectGarmin(apiKey: string): Promise<boolean> {
  const scope = garminScope();
  if (!scope) {
    setGarmin({ error: "Sign in to connect Garmin." });
    return false;
  }
  setData({ connecting: true });
  setGarmin({ error: null });
  try {
    const status = await saveKeyToAccount(apiKey);
    if (garminScope() !== scope) return false;
    clearLegacyCredentials(scope);
    applyStatus(status);
    confirmedScope = scope; // the Worker just stored the key, so it supports stored keys
    let name = "";
    try {
      const settings = await fetchProfileSettings();
      if (garminScope() !== scope) return false;
      name = mapDisplayName(settings);
      const age = mapProfileAge(settings);
      writeStorage(GARMIN_KEYS.profile, JSON.stringify(age ? { age } : {}));
      setData({ garminAge: age ?? null });
    } catch {
      // Name and age are optional; ignore.
    }
    if (garminScope() !== scope) return false;
    writeStorage(GARMIN_KEYS.athlete, name);
    setData({ connecting: false, athleteName: name || null });
    await syncGarmin({ forceFullSync: true });
    return true;
  } catch (e) {
    if (garminScope() !== scope) return false;
    setData({ connecting: false, ...(e instanceof GarminAuthError && e.code === "outdated" ? { serverOutdated: true } : {}) });
    setGarmin({ error: errMsg(e, "Could not connect to Garmin.") });
    return false;
  }
}

let syncing = false;

/** Thrown when the signed-in account changes during a sync, so nothing lands in the wrong account. */
class AccountChanged extends Error {}
function guardScope(scope: string | null): () => void {
  const gen = generation;
  return () => { if (garminScope() !== scope || generation !== gen) throw new AccountChanged(); };
}

/** Pull activities + wellness (and HR zones) from Garmin and merge them into local state. */
export async function syncGarmin(options: { forceFullSync?: boolean } = {}): Promise<void> {
  if (!garminScope() || !getAppState().garmin.connected || syncing) return;
  // Only talk to /garmin once this Worker has confirmed it stores keys (see confirmedScope).
  if (confirmedScope !== garminScope()) {
    if (!(await refreshGarminStatus())) return;
    if (!getAppState().garmin.connected) return;
  }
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
    const all = [...merged.values()].filter((a) => a.startTime >= cutoff).sort((a, b) => b.startTime - a.startTime);
    // An Intervals.icu copy of a workout Garmin has too is dropped, so nothing counts twice.
    const fam = (t: string) => (t === "trail_running" ? "running" : t);
    const activities = all.filter((a) => a.source !== "intervals" || !all.some((g) => g.source === "garmin" && fam(g.type) === fam(a.type) && Math.abs(g.startTime - a.startTime) < 3 * 60_000));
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
    guard(); // the account may have changed, or the key been removed, while the optional steps ran
    writeStorage(GARMIN_KEYS.lastSync, String(now));
    writeStorage(GARMIN_KEYS.cursor, String(latestStart));
    setData({ progress: incoming.length });
    setGarmin({ syncing: false, lastSync: now, error: wellnessError });
  } catch (e) {
    if (e instanceof AccountChanged) return; // setGarminAccount or a disconnect already reset the state
    if (isNoGarminKey(e)) {
      // The key was removed from the account (on another device): not connected any more.
      clearSyncedData();
      applyStatus({ connected: false });
      return;
    }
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
  let merged = mergeWellness(...results.flat());
  // Resting heart rate: when the summaries didn't carry it for a recent day, ask that day's heart
  // rate (one call a day, the last 7 days only).
  const recent = Array.from({ length: 7 }, (_, i) => isoDate(new Date(end.getTime() - i * DAY_MS)));
  const missing = recent.filter((d) => !merged.some((w) => w.date === d && w.restingHeartRate));
  if (missing.length) {
    const extra = await Promise.all(missing.map(async (d) => mapDailyHeartRate(await settle(fetchDailyHeartRate(d)), d)));
    guard();
    merged = mergeWellness(merged, ...extra);
  }
  if (!merged.length) return;
  // Keep previously-synced days that weren't re-fetched.
  const combined = trimCurves(mergeWellness(getAppState().garmin.wellness.map((w) => ({ ...w })), merged).slice(-WELLNESS_DAYS));
  writeStorage(GARMIN_KEYS.wellness, JSON.stringify(combined));
  setGarmin({ wellness: combined, readiness: readinessFromWellness(combined) });
}

/**
 * Add another source's workouts and health days (Intervals.icu) to this browser's data. Its
 * workouts replace its own earlier copies and skip any Garmin already has (same sport, starting
 * within 3 minutes); its health days only fill fields Garmin didn't give.
 */
export function mergeDeviceData(source: "intervals", incoming: TrainingActivity[], wellness: DailyWellness[], now = Date.now()): void {
  if (!garminScope()) return;
  const family = (t: string) => (t === "trail_running" ? "running" : t);
  const others = data.activities.filter((a) => a.source !== source);
  const fresh = incoming.filter((a) => !others.some((o) => family(o.type) === family(a.type) && Math.abs(o.startTime - a.startTime) < 3 * 60_000));
  const ids = new Set(fresh.map((a) => a.id));
  const keep = data.activities.filter((a) => a.source !== source || !ids.has(a.id));
  const cutoff = now - FULL_SYNC_DAYS * DAY_MS;
  const activities = [...keep, ...fresh].filter((a) => a.startTime >= cutoff).sort((a, b) => b.startTime - a.startTime);
  writeStorage(GARMIN_KEYS.activities, JSON.stringify(activities));
  setData({ activities });
  const combined = trimCurves(mergeWellness(wellness, getAppState().garmin.wellness.map((w) => ({ ...w }))).slice(-WELLNESS_DAYS));
  writeStorage(GARMIN_KEYS.wellness, JSON.stringify(combined));
  setGarmin({ activities: activities.length ? activityRollup(activities, now) : null, wellness: combined, readiness: combined.length ? readinessFromWellness(combined) : null });
}

/** Remove another source's workouts (it was disconnected). */
export function dropDeviceData(source: "intervals"): void {
  if (!garminScope()) return;
  const activities = data.activities.filter((a) => a.source !== source);
  writeStorage(GARMIN_KEYS.activities, JSON.stringify(activities));
  setData({ activities });
  setGarmin({ activities: activities.length ? activityRollup(activities) : null });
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

/** Delete everything synced from Garmin into this browser for the current account. */
function clearSyncedData(): void {
  const scope = garminScope();
  if (!scope) return;
  generation++; // an in-flight sync drops its results
  clearLegacyCredentials(scope);
  for (const k of [GARMIN_KEYS.status, GARMIN_KEYS.lastSync, GARMIN_KEYS.cursor, GARMIN_KEYS.athlete, GARMIN_KEYS.wellness, GARMIN_KEYS.activities, GARMIN_KEYS.hrZones, GARMIN_KEYS.profile]) {
    writeStorage(k, null);
  }
  void clearActivityDetails();
  setData({ activities: [], zones: [], garminAge: null, athleteName: null, maskedKey: "", progress: 0, connecting: false, detailIds: [], detailsPending: 0 });
  setGarmin({ connected: false, syncing: false, lastSync: null, error: null, readiness: null, wellness: [], activities: null });
}

/**
 * Remove the key from the account (Garmin sync stops on every device), then delete what was synced
 * into this browser. On failure nothing local changes and the error is shown.
 */
export async function disconnectGarmin(): Promise<boolean> {
  const scope = garminScope();
  if (!scope || data.removing) return false;
  setData({ removing: true });
  setGarmin({ error: null });
  try {
    const status = await removeKeyFromAccount();
    if (garminScope() !== scope) return false;
    clearSyncedData();
    applyStatus(status.connected ? { connected: false } : status);
    setData({ removing: false });
    return true;
  } catch (e) {
    if (garminScope() !== scope) return false;
    setData({ removing: false, ...(e instanceof GarminAuthError && e.code === "outdated" ? { serverOutdated: true } : {}) });
    setGarmin({ error: errMsg(e, "Could not remove your Garmin key.") });
    return false;
  }
}

/** "Dec 6, 7:01 AM" or "Never" (run_bro lastSyncLabel). */
export function lastSyncLabel(lastSync: number | null): string {
  if (!lastSync) return "Never";
  return new Date(lastSync).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
