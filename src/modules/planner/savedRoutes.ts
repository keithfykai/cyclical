// Saved routes, kept in the signed-in athlete's account: users/{uid}/routes/{slot}. There are 50
// slots, r00 to r49, so the 50-route limit holds in the database rules too, not only in the app.
// Each document keeps what's needed to rebuild the route (its path as an encoded polyline, mode,
// laps) plus what the list shows; opening one runs it through analyse() again for elevation and
// path coverage.
import { useSyncExternalStore } from "react";
import mapboxgl from "mapbox-gl";
import { appRefs, getAppState, setAppState } from "../../app/store.ts";
import type { Route, RouteMode } from "../../app/types.ts";
import { openView } from "../../app/views.ts";
import { CFG } from "../../config.ts";
import * as L from "../../lib/index.ts";
import { loadFirebase } from "../../services/firebase/firebase.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";
import { expandSection } from "../../shared/Card.tsx";
import { selectRoute, setMode, status } from "./actions.ts";
import { analyse } from "./routing.ts";

export const MAX_SAVED = 50;
export const MAX_NAME = 80;
const SLOTS = Array.from({ length: MAX_SAVED }, (_, i) => `r${String(i).padStart(2, "0")}`);

export interface SavedRoute {
  id: string;
  name: string;
  mode: RouteMode;
  /** Metres. */
  distance: number;
  gain: number;
  coords: string;
  laps?: number;
  label?: string;
  createdAt: number;
}
interface State { uid: string | null; list: SavedRoute[]; loading: boolean; error: string | null; busy: string | null }

let state: State = { uid: null, list: [], loading: false, error: null, busy: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const l of [...listeners]) l(); };
export const subscribeSaved = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getSaved = () => state;
export function useSavedRoutes(): State { return useSyncExternalStore(subscribeSaved, getSaved, getSaved); }

const fb = (): Promise<FirebaseHandles> => loadFirebase(CFG.FIREBASE_EMULATORS);
const col = (h: FirebaseHandles, uid: string) => h.F.collection(h.db, "users", uid, "routes");
const errText = (err: unknown) => {
  const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
  return code === "permission-denied" ? "Your account refused this. Sign out and in, then try again." : code === "unavailable" ? "You seem to be offline. Try again when you're connected." : "Couldn't reach your account. Try again.";
};

/** A route's fingerprint, to tell whether it's already saved. */
export const routeKey = (mode: string, coords: string) => `${mode}:${coords.length}:${coords.slice(0, 40)}:${coords.slice(-40)}`;

/** A clean name: no control characters, at most 80 characters. */
export const cleanName = (name: string): string => name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** "East Coast Park · 30 km ride" from the start's label, the distance and the mode. */
export function defaultName(r: Pick<Route, "distance" | "mode" | "laps">, start: string | null | undefined): string {
  const where = (start || "").split(",")[0].trim();
  const what = `${(r.distance / 1000).toFixed(r.distance < 10_000 ? 1 : 0)} km ${r.mode === "run" ? "run" : "ride"}${r.laps && r.laps > 1 ? ` (${r.laps} laps)` : ""}`;
  return cleanName(where && where !== "set on the map" ? `${where} · ${what}` : what);
}

/** The first free slot, or null when all 50 are used. */
export function freeSlot(used: readonly string[]): string | null {
  return SLOTS.find((s) => !used.includes(s)) ?? null;
}

