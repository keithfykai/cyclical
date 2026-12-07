// React hooks for the training module (and for the planner integration).
import { useMemo, useSyncExternalStore } from "react";
import { useAppState } from "../../app/store.ts";
import type { Mode } from "../../app/types.ts";
import { MODES } from "../../app/constants.ts";
import { usualDistance } from "./analytics.ts";
import { getTrainingData, subscribeTrainingData } from "./garminSync.ts";
import type { TrainingData } from "./garminSync.ts";
import { suggestTarget } from "./suggestion.ts";
import type { TargetSuggestion } from "./suggestion.ts";

export function useTrainingData(): TrainingData {
  return useSyncExternalStore(subscribeTrainingData, getTrainingData, getTrainingData);
}

/**
 * The planner's readiness suggestion for the current (or given) mode: recover → ~60 % of your usual
 * distance and flat; moderate → ~85 %, gentle climbing; ready → long and climbing allowed. Null
 * without Garmin readiness, in swim mode, or with nothing to scale from.
 */
export function useReadinessSuggestion(modeOverride?: Mode): TargetSuggestion | null {
  const readiness = useAppState((s) => s.garmin.readiness);
  const storeMode = useAppState((s) => s.mode);
  const { activities } = useTrainingData();
  const mode = modeOverride ?? storeMode;
  return useMemo(() => {
    const usualKm = mode === "swim" ? null : usualDistance(activities, mode);
    // Without a usual distance, scale from the mode's default rather than the current target:
    // scaling the target the user just applied would grow (or shrink) the suggestion every time.
    const baseKm = MODES[mode].def ?? 0;
    return suggestTarget({ readiness, mode, usualKm, currentKm: baseKm });
  }, [readiness, mode, activities]);
}
