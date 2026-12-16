// Planner-private UI state that no other module reads: the minimum-distance note, the parking
// count for the Map layers note, facility load errors and the gym list's "show all" toggle.
// Same tiny external-store pattern as src/app/store.ts.
import { useSyncExternalStore } from "react";
import type { FacilityKind } from "../../app/types.ts";

export interface PlannerLocal {
  /** #distNote: null hides it. */
  distNote: string | null;
  /** Number of bicycle parking sites, once loaded (#parkingNote). */
  parkingCount: number | null;
  /** "Could not load the pool list: …" replaces the hint text when loading fails. */
  facilityError: Record<FacilityKind, string | null>;
  /** app.js state.gymShowAll. */
  gymShowAll: boolean;
  /** A note shown under the route list, such as hill repeats for a climbing target. */
  resultNote: string | null;
  /** loadData() has settled (success or failure): the optional layers may load now (app.js boot). */
  dataSettled: boolean;
}

let local: PlannerLocal = {
  distNote: null,
  parkingCount: null,
  facilityError: { pool: null, gym: null },
  gymShowAll: false,
  resultNote: null,
  dataSettled: false,
};
const listeners = new Set<() => void>();

export const getLocal = (): PlannerLocal => local;

export function setLocal(patch: Partial<PlannerLocal>): void {
  local = { ...local, ...patch };
  for (const l of [...listeners]) l();
}

export function useLocal<T>(selector: (s: PlannerLocal) => T): T {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => selector(local),
    () => selector(local),
  );
}
