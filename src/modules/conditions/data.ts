// Network side of the conditions module: the data.gov.sg queue (app.js wxFetch, lines ~938-964),
// forecasts, live rain/lightning/flood readings (loadLive, ~965-994), the NEA 4-day outlook for the
// coach (fourDayOutlook, ~1641-1661), bus stops, live bus arrivals and taxis (~680-800).
// Everything here is a module singleton so StrictMode's double effects never double the queue.
import * as L from "../../lib/index.ts";
import type { BusService, BusStops } from "../../lib/index.ts";
import { CFG } from "../../config.ts";
import { appRefs, getAppState, getService, setAppState } from "../../app/store.ts";
import type {
  FloodRecord, LightningRecord, OutlookDay, RainfallData, Wx24Forecast, Wx2Forecast,
} from "../../app/types.ts";
import { dataUrl } from "../../shared/html.ts";
import { loadIncidents } from "../live/incidents.ts";

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// ---------- data.gov.sg queue ----------
// data.gov.sg allows about 6 requests per 10 s without a key, and a refused request comes back
// without CORS headers (so it shows only as "Failed to fetch"). Space the calls out.
export const WX_SPACING_MS = 1200;
let wxQueue: Promise<unknown> = Promise.resolve();

/** A data.gov.sg v2 real-time call, run 1.2 s after the previous one finished. */
export function wxFetch<T = unknown>(path: string): Promise<T> {
  const run = wxQueue.then(() => wxFetchNow<T>(path));
  wxQueue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, WX_SPACING_MS)));
  return run;
}

async function wxFetchNow<T>(path: string): Promise<T> {
  const r = await fetch(`https://api-open.data.gov.sg/v2/real-time/api/${path}`, {
    headers: CFG.DATAGOV_API_KEY ? { "x-api-key": CFG.DATAGOV_API_KEY } : {},
  });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const j = (await r.json()) as { code?: number; errorMsg?: string; data: T };
  if (j.code !== 0) throw new Error(j.errorMsg || `${path}: error ${j.code}`);
  return j.data;
}

// ---------- Forecasts ----------

/** app.js loadWeather(): the 2-hour and 24-hour forecasts. Returns the error messages, if any. */
export async function loadWeather(): Promise<string[]> {
  const [two, day] = await Promise.allSettled([
    wxFetch<Wx2Forecast>("two-hr-forecast"),
    wxFetch<Wx24Forecast>("twenty-four-hr-forecast"),
  ]);
  const patch: { wx2?: Wx2Forecast; wx24?: Wx24Forecast } = {};
  if (two.status === "fulfilled") patch.wx2 = two.value;
  if (day.status === "fulfilled") patch.wx24 = day.value;
  setAppState(patch);
  return [two, day].filter((x): x is PromiseRejectedResult => x.status === "rejected").map((x) => errMsg(x.reason));
}

// ---------- Live rain, lightning and flood alerts ----------

interface Dated { datetime?: string }
/** The newest record by datetime (app.js newest()). */
export function newest<T extends Dated>(records: readonly T[] | null | undefined): T | null {
  return (records || []).reduce<T | null>(
    (a, r) => (!a || new Date(r.datetime as string) > new Date(a.datetime as string) ? r : a), null);
}

/** app.js loadLive(): observations, then the live session re-checks its hazards. */
export async function loadLive(): Promise<void> {
  const [rain, light, flood] = await Promise.allSettled([
    wxFetch<RainfallData>("rainfall"),
    wxFetch<{ records?: LightningRecord[] }>("weather?api=lightning"),
    wxFetch<{ records?: FloodRecord[] }>("weather/flood-alerts"),
  ]);
  const prev = getAppState().live;
  const errors: string[] = [];
  const next = { ...prev };
  if (rain.status === "fulfilled") next.rain = rain.value; else errors.push(`rain: ${errMsg(rain.reason)}`);
  if (light.status === "fulfilled") next.lightning = newest(light.value.records); else errors.push(`lightning: ${errMsg(light.reason)}`);
  if (flood.status === "fulfilled") next.flood = newest(flood.value.records); else errors.push(`floods: ${errMsg(flood.reason)}`);
  next.errors = errors;
  setAppState({ live: next });
  // As the original: during a live session, refresh the LTA incidents too, then re-check hazards.
  const live = getService("live");
  if (live && live.isActive()) {
    const incidents = await loadIncidents(CFG.COACH_URL);
    setAppState({ incidents });
    live.evaluate();
  }
}

