// The Mapbox map (app.js 40-130 and 146-183): the theme-following style, the planner's sources and
// layers in their original order (paths, alts, route casing, route, the empty homeleg that
// conditions fills, roads and shelter under alts, parking), the zoom-low class and the click and
// hover listeners.
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource, Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import type { AppState } from "../../app/types.ts";
import { CFG } from "../../config.ts";
import { MAP_BOUNDS, SG_CENTRE } from "../../app/constants.ts";
import { appRefs, getAppState } from "../../app/store.ts";
import { escapeHtml } from "../../shared/html.ts";
import { geo, onSetData } from "./data.ts";

export const css = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const empty = () => ({ type: "FeatureCollection" as const, features: [] as unknown[] });

// The map follows the app's theme (dark by default), not the system setting.
const isDark = () => document.documentElement.dataset.theme !== "light";
export const styleUrl = () => (isDark() ? "mapbox://styles/mapbox/dark-v11" : "mapbox://styles/mapbox/light-v11");

export function setData(id: string, data: unknown): void {
  const map = appRefs.map;
  const src = map && (map.getSource(id) as GeoJSONSource | undefined);
  if (src) src.setData(data as Parameters<GeoJSONSource["setData"]>[0]);
}
onSetData(setData);

// ---------- Route features ----------
export function altFeatures(s: AppState = getAppState()) {
  return {
    type: "FeatureCollection" as const,
    features: s.mode === "swim" ? [] : s.routes.flatMap((r, i) => i === s.selected ? [] : [{
      type: "Feature" as const, properties: { idx: i }, geometry: { type: "LineString" as const, coordinates: r.coords },
    }]),
  };
}

export function selectedFeatures(s: AppState = getAppState()) {
  const r = s.mode === "swim" ? null : s.routes[s.selected];
  if (!r) return empty();
  if (r.sheltered) {
    // Sheltered runs: covered stretches in the shelter colour, open stretches in the "off" colour.
    const features = L.flagRuns(r.samples, r.flags).map((f) => ({ ...f, properties: { ...f.properties, sh: f.properties.on } }));
    return { type: "FeatureCollection" as const, features };
  }
  // Other runs are drawn in one colour: the cycling-path split only matters for rides.
  const flags = r.mode === "run" ? r.flags.map(() => true) : r.flags;
  return { type: "FeatureCollection" as const, features: L.flagRuns(r.samples, flags) };
}

// ---------- Layers ----------
type GeoData = Parameters<GeoJSONSource["setData"]>[0];

function addLayers(map: MapboxMap): void {
  const { layers } = getAppState();
  const vis = (on: boolean) => (on ? "visible" : "none") as "visible" | "none";
  const src = (id: string, data: unknown) => { if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: data as GeoData }); };
  const has = (id: string) => !!map.getLayer(id);
  src("paths", geo.paths || empty());
  if (!has("paths")) map.addLayer({
    id: "paths", type: "line", source: "paths",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis(layers.paths) },
    paint: {
      "line-color": css("--network"), "line-opacity": 0.35,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2.5, 17, 5],
    },
  });
  src("alts", altFeatures());
  if (!has("alts")) map.addLayer({
    id: "alts", type: "line", source: "alts",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--muted"), "line-width": 3, "line-opacity": 0.45, "line-dasharray": [0.6, 1.6] },
  });
  src("route", selectedFeatures());
  if (!has("route-casing")) map.addLayer({
    id: "route-casing", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--surface"), "line-width": 9 },
  });
  if (!has("route")) map.addLayer({
    id: "route", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    // Sheltered runs colour their covered stretches; rides colour their cycling-path stretches.
    paint: { "line-color": ["case", ["==", ["get", "sh"], true], css("--shelter"), ["get", "on"], css("--route"), css("--off")], "line-width": 5 },
  });
  // Getting home's leg: created empty here to keep the original stacking; conditions fills it.
  src("homeleg", empty());
  if (!has("homeleg")) map.addLayer({
    id: "homeleg", type: "line", source: "homeleg",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": css("--park"), "line-width": 4, "line-opacity": 0.85, "line-dasharray": [1, 1.5] },
  });
  src("roads", geo.roads || empty());
  if (!has("roads")) map.addLayer({
    id: "roads", type: "line", source: "roads",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis(layers.roads) },
    paint: {
      "line-color": css("--road"), "line-opacity": 0.55,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2.5, 17, 5],
    },
  }, "alts");
  src("shelter", geo.shelter || empty());
  if (!has("shelter")) map.addLayer({
    id: "shelter", type: "line", source: "shelter",
    layout: { "line-cap": "round", "line-join": "round", visibility: vis(layers.shelter) },
    paint: {
      "line-color": css("--shelter"), "line-opacity": 0.75,
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 2.5, 17, 5],
    },
  }, "alts");
  src("parking", geo.parking || empty());
  if (!has("parking")) map.addLayer({
    id: "parking", type: "circle", source: "parking",
    layout: { visibility: vis(layers.parking) },
    paint: {
      "circle-color": css("--park"), "circle-stroke-color": "#ffffff", "circle-stroke-width": 2,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4, 15, 8],
    },
  });
}