/** Load the account's routes (called when the signed-in account changes). */
export async function syncSavedRoutes(uid: string | null): Promise<void> {
  if (uid === state.uid && (state.loading || state.list.length || !uid)) return;
  set({ uid, list: [], error: null, loading: !!uid });
  if (!uid) return;
  try {
    const h = await fb();
    const snap = await h.F.getDocs(col(h, uid));
    if (state.uid !== uid) return;
    const list: SavedRoute[] = [];
    snap.forEach((d) => {
      const x = d.data() as Record<string, unknown>;
      if (typeof x.coords !== "string" || typeof x.name !== "string") return;
      const at = x.createdAt as { toMillis?: () => number } | undefined;
      list.push({ id: d.id, name: x.name, mode: x.mode === "run" ? "run" : "ride", distance: Number(x.distance) || 0, gain: Number(x.gain) || 0, coords: x.coords, laps: typeof x.laps === "number" ? x.laps : undefined, label: typeof x.label === "string" ? x.label : undefined, createdAt: at?.toMillis?.() ?? 0 });
    });
    set({ list: list.sort((a, b) => b.createdAt - a.createdAt), loading: false });
  } catch (err) {
    if (state.uid === uid) set({ loading: false, error: errText(err) });
  }
}

/** Save the selected route. Returns an error message, or null when saved. */
export async function saveRoute(r: Route, name: string): Promise<string | null> {
  const uid = state.uid;
  if (!uid) return "Sign in to save routes.";
  const slot = freeSlot(state.list.map((x) => x.id));
  if (!slot) return `You have ${MAX_SAVED} saved routes, the most an account can keep. Delete one to make room.`;
  const coords = L.encodePolyline(r.coords);
  if (coords.length > 300_000) return "This route is too long to save.";
  const doc: Record<string, unknown> = { name: cleanName(name) || defaultName(r, null), mode: r.mode, distance: Math.round(r.distance), gain: Math.round(r.gain), coords };
  if (r.laps && r.laps > 1) doc.laps = r.laps;
  if (r.label) doc.label = String(r.label).slice(0, 40);
  set({ busy: slot });
  try {
    const h = await fb();
    await h.F.setDoc(h.F.doc(col(h, uid), slot), { ...doc, createdAt: h.F.serverTimestamp(), updatedAt: h.F.serverTimestamp() });
    set({ list: [{ id: slot, ...(doc as Omit<SavedRoute, "id" | "createdAt">), createdAt: Date.now() }, ...state.list], busy: null });
    return null;
  } catch (err) {
    set({ busy: null });
    return errText(err);
  }
}

export async function renameRoute(id: string, name: string): Promise<string | null> {
  const uid = state.uid, clean = cleanName(name);
  if (!uid || !clean) return clean ? "Sign in to rename routes." : "Give the route a name.";
  set({ busy: id });
  try {
    const h = await fb();
    await h.F.updateDoc(h.F.doc(col(h, uid), id), { name: clean, updatedAt: h.F.serverTimestamp() });
    set({ list: state.list.map((x) => (x.id === id ? { ...x, name: clean } : x)), busy: null });
    return null;
  } catch (err) {
    set({ busy: null });
    return errText(err);
  }
}

export async function deleteRoute(id: string): Promise<string | null> {
  const uid = state.uid;
  if (!uid) return "Sign in to delete routes.";
  set({ busy: id });
  try {
    const h = await fb();
    await h.F.deleteDoc(h.F.doc(col(h, uid), id));
    set({ list: state.list.filter((x) => x.id !== id), busy: null });
    return null;
  } catch (err) {
    set({ busy: null });
    return errText(err);
  }
}

/** Show a saved route on the map as the current route, ready for its profile, GPX or a live session. */
export async function openSaved(s: SavedRoute): Promise<void> {
  const coords = L.decodePolyline(s.coords);
  if (!coords || coords.length < 2) { status("This saved route couldn't be read.", true); return; }
  openView("routes");
  if (getAppState().mode !== s.mode) setMode(s.mode);
  const route = await analyse({ coords, distance: s.distance, label: s.label, laps: s.laps }, s.mode);
  setAppState({ routes: [route], selected: 0 });
  expandSection("results");
  status(`Showing your saved route “${s.name}”.`);
  selectRoute(0);
  const map = appRefs.map;
  if (map) {
    const b = new mapboxgl.LngLatBounds();
    coords.forEach((c) => b.extend(c));
    setTimeout(() => map.fitBounds(b, { padding: 50, duration: 700 }), 60);
  }
}