// ---------- NEA 4-day outlook (for the coach) ----------

interface FourDayRecord {
  updatedTimestamp?: string;
  timestamp?: string;
  forecasts?: {
    timestamp?: string;
    day: string;
    forecast?: { summary?: string; text?: string };
    temperature?: { low: number; high: number };
    relativeHumidity?: { low: number; high: number };
    wind?: { direction: string; speed: { low: number; high: number } };
  }[];
}

const coachOutlook: { at: number; days: OutlookDay[] | null } = { at: 0, days: null };

export async function fourDayOutlook(): Promise<OutlookDay[]> {
  if (coachOutlook.days && Date.now() - coachOutlook.at < 30 * 60 * 1000) return coachOutlook.days;
  const d = await wxFetch<{ records?: FourDayRecord[] }>("four-day-outlook");
  const stamp = (r: FourDayRecord) => new Date((r.updatedTimestamp || r.timestamp) as string);
  const rec = (d.records || []).reduce<FourDayRecord | null>((a, r) => (!a || stamp(r) > stamp(a) ? r : a), null);
  const days: OutlookDay[] = ((rec && rec.forecasts) || []).map((f) => ({
    date: String(f.timestamp || "").slice(0, 10),
    day: f.day,
    summary: (f.forecast && (f.forecast.summary || f.forecast.text)) || "",
    temp_c: f.temperature ? `${f.temperature.low}-${f.temperature.high}` : null,
    humidity_pct: f.relativeHumidity ? `${f.relativeHumidity.low}-${f.relativeHumidity.high}` : null,
    wind: f.wind ? `${f.wind.direction} ${f.wind.speed.low}-${f.wind.speed.high} km/h` : null,
  }));
  coachOutlook.days = days;
  coachOutlook.at = Date.now();
  return days;
}
export const cachedOutlook = (): OutlookDay[] | null => coachOutlook.days;

// ---------- Bus stops, arrivals and taxis ----------

/** app.js loadBusStops(): data/bus-stops.json and its point grid. */
export async function loadBusStops(): Promise<void> {
  try {
    const stops = await fetch(dataUrl("data/bus-stops.json")).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<BusStops>;
    });
    appRefs.stopGrid = L.buildPointGrid(Object.entries(stops).map(([code, s]) => [s[0], s[1], code] as const));
    setAppState({ busStops: stops, busStopsError: null });
  } catch (err) {
    setAppState({ busStopsError: errMsg(err) });
  }
}

export async function fetchArrivals(code: string): Promise<BusService[]> {
  const r = await fetch(`https://arrivelah2.busrouter.sg/?id=${encodeURIComponent(code)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return ((await r.json()) as { services?: BusService[] }).services || [];
}

let taxis: { at: number; coords: [number, number][] } | null = null;
export async function fetchTaxis(): Promise<[number, number][]> {
  if (taxis && Date.now() - taxis.at < 55 * 1000) return taxis.coords;
  const r = await fetch("https://api.data.gov.sg/v1/transport/taxi-availability");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = (await r.json()) as { features?: { geometry: { coordinates: [number, number][] } }[] };
  const coords = (j.features && j.features[0] && j.features[0].geometry.coordinates) || [];
  taxis = { at: Date.now(), coords };
  return coords;
}

export { errMsg };
