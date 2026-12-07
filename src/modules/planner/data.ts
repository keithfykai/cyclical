// Planner data: cycling paths and bicycle parking (app.js loadData, 388-408), sheltered walkways
// (409-438), main roads (465-495) and ActiveSG pools and gyms (511-529). The big GeoJSON objects
// are kept here (not in the reactive store); the indexes go into appRefs for other modules.
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import type { FacilityCollection, FacilityKind } from "../../app/types.ts";
import { appRefs, setAppState } from "../../app/store.ts";
import { dataUrl } from "../../shared/html.ts";
import { setLocal } from "./plannerStore.ts";

export interface LineFeature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: { type: "LineString"; coordinates: LngLat[] } | { type: "MultiLineString"; coordinates: LngLat[][] };
}
export interface LineCollection {
  type: "FeatureCollection";
  features: LineFeature[];
}
export interface ParkingCollection {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: { description: string; rackType: string; rackCount: number; sheltered: boolean | string };
    geometry: { type: "Point"; coordinates: LngLat };
  }[];
}

/** The GeoJSON the map layers draw. addLayers() reads these when a style (re)loads. */
export const geo: {
  paths: LineCollection | null;
  parking: ParkingCollection | null;
  shelter: LineCollection | null;
  roads: LineCollection | null;
} = { paths: null, parking: null, shelter: null, roads: null };

/** Set by the map module: push data into a source if it exists (app.js setData). */
let setDataHook: (id: string, data: unknown) => void = () => {};
export function onSetData(fn: (id: string, data: unknown) => void): void { setDataHook = fn; }

async function getJson<T>(path: string, checkOk = false): Promise<T> {
  const r = await fetch(dataUrl(path));
  if (checkOk && !r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** app.js loadData(): cycling paths (index + snapping grid) and bicycle parking. */
export async function loadData(): Promise<void> {
  const [paths, parking] = await Promise.all([
    getJson<LineCollection>("data/cycling-paths.geojson"),
    getJson<ParkingCollection>("data/bicycle-parking.geojson"),
  ]);
  geo.paths = paths;
  geo.parking = parking;
  const lines = paths.features.map((f) => f.geometry.coordinates as LngLat[]);
  appRefs.segIndex = L.buildSegmentIndex(lines);
  const verts: LngLat[] = [];
  for (const line of lines) for (let i = 0; i < line.length; i += 2) verts.push(line[i]);
  appRefs.vertexGrid = L.buildPointGrid(verts);
  setDataHook("paths", paths);
  setDataHook("parking", parking);
  setLocal({ parkingCount: parking.features.length });
  setAppState({ pathsLoaded: true });
}

/** MultiLineString features → lines, index, and a grid of every second vertex plus each line's end. */
function indexLines(g: LineCollection) {
  const lines: LngLat[][] = [];
  for (const f of g.features) {
    if (f.geometry.type === "MultiLineString") for (const l of f.geometry.coordinates) lines.push(l);
    else lines.push(f.geometry.coordinates);
  }
  const verts: LngLat[] = [];
  for (const l of lines) { for (let i = 0; i < l.length; i += 2) verts.push(l[i]); verts.push(l[l.length - 1]); }
  return { segIndex: L.buildSegmentIndex(lines), vertexGrid: L.buildPointGrid(verts) };
}

// Covered linkways, corridors, void decks and overhead bridges from the Coway Map walk network
// (ODbL; built by scripts/prepare_sheltered.py). Loaded only when a run or the map layer needs it.
let shelterLoading: Promise<void> | null = null;
export function loadShelter(): Promise<void> {
  if (appRefs.shelter) return Promise.resolve();
  if (!shelterLoading) {
    shelterLoading = getJson<LineCollection>("data/sheltered-walkways.geojson", true)
      .then((g) => {
        geo.shelter = g;
        appRefs.shelter = indexLines(g);
        setDataHook("shelter", g);
      })
      .catch((err: unknown) => { shelterLoading = null; throw err; });
  }
  return shelterLoading;
}

// Main roads are OSM trunk, primary and secondary roads (data/main-roads.geojson, built by
// scripts/prepare_main_roads.py). Expressways are excluded: cycling on them is illegal.
let roadsLoading: Promise<void> | null = null;
export function loadRoads(): Promise<void> {
  if (appRefs.roads) return Promise.resolve();
  if (!roadsLoading) {
    roadsLoading = getJson<LineCollection>("data/main-roads.geojson", true)
      .then((g) => {
        geo.roads = g;
        appRefs.roads = indexLines(g);
        setDataHook("roads", g);
      })
      .catch((err: unknown) => { roadsLoading = null; throw err; });
  }
  return roadsLoading;
}

// ---------- ActiveSG pools and gyms ----------
// Locations only: ActiveSG's live crowd levels sit behind bot protection with no open feed,
// so each facility links to ActiveSG's own crowd page instead.
export const CROWD_URL = "https://activesg.gov.sg/gym-pool-crowd";
export const FACILITIES: Record<FacilityKind, { file: string; emoji: string; noun: string; limit: number }> = {
  pool: { file: "data/swimming-pools.geojson", emoji: "🏊", noun: "pools", limit: Infinity },
  gym: { file: "data/gyms.geojson", emoji: "🏋️", noun: "gyms", limit: 5 },
};

export async function loadFacilities(kind: FacilityKind): Promise<void> {
  const fc = await getJson<FacilityCollection>(FACILITIES[kind].file);
  setAppState((s) => ({ facilities: { ...s.facilities, [kind]: fc } }));
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