export function setVisibility(layer: string, on: boolean): void {
  const map = appRefs.map;
  if (map && map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", on ? "visible" : "none");
}

/** The clicked feature. (@types/geojson isn't installed, so mapbox's GeoJSONFeature lacks these fields.) */
interface ClickedFeature {
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown> | null;
}
const firstFeature = (e: MapMouseEvent): ClickedFeature | null =>
  (e.features && e.features.length ? (e.features[0] as unknown as ClickedFeature) : null);

export interface MapHandlers {
  /** A style finished loading and the planner's layers were (re)added. */
  onStyleLoad: () => void;
  /** A click on the map outside the parking and alternative-route layers. */
  onClick: (p: LngLat) => void;
  /** A click on an alternative route line. */
  onAltClick: (idx: number) => void;
}

/** Create the map in `container`. Returns null (and reports why) when the token is missing. */
export function createMap(container: HTMLElement, h: MapHandlers): MapboxMap | null {
  if (!CFG.MAPBOX_TOKEN) return null;
  mapboxgl.accessToken = CFG.MAPBOX_TOKEN;
  const map = new mapboxgl.Map({
    container, style: styleUrl(), center: SG_CENTRE, zoom: 11.2,
    maxBounds: MAP_BOUNDS,
  });
  map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
  map.addControl(new mapboxgl.ScaleControl({ unit: "metric", maxWidth: window.innerWidth <= 760 ? 56 : 90 }), "bottom-right");

  map.on("style.load", () => { addLayers(map); h.onStyleLoad(); });

  const syncZoomClass = () => map.getContainer().classList.toggle("zoom-low", map.getZoom() < 12);
  map.on("zoom", syncZoomClass);
  syncZoomClass();

  // Layer listeners are registered once the first style has its layers, and survive style swaps.
  map.once("load", () => {
    map.on("click", "parking", (e: MapMouseEvent) => {
      const f = firstFeature(e);
      if (!f || f.geometry.type !== "Point") return;
      const p = f.properties || {};
      new mapboxgl.Popup({ offset: 10 })
        .setLngLat(f.geometry.coordinates as LngLat)
        .setHTML(`<strong>${escapeHtml(p.description)}</strong>${escapeHtml(p.rackType)} · ${escapeHtml(String(p.rackCount ?? ""))} spaces${p.sheltered === true || p.sheltered === "true" ? " · sheltered" : ""}`)
        .addTo(map);
    });
    map.on("click", "alts", (e: MapMouseEvent) => {
      const f = firstFeature(e);
      const idx = f && f.properties ? f.properties.idx : undefined;
      if (typeof idx === "number" && Number.isInteger(idx)) h.onAltClick(idx);
    });
    for (const id of ["parking", "alts"]) {
      map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
    }
  });
  map.on("click", (e: MapMouseEvent) => {
    const hits = map.queryRenderedFeatures(e.point, { layers: ["parking", "alts"].filter((l) => map.getLayer(l)) });
    if (hits.length) return;
    h.onClick([e.lngLat.lng, e.lngLat.lat]);
  });
  return map;
}
