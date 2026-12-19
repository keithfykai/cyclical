/**
 * Garmin Connect Personal API client (read-only, pull-only). Port of run_bro
 * src/services/garmin/garminApi.ts, calling through the coach Worker's /garmin proxy.
 *
 * Paths mirror Garmin's official client
 * (https://github.com/garmin/connect-personal-api-python, client.py). Garmin does not publish
 * response schemas for the Personal API, so the response types below list the Garmin Connect
 * fields we read and mark them optional; the mapper tolerates any of them being missing.
 *
 * Not ported (the proxy's allow-list doesn't include it): fetchActivity (/activity-service).
 *
 * Auth: the Worker holds the account's encrypted key and mints the Garmin token; this browser only
 * sends its Firebase ID token (see garminAuth.ts).
 */
import { authedFetch, GarminAuthError, isIdTokenRefused, readJsonObject, requireProxy } from "./garminAuth.ts";
import type { GarminErrorCode } from "./garminAuth.ts";

export class GarminApiError extends Error {
  readonly status: number | undefined;
  readonly code: GarminErrorCode | undefined;
  constructor(message: string, status?: number, code?: GarminErrorCode) {
    super(message);
    this.name = "GarminApiError";
    this.status = status;
    this.code = code;
  }
}

/** The account has no Garmin key on the Worker (404 {error:"no_garmin_key"}): not connected. */
export function isNoGarminKey(e: unknown): boolean {
  return e instanceof GarminApiError && e.code === "no_garmin_key";
}

type Params = Record<string, string | number | undefined>;

/** Query string with empty values dropped (same as run_bro). */
export function buildQuery(params?: Params): string {
  if (!params) return "";
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
}

/**
 * Authenticated GET through the Worker, which adds the Garmin token from the account's stored key.
 * Sends `Authorization: Firebase <ID token>` (retried once with a fresh ID token on 401). A 404
 * whose JSON says no_garmin_key means the account has no key; any other 404 is Garmin's own.
 */
async function request(path: string, options: { params?: Params; accept?: string } = {}): Promise<Response> {
  const { params, accept = "application/json" } = options;
  const query = buildQuery(params);
  let resp: Response;
  try {
    const url = `${requireProxy()}${path}${query ? `?${query}` : ""}`;
    resp = await authedFetch(url, { headers: { Accept: accept } });
  } catch (e) {
    if (e instanceof GarminAuthError) throw new GarminApiError(e.message, e.status, e.code);
    throw new GarminApiError("Could not reach Garmin. Check your connection.");
  }

  if (resp.status === 404) {
    const body = await readJsonObject(resp.clone());
    if (body?.error === "no_garmin_key") throw new GarminApiError("Garmin isn't connected to your account.", 404, "no_garmin_key");
  }
  if (resp.status === 401) {
    // The Worker's own 401 is JSON {error:"invalid_token"}; any other 401 is Garmin refusing the
    // token the Worker just minted from the saved key.
    if (await isIdTokenRefused(resp)) throw new GarminApiError("Your sign-in has expired. Sign out and in again to sync Garmin.", 401, "unauthorized");
    throw new GarminApiError("Garmin refused your saved API key. Remove it and add a new one.", 401, "rejected");
  }
  if (resp.status === 422) throw new GarminApiError("Garmin rejected your saved API key. Remove it and add a new one.", 422, "rejected");
  if (resp.status === 429) throw new GarminApiError("Garmin is rate-limiting requests. Try again in a few minutes.", 429, "rate_limited");
  if (resp.status === 503) throw new GarminApiError("Garmin sync isn't set up on the coach server yet.", 503, "unavailable");
  if (!resp.ok) throw new GarminApiError(`Garmin API ${resp.status} on ${path}`, resp.status);
  return resp;
}

