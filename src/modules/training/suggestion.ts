// Readiness-aware target suggestion for the planner (pure; wrapped by useReadinessSuggestion).
import { MODES } from "../../app/constants.ts";
import type { Mode, Readiness, ReadinessLevel } from "../../app/types.ts";

export interface TargetSuggestion {
  level: Exclude<ReadinessLevel, "unknown">;
  /** Suggested distance, km, clamped to the mode's slider range. */
  distanceKm: number;
  /** Suggested elevation gain, m. 0 = flat (with flat: true) — note the planner treats 0 as "any". */
  gainM: number;
  /** Keep the route flat (recover days). */
  flat: boolean;
  /** Long and climbing sessions are fine today. */
  allowLong: boolean;
  headline: string;
  detail: string;
}

/** Climbing per km on a "ready" day: rides 6 m/km, runs 10 m/km (Singapore hills are short). */
const CLIMB_PER_KM: Record<Exclude<Mode, "swim">, number> = { ride: 6, run: 10 };

/**
 * Turn readiness into a target:
 *  - recover → 60 % of your usual distance, flat;
 *  - moderate → 85 % of usual, gentle climbing at most;
 *  - ready → up to 125 % of usual, climbing welcome.
 * `usualKm` is your median session distance for the sport (last 28 days), else `currentKm` (the hook passes the mode default).
 * Null for swims, unknown readiness or without a distance to scale.
 */
export function suggestTarget(input: { readiness: Readiness | null; mode: Mode; usualKm: number | null; currentKm: number }): TargetSuggestion | null {
  const { readiness, mode } = input;
  if (!readiness || readiness.level === "unknown" || mode === "swim") return null;
  const m = MODES[mode];
  const base = input.usualKm && input.usualKm > 0 ? input.usualKm : input.currentKm;
  if (!(base > 0)) return null;
  const clampKm = (km: number) => Math.max(m.rangeMin ?? 1, Math.min(m.rangeMax ?? 150, Math.round(km)));
  const noun = mode === "ride" ? "ride" : "run";
  if (readiness.level === "recover") {
    const distanceKm = clampKm(base * 0.6);
    return { level: "recover", distanceKm, gainM: 0, flat: true, allowLong: false, headline: `Recovery ${noun}: about ${distanceKm} km, flat`, detail: readiness.advice };
  }
  if (readiness.level === "moderate") {
    const distanceKm = clampKm(base * 0.85);
    const gainM = Math.round((distanceKm * CLIMB_PER_KM[mode]) / 2 / 10) * 10;
    return { level: "moderate", distanceKm, gainM, flat: false, allowLong: false, headline: `Steady ${noun}: about ${distanceKm} km, gentle climbing`, detail: readiness.advice };
  }
  const distanceKm = clampKm(base * 1.25);
  const gainM = Math.min(1000, Math.round((distanceKm * CLIMB_PER_KM[mode]) / 10) * 10);
  return { level: "ready", distanceKm, gainM, flat: false, allowLong: true, headline: `Go long: up to ${distanceKm} km with ${gainM} m of climbing`, detail: readiness.advice };
}
