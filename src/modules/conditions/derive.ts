// Pure helpers for the conditions module: what the original's render functions computed
// (app.js renderLive, renderNow, renderWeather, renderBanner, renderHomeLeg, renderBailOuts),
// separated from the DOM so they can be unit-tested. The original stored wetAreas, wetRegions and
// bail on the route object; here they are derived (and bail-outs cached per route object).
import * as L from "../../lib/index.ts";
import type { BailOut, BusStops, Coord, LngLat, PointGrid, RainNearResult, StopPoint } from "../../lib/index.ts";
import type { LiveObservations, LiveSummary, Mode, Place, Route, Wx24Forecast, Wx2Forecast } from "../../app/types.ts";

// ---------- Constants (same values as app.js) ----------
export const STOP_RADIUS = 500;
export const TAXI_RADIUS = 1000;
export const LIGHTNING_RADIUS = 10000;
export const RAIN_RADIUS = 3000;
/** Bail-out spacing: about every 2 km on a run and 5 km on a ride, within 300 m of the route. */
export const BAIL: Partial<Record<Mode, { every: number }>> = { run: { every: 2000 }, ride: { every: 5000 } };
export const BAIL_OFF = 300;

// ---------- Formatting ----------
export const kmText = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const hhmm = (t: string | number | Date | null | undefined): string =>
  (t ? new Date(t).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" }) : "");
export const shortForecast = (text: string | null | undefined): string => (text || "").replace(/\s*\((Day|Night)\)/, "");
export const capitalise = (s: string): string => s[0].toUpperCase() + s.slice(1);

export function transitLink(from: Coord, to: Coord): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${from[1].toFixed(6)},${from[0].toFixed(6)}` +
    `&destination=${to[1].toFixed(6)},${to[0].toFixed(6)}&travelmode=transit`;
}

// ---------- Forecasts ----------

type Wx2Item = NonNullable<Wx2Forecast["items"]>[number];
export function forecast2h(wx2: Wx2Forecast | null): { item: Wx2Item | null; map: Map<string, string> } {
  const item = (wx2 && wx2.items && wx2.items[0]) || null;
  const map = new Map<string, string>();
  if (item) for (const f of item.forecasts) map.set(f.area, f.forecast);
  return { item, map };
}

/** The 2-hour forecast area closest to a point. */
export function nearestArea(wx2: Wx2Forecast | null, p: Coord): string | null {
  let best: string | null = null, bd = Infinity;
  for (const a of (wx2 && wx2.area_metadata) || []) {
    const d = L.haversine(p, [a.label_location.longitude, a.label_location.latitude]);
    if (d < bd) { bd = d; best = a.name; }
  }
  return best;
}

export type Wx24Record = NonNullable<Wx24Forecast["records"]>[number];
export const wx24Record = (wx24: Wx24Forecast | null): Wx24Record | null => (wx24 && wx24.records && wx24.records[0]) || null;

/** The general block of the 24-hour forecast (the same shape as Wx24Forecast.records[].general in types.ts). */
export interface Wx24General {
  forecast: { text: string };
  temperature: { low: number; high: number };
  relativeHumidity?: { low: number; high: number };
  wind?: { direction: string; speed: { low: number; high: number } };
}

/** app.js renderNow(): the big "now" line, or null when there's no forecast yet. */
export function nowForecast(wx2: Wx2Forecast | null, wx24: Wx24Forecast | null, start: LngLat | null, centre: LngLat):
  { emoji: string; what: string; detail: string } | null {
  const { item, map } = forecast2h(wx2);
  const rec = wx24Record(wx24);
  if (!item && !rec) return null;
  const here = start || centre;
  const area = item ? nearestArea(wx2, here) : null;
  const text = area ? map.get(area) : rec ? rec.general.forecast.text : "";
  const where = area ? (start ? `Near your start (${area})` : `${area}, central Singapore`) : "Singapore";
  const temp = rec ? ` · ${rec.general.temperature.low}–${rec.general.temperature.high}°C today` : "";
  return { emoji: L.weatherEmoji(text), what: shortForecast(text), detail: `${where}, next 2 hours${temp}` };
}

/** Forecast areas the route passes (in order) and which of them are wet in the next 2 hours. */
export function routeAreas(route: Route | null, wx2: Wx2Forecast | null): { names: string[]; wet: string[] } {
  const { item, map } = forecast2h(wx2);
  if (!route || !item || !wx2 || !wx2.area_metadata) return { names: [], wet: [] };
  const names = L.areasAlong(route.samples, wx2.area_metadata);
  return { names, wet: names.filter((n) => L.isWet(map.get(n))) };
}

/** The 24-hour regions to show: the route's (sampled every 20th point), else all five. */
export function routeRegions(route: Route | null): string[] {
  return route
    ? [...new Set(route.samples.filter((_, i) => i % 20 === 0).map((s) => L.regionFor(s.p)))]
    : ["north", "south", "east", "west", "central"];
}

/** Regions of the route with wet weather in the current 24-hour period. */
export function wetRegions(route: Route | null, wx24: Wx24Forecast | null, now: Date = new Date()): string[] {
  const rec = wx24Record(wx24);
  if (!route || !rec || !rec.periods.length) return [];
  const regions = routeRegions(route);
  const cur = rec.periods.find((p) => new Date(p.timePeriod.end as string) > now) || rec.periods[0];
  return regions.filter((r) => cur.regions[r] && L.isWet(cur.regions[r].text));
}

// ---------- Live now ----------

/** Points to check: about every 1 km along the selected route, else the start, else none (island-wide). */
export function livePoints(route: Route | null, mode: Mode, start: LngLat | null): { pts: LngLat[]; where: string } {
  if (route && mode !== "swim" && route.samples.length) {
    const pts: LngLat[] = [];
    let last = -Infinity;
    for (const s of route.samples) if (s.d - last >= 1000) { pts.push(s.p); last = s.d; }
    pts.push(route.samples[route.samples.length - 1].p);
    return { pts, where: "your route" };
  }
  if (start) return { pts: [start], where: mode === "swim" ? "your location" : "your start" };
  return { pts: [], where: "Singapore" };
}

export interface LiveRow {
  emo: string;
  label: string;
  text: string;
  wet: boolean;
  title?: string;
}
export interface LiveView {
  rows: LiveRow[];
  summary: LiveSummary;
  /** " · gauges at 3:05 pm", or "". */
  stamp: string;
  /** Show the lightning advice. */
  lightning: boolean;
}

/** app.js renderLive(): the Live now rows and the summary used by the banner and the coach. Null with no readings. */
export function buildLive(live: LiveObservations, pts: readonly LngLat[], where: string): LiveView | null {
  const { rain, lightning, flood } = live;
  if (!rain && !lightning && !flood) return null;
  const rows: LiveRow[] = [];
  const sum: LiveSummary = { where, strikes: null, rain: null };

  if (lightning) {
    const s = L.strikesNear(lightning.item && lightning.item.readings, pts, LIGHTNING_RADIUS);
    sum.strikes = s;
    const scope = pts.length ? `within 10 km of ${where}` : "across Singapore";
    const text = s.total
      ? `${s.total} strike${s.total > 1 ? "s" : ""}${s.ground ? `, ${s.ground} to ground` : ""}${s.nearest !== null ? `, closest ${(s.nearest / 1000).toFixed(1)} km` : ""}`
      : "None";
    rows.push({ emo: s.total ? "⚡" : "✅", label: `Lightning ${scope}`, text, wet: s.total > 0, title: `Latest reading ${hhmm(lightning.datetime)}` });
  }
  if (rain) {
    const values = rain.readings && rain.readings[0] ? rain.readings[0].data : [];
    const r: RainNearResult = L.rainNear(rain.stations, values, pts, RAIN_RADIUS);
    sum.rain = r;
    const fmt = (x: { value: number }) => `${L.rainLevel(x.value)}${x.value > 0 ? `, ${x.value} mm in 5 min` : ""}`;
    if (r.nearest) {
      rows.push({
        emo: r.nearest.value > 0 ? "🌧️" : "☀️",
        label: `Rain gauge nearest ${where === "your route" ? "your start" : where} (${r.nearest.name}, ${(r.nearest.d / 1000).toFixed(1)} km)`,
        text: fmt(r.nearest), wet: r.nearest.value > 0,
      });
    }
    const scope = pts.length ? `within 3 km of ${where}` : "across Singapore";
    if (r.wettest && r.wettest.value > 0 && (!r.nearest || r.wettest.name !== r.nearest.name)) {
      rows.push({ emo: "🌧️", label: `Wettest gauge ${scope} (${r.wettest.name})`, text: fmt(r.wettest), wet: true });
    } else if (!r.nearest || r.stations > 1) {
      const text = !r.stations ? "No gauges nearby" : r.wet ? `${r.wet} of ${r.stations} wet` : `All ${r.stations} dry`;
      rows.push({ emo: r.wet ? "🌧️" : "☀️", label: `Rain gauges ${scope}`, text, wet: r.wet > 0 });
    }
  }
  if (flood) {
    const alerts = L.floodTexts(flood.item && flood.item.readings);
    rows.push({ emo: alerts.length ? "🌊" : "✅", label: "Flood alerts, island-wide", text: alerts.length ? alerts.join("; ") : "None", wet: alerts.length > 0 });
  }
  const stamp = rain && rain.readings && rain.readings[0] ? ` · gauges at ${hhmm(rain.readings[0].timestamp)}` : "";
  return { rows, summary: sum, stamp, lightning: !!(sum.strikes && sum.strikes.total) };
}

/** app.js renderBanner(): the route's weather alert, or "" (hidden). */
export function bannerText(route: Route | null, wetAreas: readonly string[], wetRegs: readonly string[], live: LiveSummary | null): string {
  if (!route) return "";
  const parts: string[] = [];
  if (wetAreas.length) parts.push(`showers or rain in the next 2 hours around ${wetAreas.join(", ")}`);
  if (wetRegs.length) parts.push(`wet weather in the current 24-hour period for the ${wetRegs.join(" and ")}`);
  const onRoute = !!live && live.where === "your route";
  if (live && onRoute) {
    if (live.strikes && live.strikes.total) parts.unshift(`lightning within 10 km of your route right now`);
    if (live.rain && live.rain.wettest && live.rain.wettest.value >= 0.5) {
      parts.push(`${L.rainLevel(live.rain.wettest.value).toLowerCase()} rain falling now near ${live.rain.wettest.name}`);
    }
  }
  if (!parts.length) return "";
  const icon = onRoute && live && live.strikes && live.strikes.total ? "⚡" : "🌧️";
  return `${icon} Weather alert: ${parts.join("; ")}.`;
}

// ---------- Getting home ----------

export const homeLegKey = (mode: Mode, f: LngLat, home: LngLat): string => `${mode}|${f.join()}|${home.join()}`;

/** The "Ride home: 4.2 km, about 15 min at 22 km/h" line and its detail (app.js renderHomeLeg). */
export function homeLegText(opts: {
  mode: "ride" | "run"; distanceM: number; route: Route | null; targetKm: number; speedKmh: number; paceText: string;
}): { big: string; detail: string } {
  const { mode, distanceM, route, targetKm } = opts;
  const verb = mode === "run" ? "run" : "ride";
  const km = distanceM / 1000;
  const sessionKm = route ? route.distance / 1000 : +targetKm || 0;
  const speed = Math.max(5, +opts.speedKmh || 22);
  const time = mode === "run"
    ? `${L.formatDuration((km * (L.parsePace(opts.paceText) || 6)) / 60)} at your pace`
    : `${L.formatDuration(km / speed)} at ${speed} km/h`;
  const emoji = mode === "run" ? "🏃" : "🚴";
  return {
    big: `${emoji} ${capitalise(verb)} home: ${km.toFixed(1)} km, about ${time}`,
    detail: `With your ${sessionKm.toFixed(sessionKm < 10 ? 1 : 0)} km ${route ? "route" : "target"}, that's ${(sessionKm + km).toFixed(1)} km for the day. Shown as a blue dashed line.`,
  };
}