async function get<T>(path: string, params?: Params): Promise<T> {
  const resp = await request(path, params ? { params } : {});
  const text = await resp.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** YYYY-MM-DD in the device's local time zone. */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ─── Activity types ─────────────────────────────────────────────────────────

export interface GarminActivitySummary {
  activityId: number;
  activityName?: string;
  activityType?: { typeKey?: string; parentTypeId?: number };
  startTimeLocal?: string; // "2026-12-06 07:01:23"
  startTimeGMT?: string; // "2026-12-05 23:01:23"
  beginTimestamp?: number; // unix ms
  distance?: number; // meters
  duration?: number; // seconds (elapsed)
  elapsedDuration?: number; // seconds
  movingDuration?: number; // seconds
  elevationGain?: number; // meters
  elevationLoss?: number;
  averageSpeed?: number; // m/s
  maxSpeed?: number;
  averageHR?: number;
  maxHR?: number;
  averageRunningCadenceInStepsPerMinute?: number;
  averageBikingCadenceInRevPerMinute?: number;
  avgPower?: number;
  calories?: number;
  vO2MaxValue?: number;
  activityTrainingLoad?: number;
  aerobicTrainingEffect?: number;
  anaerobicTrainingEffect?: number;
  hrTimeInZone_1?: number;
  hrTimeInZone_2?: number;
  hrTimeInZone_3?: number;
  hrTimeInZone_4?: number;
  hrTimeInZone_5?: number;
  [key: string]: unknown;
}

// ─── Activity endpoints ─────────────────────────────────────────────────────

export async function searchActivities(options: {
  start?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
}): Promise<GarminActivitySummary[]> {
  const res = await get<GarminActivitySummary[] | { activityList?: GarminActivitySummary[] } | null>(
    "/activitylist-service/activities/search/activities",
    {
      start: options.start ?? 0,
      limit: options.limit ?? 50,
      startDate: options.startDate,
      endDate: options.endDate,
    },
  );
  if (!res) return [];
  return Array.isArray(res) ? res : res.activityList ?? [];
}

/** Page through every activity in [startDate, endDate]. */
export async function fetchAllActivities(
  options: { startDate?: string; endDate?: string; onProgress?: (n: number) => void } = {},
): Promise<GarminActivitySummary[]> {
  const PAGE = 100;
  const all: GarminActivitySummary[] = [];
  for (let start = 0; ; start += PAGE) {
    const batch = await searchActivities({
      start,
      limit: PAGE,
      ...(options.startDate ? { startDate: options.startDate } : {}),
      ...(options.endDate ? { endDate: options.endDate } : {}),
    });
    if (!batch.length) break;
    all.push(...batch);
    options.onProgress?.(all.length);
    if (batch.length < PAGE) break;
  }
  return all;
}

/**
 * The original activity file as bytes (normally a ZIP holding one .fit), for splits and the GPS
 * track. Accept header as in Garmin's client (download_activity).
 */
export async function downloadActivityFile(activityId: number | string): Promise<Uint8Array> {
  const id = String(activityId);
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new GarminApiError("Invalid Garmin activity id.");
  const resp = await request(`/download-service/files/activity/${id}`, {
    accept: "application/zip, application/x-zip-compressed, application/octet-stream",
  });
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (!bytes.length) throw new GarminApiError("Garmin returned an empty activity file.");
  return bytes;
}

// ─── Health / wellness endpoints ────────────────────────────────────────────

export const fetchDailyVo2Max = (start: string, end: string) =>
  get<unknown>(`/metrics-service/metrics/maxmet/daily/${start}/${end}`);

export const fetchHrvSummaries = (start: string, end: string) =>
  get<unknown>(`/hrv-service/hrv/daily/${start}/${end}`);

export const fetchSleepSummaries = (start: string, end: string) =>
  get<unknown>("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: start, endDate: end });

export const fetchBodyBattery = (start: string, end: string) =>
  get<unknown>("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: start, endDate: end });

export const fetchDailySummaries = (start: string, end: string) =>
  get<unknown>("/usersummary-service/v2/dailysummaries", { startDate: start, endDate: end });
/** One day's heart rate (resting, min, max), used when the summaries don't carry resting HR. */
export const fetchDailyHeartRate = (date: string) =>
  get<unknown>("/wellness-service/wellness/dailyHeartRate", { date });

export const fetchDailyStress = (start: string, end: string) =>
  get<unknown>(`/usersummary-service/stats/stress/daily/${start}/${end}`);

export const fetchDailySteps = (start: string, end: string) =>
  get<unknown>(`/usersummary-service/stats/steps/daily/${start}/${end}`);

export const fetchHeartRateZones = () => get<unknown>("/biometric-service/heartRateZones/v2");

export const fetchProfileSettings = () => get<unknown>("/userprofile-service/userprofile/settings");
