// The race picker's pure helpers: the sport filter and the profile fields a picked race fills in.
import * as L from "../../lib/index.ts";
import type { RaceType } from "../../lib/index.ts";
import type { Race } from "./coachEngine.ts";
import { RACE_LABEL } from "./labels.ts";

export type RaceFilter = "all" | "triathlon" | "run" | "ride" | "swim";
export const RACE_FILTER_LABEL: Record<RaceFilter, string> = { all: "All", triathlon: "Triathlon", run: "Running", ride: "Cycling", swim: "Swim" };

/** Whether a race shows under a filter. Duathlons and aquathlons show under Triathlon (multisport). */
export function raceInFilter(r: Race, filter: RaceFilter): boolean {
  if (filter === "all") return true;
  const sport = r.sport || "triathlon";
  if (filter === "triathlon") return sport === "triathlon" || sport === "duathlon" || sport === "aquathlon";
  return sport === filter;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/**
 * The race_type and race_distance_km a picked race fills in. The Worker's race_type is kept when the
 * app knows it; otherwise a cycling or swim race maps to "ride" or "swim", and a run with a known
 * distance to its standard type (an ultra beyond the marathon). Anything else is left blank ("")
 * for the athlete to choose. The distance is the Worker's distance_km, for single-sport races (blank when it is a standard
 * run's own distance).
 */
export function raceFields(r: Race): { race_type: RaceType | ""; race_distance_km: number | "" } {
  const known = (L.RACE_TYPES as readonly string[]).includes(r.race_type as string) && r.race_type !== "none";
  const km = typeof r.distance_km === "number" && r.distance_km >= L.RACE_DISTANCE_LIMITS[0] && r.distance_km <= L.RACE_DISTANCE_LIMITS[1] ? r.distance_km : null;
  let type: RaceType | "" = known ? (r.race_type as RaceType) : "";
  if (!type) {
    if (r.sport === "ride" || r.sport === "swim") type = r.sport;
    else if (r.sport === "run" && km != null) {
      type = near(km, 5, 0.1) ? "5k" : near(km, 10, 0.1) ? "10k" : near(km, 21.0975, 0.2) ? "half_marathon"
        : near(km, 42.195, 0.3) ? "marathon" : km > 42.195 ? "ultra" : "";
    }
  }
  const sport = L.raceSport(type);
  // A standard run's own distance isn't an override: leave the field blank.
  const standard = type in L.RUN_RACE_KM ? L.RUN_RACE_KM[type as keyof typeof L.RUN_RACE_KM] : null;
  const keep = km != null && sport && sport !== "triathlon" && !(standard != null && near(km, standard, 0.3));
  return { race_type: type, race_distance_km: keep ? km : "" };
}

/**
 * The course fields a picked race fills in: race_course from its course_notes and
 * race_bike_elevation_m from its bike_elevation_m ("" when the race list has none).
 */
export function raceCourseFields(r: Race): { race_course: string; race_bike_elevation_m: number | "" } {
  const notes = typeof r.course_notes === "string" ? r.course_notes.trim().slice(0, 400) : "";
  const m = typeof r.bike_elevation_m === "number" && Number.isFinite(r.bike_elevation_m) && r.bike_elevation_m >= 0 && r.bike_elevation_m <= 5000 ? Math.round(r.bike_elevation_m) : "";
  return { race_course: notes, race_bike_elevation_m: m };
}

// ---------- Upcoming races list ----------

export type RaceRegion = "sg" | "intl" | "all";
export const RACE_REGION_LABEL: Record<RaceRegion, string> = { sg: "Singapore", intl: "International", all: "All" };

/** How far ahead the list reaches (the Worker uses the same window). */
export const RACE_WINDOW_DAYS = 365;
const DAY_MS = 86_400_000;
const SGT_OFFSET_MS = 8 * 3_600_000; // Singapore has no daylight saving

/** The Singapore date (YYYY-MM-DD) at a moment. */
export const sgDay = (now: number = Date.now()): string => new Date(now + SGT_OFFSET_MS).toISOString().slice(0, 10);

/** Milliseconds from now until the next 00:00 in Singapore (1 to 86 400 000). */
export const msToSgMidnight = (now: number = Date.now()): number => DAY_MS - ((now + SGT_OFFSET_MS) % DAY_MS);

/** Whole days from today to a race date (both YYYY-MM-DD; negative once it has passed). */
export function daysToGo(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

/** "Today", "Tomorrow" or "12 days to go". */
export function daysToGoLabel(days: number): string {
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `${days} days to go`;
}

/** Whether a race is between today and a year ahead (a cached list ages during the day). */
export function raceInWindow(r: Race, today: string): boolean {
  const d = daysToGo(r.date, today);
  return Number.isFinite(d) && d >= 0 && d <= RACE_WINDOW_DAYS;
}

/** Singapore or international: from the race's country code, or its location when there's none. */
export function raceRegion(r: Race): "sg" | "intl" {
  const c = (r.country || "").toUpperCase();
  if (c) return c === "SG" ? "sg" : "intl";
  return !r.location || /singapore/i.test(r.location) ? "sg" : "intl";
}

export function raceInRegion(r: Race, region: RaceRegion): boolean {
  return region === "all" || raceRegion(r) === region;
}

/** Whether a race matches every word of a search (name, location, country, sport). */
export function raceMatches(r: Race, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${r.name} ${r.location || ""} ${countryName(r.country)} ${r.sport || ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The races a list shows: inside the window, in the region and sport, matching the search, nearest first. */
export function racesForList(all: Race[], opts: { region: RaceRegion; sport: RaceFilter; query?: string; today: string }): Race[] {
  return all
    .filter((r) => raceInWindow(r, opts.today) && raceInRegion(r, opts.region) && raceInFilter(r, opts.sport) && raceMatches(r, opts.query || ""))
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

let regionNames: Intl.DisplayNames | null | undefined;
/** "JP" → "Japan" (the code itself when the browser can't name it, "" for none). */
export function countryName(code: string | undefined): string {
  const c = (code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return "";
  if (regionNames === undefined) {
    try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch { regionNames = null; }
  }
  try { return regionNames?.of(c) || c; } catch { return c; }
}

/** A country's flag emoji from its ISO code ("" for none). */
export function countryFlag(code: string | undefined): string {
  const c = (code || "").toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map((ch) => 0x1f1a5 + ch.charCodeAt(0))) : "";
}

/** "Hokuto, Hokkaido, Japan": the location, with the country added when it isn't already there. */
export function raceWhere(r: Race): string {
  const loc = (r.location || "").trim();
  const country = countryName(r.country);
  if (!country) return loc;
  if (!loc) return country;
  return loc.toLowerCase().includes(country.toLowerCase()) ? loc : `${loc}, ${country}`;
}

const SPORT_KIND: Record<string, string> = { triathlon: "Triathlon", duathlon: "Duathlon", aquathlon: "Aquathlon", run: "Running", ride: "Cycling", swim: "Swim" };

/** The race type and/or distance, e.g. "IRONMAN (full)", "Cycling event · 160 km", or the sport. */
export function raceKind(r: Race): string {
  const known = (L.RACE_TYPES as readonly string[]).includes(r.race_type as string) && r.race_type !== "none";
  const type = known ? RACE_LABEL[r.race_type as RaceType] : "";
  const km = typeof r.distance_km === "number" && r.distance_km > 0 && !(r.race_type && r.race_type in L.RUN_RACE_KM)
    ? `${Math.round(r.distance_km * 10) / 10} km` : "";
  return [type || (km ? "" : SPORT_KIND[r.sport || ""] || ""), km].filter(Boolean).join(" · ");
}

/** "16 Dec, 12:00 am SGT" from the list's ISO refresh time ("" when missing or invalid). */
export function updatedLabel(iso: string | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const when = new Date(t).toLocaleString("en-SG", { timeZone: "Asia/Singapore", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  return `${when} SGT`;
}

/** The race list cache holds until an hour has passed or the Singapore date changes. */
export function raceCacheFresh(cachedAt: number, cachedDay: string, now: number = Date.now()): boolean {
  return cachedAt > 0 && now - cachedAt < 3_600_000 && cachedDay === sgDay(now);
}
