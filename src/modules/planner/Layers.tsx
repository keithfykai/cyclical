// The Map layers card (app.html h-layers) and the route colour legend over the map (app.js
// updateLegend). Conditions reads layers.bail and layers.wx; the planner applies the rest.
import type { ReactNode } from "react";
import type { LayerVisibility } from "../../app/types.ts";
import { updateSlice, useAppState } from "../../app/store.ts";
import { InSlot } from "../../app/slots.tsx";
import { Card } from "../../shared/Card.tsx";
import { STORAGE_KEYS, writeStorage } from "../../shared/storage.ts";
import { useLocal } from "./plannerStore.ts";

function Toggle({ id, layer, swatch, children }: { id: string; layer: keyof LayerVisibility; swatch: string; children: ReactNode }) {
  const on = useAppState((s) => s.layers[layer]);
  return (
    <label className="toggle">
      <input
        type="checkbox" id={id} checked={on}
        onChange={(e) => {
          updateSlice("layers", { [layer]: e.target.checked });
          // The sheltered walkway layer is on by default; turning it off is remembered.
          if (layer === "shelter") writeStorage(STORAGE_KEYS.showShelterLayer, e.target.checked ? "1" : "0");
        }}
      />{" "}
      <span className={`swatch ${swatch}`}>{swatchEmoji[layer] ?? null}</span> {children}
    </label>
  );
}
const swatchEmoji: Partial<Record<keyof LayerVisibility, string>> = { pools: "🏊", gyms: "🏋️", bail: "🚏", wx: "⛅" };

export function LayersCard() {
  const parkingCount = useLocal((s) => s.parkingCount);
  return (
    <Card collapseKey="h-layers" headingId="h-layers" step="🗺️" stepIcon title="Map layers">
      <Toggle id="lyrPaths" layer="paths" swatch="sw-path">Cycling path network</Toggle>
      <Toggle id="lyrParking" layer="parking" swatch="sw-park">Bicycle parking</Toggle>
      <Toggle id="lyrPools" layer="pools" swatch="sw-wx">Public swimming pools</Toggle>
      <Toggle id="lyrGyms" layer="gyms" swatch="sw-wx">ActiveSG gyms</Toggle>
      <Toggle id="lyrRoads" layer="roads" swatch="sw-road">Main roads</Toggle>
      <Toggle id="lyrShelter" layer="shelter" swatch="sw-shelter">Sheltered walkways</Toggle>
      <Toggle id="lyrBail" layer="bail" swatch="sw-wx">Bail-out bus stops</Toggle>
      <Toggle id="lyrWx" layer="wx" swatch="sw-wx">2-hour forecast by area</Toggle>
      <p className="hint" id="parkingNote">
        {parkingCount !== null && (
          <>
            {`Bicycle parking shows the ${parkingCount} sites in the file you supplied, all around Hillview and Bukit Panjang. `}
            For island-wide racks, use the LTA DataMall <a href="https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html" target="_blank" rel="noopener">Bicycle Parking API</a>, which needs a DataMall account key.
          </>
        )}
      </p>
    </Card>
  );
}

export function Legend() {
  const mode = useAppState((s) => s.mode);
  const prefs = useAppState((s) => s.prefs);
  const sheltered = mode === "run" && prefs.preferShelter;
  const paths = mode === "ride" && prefs.preferPaths;
  const roads = mode === "ride" && prefs.preferRoads;
  const onText = sheltered ? "Sheltered walkway"
    : paths && roads ? "On cycling path or main road" : roads ? "On main road" : "On cycling path";
  const offText = sheltered ? "Open" : roads && !paths ? "Other road or path" : "Road or other path";
  return (
    <div className="legend" id="legend" aria-hidden="true" hidden={!(mode === "ride" || sheltered)}>
      <span><i className={`lg lg-on${sheltered ? " lg-shelter" : ""}`} /><span id="legendOn">{onText}</span></span>
      <span><i className="lg lg-off" /><span id="legendOff">{offText}</span></span>
    </div>
  );
}

export function LayerSlots() {
  return (
    <>
      <InSlot name="planner.layers"><LayersCard /></InSlot>
      <InSlot name="planner.legend"><Legend /></InSlot>
    </>
  );
}
