// Constants shared across modules (from app.js lines 9-27). Owned by the scaffold.
import type { LngLat } from "../lib/index.ts";
import type { Mode, ModeSettings } from "./types.ts";

export const SG_CENTRE: LngLat = [103.8198, 1.3521];
export const MAP_BOUNDS: [LngLat, LngLat] = [[103.45, 1.1], [104.2, 1.6]];

/** Approximate locations of the climbs Singapore riders use for hill training. */
export const CLIMBS: readonly { name: string; p: LngLat }[] = [
  { name: "Mount Faber Road", p: [103.8178, 1.2737] },
  { name: "South Buona Vista Road", p: [103.7857, 1.2893] },
  { name: "Rifle Range Road", p: [103.7795, 1.3426] },
  { name: "Old Upper Thomson Road", p: [103.8163, 1.3849] },
  { name: "Mandai Road", p: [103.7883, 1.4077] },
  { name: "Bukit Batok", p: [103.7642, 1.3497] },
];

/** Activity settings. Runs use Mapbox's walking profile and ignore the cycling-path preference. */
export const MODES: Readonly<Record<Mode, ModeSettings>> = {
  ride: { profile: "cycling", noun: "cycling", verb: "ride", floor: 3, rangeMin: 5, rangeMax: 150, def: 30, pathWeight: 0.6 },
  run: { profile: "walking", noun: "running", verb: "run", floor: 1, rangeMin: 1, rangeMax: 50, def: 10, pathWeight: 0 },
  // Swim mode is a pool finder: no route building.
  swim: { profile: null, noun: "swimming", verb: "swim" },
};
