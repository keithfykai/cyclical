// STUB. Planner module: port of app.js map, places/search, form, data, shelter, ride prefs, pools
// and gyms, elevation, routing, results, mode switch and profile (see ARCHITECTURE.md for the
// exact line ranges). Owns slots: planner.form, planner.pools, planner.routes, planner.elevation,
// planner.layers, planner.map, planner.gyms, planner.legend. Registers the "planner" service.
import { InSlot } from "../../app/slots.tsx";

export function Planner() {
  return (
    <>
      <InSlot name="planner.form"><p className="hint" data-stub="planner">Planner: route form (not ported yet).</p></InSlot>
      <InSlot name="planner.map"><div id="map" aria-label="Map" /></InSlot>
    </>
  );
}
