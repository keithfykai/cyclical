// The race picker's pure helpers: the sport filter and the profile fields a picked race fills in.
import * as L from "../../lib/index.ts";
import type { RaceType } from "../../lib/index.ts";
import type { Race } from "./coachEngine.ts";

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
