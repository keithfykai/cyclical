// What the coach can see of the app (app.js coachApi.context(), lines 1667-1683), rebuilt from the
// store: the start and finish labels stand in for the #startQ / #endQ input text.
import * as L from "../../lib/index.ts";
import { MODES } from "../../app/constants.ts";
import { getAppState } from "../../app/store.ts";
import type { Mode } from "../../app/types.ts";

export interface AppContext {
  today: string;
  weekday: string;
  time_now: string;
  selected_activity: Mode;
  start: string | null;
  finish: string | null;
  home_set: boolean;
  run_prefers_shelter: boolean;
  ride_prefers: { cycling_paths: boolean; main_roads: boolean };
  ride_speed_kmh: number;
  run_pace_min_per_km: string;
  route_limits: { ride_km: [number | undefined, number | undefined]; run_km: [number | undefined, number | undefined]; ride_climb_m: [number, number] };
}

/** Today in Singapore as YYYY-MM-DD. */
export const todaySG = (now = new Date()): string => now.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

export function appContext(now = new Date()): AppContext {
  const s = getAppState();
  return {
    today: todaySG(now),
    weekday: now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", weekday: "long" }),
    time_now: now.toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" }),
    selected_activity: s.mode,
    start: s.start ? s.start.label || "set on the map" : null,
    finish: s.end ? s.end.label || "set on the map" : s.start ? "same as start (loop)" : null,
    home_set: !!s.home,
    run_prefers_shelter: s.prefs.preferShelter,
    ride_prefers: { cycling_paths: s.prefs.preferPaths, main_roads: s.prefs.preferRoads },
    ride_speed_kmh: Math.max(5, +s.prefs.speedKmh || 22),
    run_pace_min_per_km: L.formatPace(L.parsePace(s.prefs.paceText) || 6),
    route_limits: { ride_km: [MODES.ride.floor, MODES.ride.rangeMax], run_km: [MODES.run.floor, MODES.run.rangeMax], ride_climb_m: [0, 1000] },
  };
}
