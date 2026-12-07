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
 */
import { getValidAccessToken, requireProxy } from "./garminAuth.ts";

export class GarminApiError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "GarminApiError";
    this.status = status;
  }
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
 * Authenticated GET. Re-exchanges the API key once on 401 and surfaces 429 as a friendly error.
 */
async function request(path: string, options: { params?: Params; accept?: string } = {}, retried = false): Promise<Response> {
  const token = await getValidAccessToken({ forceRefresh: retried });
  if (!token) throw new GarminApiError("Add your Garmin API key in your account to sync.");

  const { params, accept = "application/json" } = options;
  const query = buildQuery(params);
  const url = `${requireProxy()}${path}${query ? `?${query}` : ""}`;

  let resp: Response;
  try {
    resp = await fetch(url, { headers: { Accept: accept, Authorization: `Bearer ${token}` } });
  } catch {
    throw new GarminApiError("Could not reach Garmin. Check your connection.");
  }

  // Token may have been revoked early — re-exchange the key once.
  if (resp.status === 401 && !retried) return request(path, options, true);
  if (resp.status === 429) throw new GarminApiError("Garmin is rate-limiting requests. Try again in a few minutes.", 429);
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

export const fetchDailyStress = (start: string, end: string) =>
  get<unknown>(`/usersummary-service/stats/stress/daily/${start}/${end}`);

export const fetchDailySteps = (start: string, end: string) =>
  get<unknown>(`/usersummary-service/stats/steps/daily/${start}/${end}`);

export const fetchHeartRateZones = () => get<unknown>("/biometric-service/heartRateZones/v2");

export const fetchProfileSettings = () => get<unknown>("/userprofile-service/userprofile/settings");
