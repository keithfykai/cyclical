// The planner page's cross-module state: a tiny external store read with useSyncExternalStore
// (no dependencies), plus non-reactive refs and a service registry. OWNED BY THE SCAFFOLD: module
// agents use the exported hooks and functions but must not edit this file or types.ts. Need a new
// field? Report it.
//
//   const mode = useAppState((s) => s.mode);            // re-renders when mode changes
//   setAppState({ mode: "run" });                        // shallow merge at the top level
//   setAppState((s) => ({ prefs: { ...s.prefs, preferRoads: true } }));
//   appRefs.map?.flyTo(...)                              // non-reactive handles
//   registerService("planner", api)                      // in the owning module, once
//   getService("planner")?.buildRoute("ride", 40, 0)     // from anywhere
//
// Selectors must return existing values (s.prefs, s.routes[s.selected]); don't build new objects
// or arrays inside a selector, or the component re-renders forever. Combine in the component.
import { useSyncExternalStore } from "react";
import type { AppRefs, AppState, GarminState, ServiceName, Services } from "./types.ts";
import { MODES } from "./constants.ts";
import { STORAGE_KEYS, readJson, readStorage } from "../shared/storage.ts";
import { currentTheme } from "../theme/theme.ts";

const emptyGarmin = (): GarminState => ({
  connected: false, intervals: false, syncing: false, lastSync: null, error: null, readiness: null, wellness: [], activities: null,
});

/** The first state, including the saved preferences the original restored at boot. */
export function initialState(): AppState {
  const ride = readJson<{ paths?: boolean; roads?: boolean }>(STORAGE_KEYS.ridePrefs);
  const hasDom = typeof document !== "undefined";
  const preferRoads = !!(ride && ride.roads);
  return {
    mode: "ride",
    start: null, end: null, home: null, pick: null,
    target: { distanceKm: MODES.ride.def as number, gainM: 0, sliderMaxKm: MODES.ride.rangeMax as number },
    prefs: {
      speedKmh: 22,
      paceText: "6:00",
      preferPaths: ride && typeof ride.paths === "boolean" ? ride.paths : true,
      preferRoads,
      preferShelter: readStorage(STORAGE_KEYS.preferShelter) === "1",
    },
    layers: {
      paths: true, parking: true, pools: false, gyms: false,
      roads: preferRoads, // app.js boot: the main roads layer starts on when main roads are preferred
      shelter: readStorage(STORAGE_KEYS.showShelterLayer) !== "0",
      bail: true, wx: true,
    },
    routes: [], selected: 0, want: null,
    status: { text: "", error: false }, building: false, minDistanceKm: null,
    pathsLoaded: false,
    facilities: { pool: null, gym: null },
    wx2: null, wx24: null,
    live: { rain: null, lightning: null, flood: null, errors: [] },
    liveSummary: null,
    busStops: null, busStopsError: null, homeLeg: null, bailOuts: [],
    incidents: [], liveActive: false,
    collapsed: {},
    view: "activities",
    coachOpen: false, gymPanelOpen: false,
    theme: hasDom ? currentTheme() : "dark",
    mapReady: false, mapStyleVersion: 0,
    user: null, accountReady: false,
    garmin: emptyGarmin(),
  };
}

// ---------- The store ----------

let state: AppState = initialState();
const listeners = new Set<() => void>();

export function getAppState(): AppState {
  return state;
}

export type Patch = Partial<AppState> | ((s: AppState) => Partial<AppState>);

/** Shallow-merge a patch into the state and notify subscribers (no-op when nothing changed). */
export function setAppState(patch: Patch): void {
  const p = typeof patch === "function" ? patch(state) : patch;
  let changed = false;
  for (const k of Object.keys(p) as (keyof AppState)[]) {
    if (!Object.is(state[k], p[k])) { changed = true; break; }
  }
  if (!changed) return;
  state = { ...state, ...p };
  for (const l of [...listeners]) l();
}

export function subscribeAppState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Read a slice of the state; re-renders when the selected value changes (Object.is). */
export function useAppState<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribeAppState, () => selector(state), () => selector(state));
}

/** Convenience: update one nested slice, e.g. updateSlice("prefs", { preferRoads: true }). */
export function updateSlice<K extends "target" | "prefs" | "layers" | "status" | "facilities" | "live" | "collapsed" | "garmin">(
  key: K, patch: Partial<AppState[K]>,
): void {
  setAppState((s) => ({ [key]: { ...s[key], ...patch } } as Partial<AppState>));
}

/** Test helper: back to the initial state, refs and services cleared. */
export function resetAppStore(): void {
  state = initialState();
  for (const k of Object.keys(appRefs) as (keyof AppRefs)[]) appRefs[k] = null;
  services.clear();
  for (const l of [...listeners]) l();
}

// Follow theme switches (theme.ts dispatches "themechange", also for other tabs).
if (typeof window !== "undefined") {
  window.addEventListener("themechange", () => setAppState({ theme: currentTheme() }));
}

// ---------- Non-reactive refs ----------

export const appRefs: AppRefs = {
  map: null, segIndex: null, vertexGrid: null, shelter: null, roads: null, stopGrid: null, pickCb: null,
};

// ---------- Services ----------

const services = new Map<ServiceName, Services[ServiceName]>();
const serviceListeners = new Set<() => void>();
let serviceVersion = 0;

/** Register a module's service (once, from its top-level component's effect). Returns an unregister function. */
export function registerService<K extends ServiceName>(name: K, impl: Services[K]): () => void {
  services.set(name, impl);
  serviceVersion++;
  for (const l of [...serviceListeners]) l();
  return () => {
    if (services.get(name) === impl) {
      services.delete(name);
      serviceVersion++;
      for (const l of [...serviceListeners]) l();
    }
  };
}

/** A module's service, or null if it hasn't registered (yet). Use in event handlers and effects. */
export function getService<K extends ServiceName>(name: K): Services[K] | null {
  return (services.get(name) as Services[K] | undefined) ?? null;
}

/** A module's service as a hook: re-renders when it registers or goes away. */
export function useService<K extends ServiceName>(name: K): Services[K] | null {
  useSyncExternalStore(
    (cb) => { serviceListeners.add(cb); return () => serviceListeners.delete(cb); },
    () => serviceVersion,
    () => serviceVersion,
  );
  return getService(name);
}

// ---------- Derived helpers (pure, safe in selectors' callers) ----------

/** The selected route, or null (swim mode has none). */
export const selectedRoute = (s: AppState) => (s.mode === "swim" ? null : s.routes[s.selected] || null);
/** The finish: the end point, or the start for a loop (app.js finishPoint()). */
export const finishPlace = (s: AppState) => s.end || s.start;
