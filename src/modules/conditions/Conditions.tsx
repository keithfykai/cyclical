// STUB. Conditions module: port of app.js Getting home, Bail-out points, Weather and Live now
// (see ARCHITECTURE.md for the exact line ranges). Owns slots: conditions.banner,
// conditions.bailouts, conditions.home, conditions.weather. Registers the "conditions" service.
import { InSlot } from "../../app/slots.tsx";

export function Conditions() {
  return (
    <InSlot name="conditions.weather"><p className="hint" data-stub="conditions">Conditions: weather, getting home and bail-out points (not ported yet).</p></InSlot>
  );
}
