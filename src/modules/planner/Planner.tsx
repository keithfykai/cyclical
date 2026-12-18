// Planner module: port of app.js map, places, form, data, shelter, ride prefs, pools and gyms,
// elevation, routing, results, mode switch and profile (see ARCHITECTURE.md for the exact line
// ranges). Owns slots planner.form, planner.pools, planner.routes, planner.elevation,
// planner.layers, planner.map, planner.gyms and planner.legend, and registers the "planner" service.
import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import type { LngLat } from "../../lib/index.ts";
import type { AppState } from "../../app/types.ts";
import { appRefs, registerService, setAppState, subscribeAppState, useAppState, getAppState } from "../../app/store.ts";
import { InSlot } from "../../app/slots.tsx";
import { markerEl } from "../../shared/places.ts";
import { errorMessage, loadData, loadFacilities, loadRoads, loadShelter } from "./data.ts";
import { altFeatures, createMap, selectedFeatures, setData, setVisibility, styleUrl } from "./mapView.ts";
import { onMapClick, plannerService, selectRoute, setPlace, status } from "./actions.ts";
import { getLocal, setLocal, useLocal } from "./plannerStore.ts";
import { PlannerForm } from "./PlannerForm.tsx";
import { FacilitySlots } from "./Facilities.tsx";
import { ResultsSlots } from "./Results.tsx";
import { SavedRouteSlots } from "./SavedRoutes.tsx";
import { LayerSlots } from "./Layers.tsx";

/** Create the map once its slot element exists; StrictMode-safe (the cleanup removes it). */
function useMap(container: HTMLDivElement | null): void {
  useEffect(() => {
    if (!container) return;
    const map = createMap(container, {
      onStyleLoad: () => setAppState((s) => ({ mapReady: true, mapStyleVersion: s.mapStyleVersion + 1 })),
      onClick: onMapClick,
      onAltClick: (idx) => selectRoute(idx),
    });
    if (!map) {
      status("The map library or Mapbox token is missing. Check your internet connection and config.js.", true);
      return;
    }
    appRefs.map = map;
    return () => {
      map.remove();
      if (appRefs.map === map) appRefs.map = null;
      setAppState({ mapReady: false });
    };
  }, [container]);

  // The map follows the app's theme: a theme switch swaps the style (layers are re-added on style.load).
  const theme = useAppState((s) => s.theme);
  const applied = useRef(theme);
  useEffect(() => {
    if (applied.current === theme) return;
    applied.current = theme;
    appRefs.map?.setStyle(styleUrl());
  }, [theme]);
}

/** The draggable S / F marker for a start or finish. */
function usePinMarker(kind: "start" | "end"): void {
  const p = useAppState((s) => (s[kind] ? (s[kind] as { p: LngLat }).p : null));
  const mapReady = useAppState((s) => s.mapReady);
  const marker = useRef<{ m: mapboxgl.Marker; map: mapboxgl.Map } | null>(null);
  useEffect(() => {
    const map = appRefs.map;
    let cur = marker.current;
    if (cur && (cur.map !== map || !p)) { cur.m.remove(); marker.current = cur = null; }
    if (!map || !p) return;
    if (!cur) {
      const m = new mapboxgl.Marker({ element: markerEl(kind), draggable: true }).setLngLat(p).addTo(map);
      m.on("dragend", () => { const ll = m.getLngLat(); setPlace(kind, [ll.lng, ll.lat]); });
      marker.current = { m, map };
    } else cur.m.setLngLat(p);
  }, [kind, p, mapReady]);
  useEffect(() => () => { marker.current?.m.remove(); marker.current = null; }, []);
}

/** Keep the route and alternative-route sources in step with the store (app.js selectRoute/setMode). */
function useRouteSources(): void {
  useEffect(() => {
    let last: Pick<AppState, "routes" | "selected" | "mode"> | null = null;
    const sync = () => {
      const s = getAppState();
      if (last && last.routes === s.routes && last.selected === s.selected && last.mode === s.mode) return;
      last = { routes: s.routes, selected: s.selected, mode: s.mode };
      setData("alts", altFeatures(s));
      setData("route", selectedFeatures(s));
    };
    sync();
    return subscribeAppState(sync);
  }, []);
}

/** Layer visibility and the optional layers' data (app.js syncShelterLayer / syncRoadsLayer). */
function useLayerSync(): void {
  const layers = useAppState((s) => s.layers);
  const styleVersion = useAppState((s) => s.mapStyleVersion);
  const settled = useLocal((s) => s.dataSettled);
  useEffect(() => { setVisibility("paths", layers.paths); }, [layers.paths, styleVersion]);
  useEffect(() => { setVisibility("parking", layers.parking); }, [layers.parking, styleVersion]);
  useEffect(() => {
    setVisibility("shelter", layers.shelter);
    if (layers.shelter && settled) loadShelter().catch((err) => status(`Could not load sheltered walkways: ${errorMessage(err)}`, true));
  }, [layers.shelter, settled, styleVersion]);
  useEffect(() => {
    setVisibility("roads", layers.roads);
    if (layers.roads && settled) loadRoads().catch((err) => status(`Could not load main roads: ${errorMessage(err)}`, true));
  }, [layers.roads, settled, styleVersion]);
}

let booted = false;
/** app.js boot (1743-1751): paths and parking, then the optional layers; pools and gyms. Once per page. */
function boot(): void {
  if (booted) return;
  booted = true;
  loadData()
    .catch((err) => status(`Could not load the cycling path data: ${errorMessage(err)}`, true))
    .then(() => setLocal({ dataSettled: true })); // optional layers after the main data, when they're on
  loadFacilities("pool").catch((err) => setLocal({ facilityError: { ...getLocal().facilityError, pool: `Could not load the pool list: ${errorMessage(err)}` } }));
  loadFacilities("gym").catch((err) => setLocal({ facilityError: { ...getLocal().facilityError, gym: `Could not load the gym list: ${errorMessage(err)}` } }));
}

export function Planner() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useMap(container);
  usePinMarker("start");
  usePinMarker("end");
  useRouteSources();
  useLayerSync();
  useEffect(() => registerService("planner", plannerService), []);
  useEffect(boot, []);

  return (
    <>
      <InSlot name="planner.form"><PlannerForm /></InSlot>
      <InSlot name="planner.map"><div id="map" aria-label="Map" ref={setContainer} /></InSlot>
      <FacilitySlots />
      <ResultsSlots />
      <SavedRouteSlots />
      <LayerSlots />
    </>
  );
}
