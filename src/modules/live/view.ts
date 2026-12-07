// Live session: constants and the pure text helpers of live.js (no DOM, no map), so they can be
// unit-tested (live.test.ts).
import type { Hazard, HazardSeverity } from "../../lib/index.ts";

export type ObstacleKind = "closed" | "flooded" | "works" | "other";

export const OBSTACLE_KINDS: Record<ObstacleKind, { label: string; emoji: string }> = {
  closed: { label: "Road or path closed", emoji: "⛔" },
  flooded: { label: "Flooded", emoji: "🌊" },
  works: { label: "Construction", emoji: "🚧" },
  other: { label: "Obstacle", emoji: "⚠️" },
};
export const isObstacleKind = (k: unknown): k is ObstacleKind =>
  typeof k === "string" && Object.prototype.hasOwnProperty.call(OBSTACLE_KINDS, k);

export const CLEARANCE = 80;          // a detour must stay this far from the hazard
export const MAX_DETOUR_TRIES = 6;    // Mapbox requests per detour
export const LEAVE_BEFORE = 500;      // leave the route this far before a hazard
export const REPORT_AHEAD = 50;       // "report here" pins the obstacle this far ahead of the rider
export const MIN_ACCURACY = 100;      // ignore GPS fixes less accurate than this, in metres
export const EVAL_EVERY = 10 * 1000;  // re-check hazards at most this often on position updates

export type Strategy = "auto" | "detour" | "shorten" | "shelter";
export type ProposalKind = Exclude<Strategy, "auto">;

/** live.js severityRank: lower is more urgent; no hazard ranks last. */
export const severityRank = (h: { severity: HazardSeverity } | null | undefined): number =>
  h ? { stop: 0, avoid: 1, caution: 2 }[h.severity] : 9;

/** What propose() does for a hazard when the strategy is "auto" (by severity). */
export function proposalKind(hazard: Hazard | null, strategy: Strategy = "auto"): ProposalKind {
  if (strategy !== "auto") return strategy;
  if (!hazard) return "shorten";
  return hazard.severity === "stop" ? "shelter" : hazard.severity === "avoid" ? "detour" : "shorten";
}

/** The busy line while a proposal is being worked out. */
export const busyText = (kind: ProposalKind): string =>
  `Working out a ${kind === "detour" ? "way around" : kind === "shelter" ? "route to shelter" : "shorter way to the finish"}…`;

/** The emoji in front of a hazard in the list. */
export function hazardEmoji(h: Hazard): string {
  if (h.kind === "lightning") return "⚡";
  if (h.kind === "rain") return "🌧️";
  if (h.kind === "flood") return "🌊";
  if (h.kind === "incident") return "🚨";
  return (Object.values(OBSTACLE_KINDS).find((k) => k.label === h.label) || { emoji: "⛔" }).emoji;
}

/** How far ahead a hazard is: blank (area-wide), "here" or "1.2 km". */
export const aheadText = (aheadM: number | null): string =>
  aheadM === null ? "" : aheadM < 50 ? "here" : `${(aheadM / 1000).toFixed(1)} km`;

/** #liveMeta. */
export const metaText = (active: boolean, doneM: number, remainingM: number, simulated: boolean): string =>
  active ? `${(doneM / 1000).toFixed(1)} km done · ${(remainingM / 1000).toFixed(1)} km to go${simulated ? " · demo" : ""}` : "";

/** #liveHint: the last message, or the default for the session's state. */
export function hintText(hint: string, active: boolean, onRoute: boolean): string {
  return hint || (active
    ? (onRoute ? "Watching the route ahead for lightning, heavy rain, floods and obstacles." : "You're off the route. Progress resumes when you rejoin it.")
    : "Start when you set off. The app follows you along this route and watches the weather and obstacles ahead.");
}

/** app.js finishName(): the finish box's text, or the start's for a loop. */
export function finishName(start: { label: string } | null, end: { label: string } | null): string {
  return end ? end.label || "your finish" : (start && start.label) || "your start";
}
