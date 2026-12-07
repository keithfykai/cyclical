// STUB. Training module (NEW): Garmin connection, wellness and readiness, activity summaries and
// training features, using run_bro as the reference. Owns slots: training.panel, training.overlay.
// Writes store.garmin. Registers the "training" service.
import { InSlot } from "../../app/slots.tsx";

export function Training() {
  return <InSlot name="training.panel"><p className="hint" data-stub="training">Training and Garmin (not built yet).</p></InSlot>;
}