/** The card's hint line (app.js renderHome). */
export function homeHint(start: Place | null, end: Place | null): string {
  return !(end || start)
    ? "Set your start to see how to get home from your finish."
    : end
      ? "Options from your finish point (F)."
      : "Options from your start point (S): a loop finishes where it starts.";
}

/**
 * app.js refreshLive(): which stops to show. The 2 closest with buses due; if none have any,
 * the 2 closest. `hasBuses[i]` says whether stop i's arrivals came back with buses due.
 */
export function pickStops(hasBuses: readonly boolean[]): number[] {
  let pick = hasBuses.map((_, i) => i).filter((i) => hasBuses[i]);
  if (!pick.length) pick = hasBuses.map((_, i) => i);
  return pick.slice(0, 2);
}

// ---------- Bail-out points ----------

export function stopInfo(busStops: BusStops | null, code: string): { name: string; road: string } {
  const s = busStops && busStops[code];
  return s ? { name: s[2], road: s[3] || "" } : { name: `Stop ${code}`, road: "" };
}

const bailCache = new WeakMap<Route, BailOut[]>();
/** Bail-out stops for a route, computed once per route object (app.js routeBailOuts). */
export function routeBailOuts(route: Route, grid: PointGrid<StopPoint> | null): BailOut[] {
  const cfg = BAIL[route.mode];
  if (!grid || !cfg) return [];
  let b = bailCache.get(route);
  if (!b) {
    b = L.bailOuts(route.samples, grid, { every: cfg.every, maxOff: BAIL_OFF });
    bailCache.set(route, b);
  }
  return b;
}

export function bailHint(n: number, isRun: boolean): string {
  return !n
    ? `No bus stops within ${BAIL_OFF} m of this route.`
    : isRun
      ? `A bus stop about every 2 km, within ${BAIL_OFF} m of the route, in case you need to cut the run short.`
      : `A bus stop about every 5 km, within ${BAIL_OFF} m of the route. Only bikes within 120 × 70 × 40 cm can board, so on a full-size bike treat these as places to shelter and wait for a pickup.`;
}
