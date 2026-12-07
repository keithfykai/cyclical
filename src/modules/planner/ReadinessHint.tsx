// New: the Garmin readiness suggestion, shown in the Training target card. It never changes the
// target by itself: "Use this" applies it, "Dismiss" hides it for the rest of the day (Singapore
// time) or until the readiness level or activity changes.
import { useState } from "react";
import { getAppState, setAppState, useAppState } from "../../app/store.ts";
import { readStorage, STORAGE_KEYS, writeStorage } from "../../shared/storage.ts";
import { useReadinessSuggestion } from "../training/hooks.ts";
import { todaySg } from "../training/coachData.ts";
import { clampDistance } from "./actions.ts";

export function ReadinessHint() {
  const suggestion = useReadinessSuggestion();
  const mode = useAppState((s) => s.mode);
  const distanceKm = useAppState((s) => s.target.distanceKm);
  const gainM = useAppState((s) => s.target.gainM);
  const [dismissed, setDismissed] = useState(() => readStorage(STORAGE_KEYS.readinessHintDismissed));
  if (!suggestion) return null;
  const token = `${todaySg()}:${mode}:${suggestion.level}`;
  if (dismissed === token) return null;

  const applied = distanceKm === suggestion.distanceKm && gainM === suggestion.gainM;
  const apply = () => {
    setAppState((s) => ({
      target: {
        ...s.target,
        sliderMaxKm: Math.max(s.target.sliderMaxKm, suggestion.distanceKm),
        distanceKm: suggestion.distanceKm,
        gainM: suggestion.gainM,
      },
    }));
    // Point-to-point routes have a minimum distance: keep the original's clamp.
    if (getAppState().minDistanceKm) clampDistance();
  };
  const dismiss = () => {
    writeStorage(STORAGE_KEYS.readinessHintDismissed, token);
    setDismissed(token);
  };

  return (
    <div className="field tr-suggest readiness-hint" role="note" aria-label="Suggestion from your Garmin readiness">
      <b>{suggestion.headline}</b>
      <span className="hint">
        {suggestion.detail} Suggested from your Garmin readiness{suggestion.flat ? " (elevation 0 keeps the builder off the climbs)" : ""}.
      </span>
      <div className="readiness-hint-actions">
        {applied ? (
          <span className="hint">Using this suggestion.</span>
        ) : (
          <button type="button" className="secondary" onClick={apply}>
            Use {suggestion.distanceKm} km{suggestion.gainM ? `, ${suggestion.gainM} m` : suggestion.flat ? ", flat" : ""}
          </button>
        )}
        <button type="button" className="link-btn" onClick={dismiss}>Dismiss</button>
      </div>
    </div>
  );
}
