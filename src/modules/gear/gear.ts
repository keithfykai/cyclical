// Sports gear (bikes, shoes, wetsuits…) and how far each has gone. An item counts the distance of
// synced workouts of its sport from the day it was added, but only while it's the main item for
// that sport (one main bike, one main pair of shoes…), plus the distance it already had. Kept in
// this browser, and in the account when signed in: users/{uid}/gear/list as one JSON string.
import { useSyncExternalStore } from "react";
import { getAppState } from "../../app/store.ts";
import { CFG } from "../../config.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { loadFirebase } from "../../services/firebase/firebase.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";
import { readJson, writeStorage } from "../../shared/storage.ts";

export const MAX_GEAR = 30;
export type GearKind = "bike" | "shoes" | "wetsuit" | "helmet" | "trainer" | "other";
export type GearSport = "ride" | "run" | "swim";

export interface GearItem {
  id: string;
  name: string;
  kind: GearKind;
  sport: GearSport;
  /** Kilometres it had before it was added. */
  startKm: number;
  /** YYYY-MM-DD: synced workouts from this day count. */
  since: string;
  /** Replace it at this distance (km), if set. */
  limitKm?: number;
  /** The main item for its sport: workouts count towards it. */
  primary: boolean;
  retired: boolean;
}

export const KIND_LABEL: Record<GearKind, string> = { bike: "Bike", shoes: "Running shoes", wetsuit: "Wetsuit", helmet: "Helmet", trainer: "Indoor trainer", other: "Other" };
export const KIND_ICON: Record<GearKind, string> = { bike: "🚲", shoes: "👟", wetsuit: "🤿", helmet: "⛑️", trainer: "🔧", other: "🎒" };
export const SPORT_LABEL: Record<GearSport, string> = { ride: "rides", run: "runs", swim: "swims" };
/** The sport a kind of gear is used for (helmets and trainers go with rides). */
export const KIND_SPORT: Record<GearKind, GearSport> = { bike: "ride", shoes: "run", wetsuit: "swim", helmet: "ride", trainer: "ride", other: "run" };
/** Usual replacement distances (km): shoes 500-800 km; others aren't worn out by distance alone. */
export const DEFAULT_LIMIT: Partial<Record<GearKind, number>> = { shoes: 700 };

const SPORT_OF: Record<string, GearSport | undefined> = { running: "run", trail_running: "run", cycling: "ride", swimming: "swim" };
const sgDay = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);

/** Kilometres an item has done: its starting distance, plus its sport's workouts since it was added while it's the main one. */
export function gearKm(item: GearItem, activities: readonly Pick<TrainingActivity, "type" | "distance" | "startTime">[]): number {
  let km = item.startKm || 0;
  if (item.primary && !item.retired) {
    for (const a of activities) {
      if (SPORT_OF[a.type] === item.sport && sgDay(a.startTime) >= item.since && Number.isFinite(a.distance)) km += a.distance;
    }
  }
  return Math.round(km * 10) / 10;
}

/** "ok", "soon" (within 10% of the limit) or "replace" (past it), or null with no limit. */
export function wear(km: number, limit?: number): "ok" | "soon" | "replace" | null {
  if (!limit) return null;
  return km >= limit ? "replace" : km >= limit * 0.9 ? "soon" : "ok";
}

/** A checked list from storage: bad items dropped, at most one main item per sport. */
export function cleanGear(raw: unknown): GearItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<GearSport>();
  const out: GearItem[] = [];
  for (const r of raw.slice(0, MAX_GEAR) as Record<string, unknown>[]) {
    if (!r || typeof r.id !== "string" || typeof r.name !== "string" || !r.name.trim()) continue;
    const kind = (Object.keys(KIND_LABEL) as GearKind[]).includes(r.kind as GearKind) ? (r.kind as GearKind) : "other";
    const sport = (["ride", "run", "swim"] as GearSport[]).includes(r.sport as GearSport) ? (r.sport as GearSport) : KIND_SPORT[kind];
    const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : 0);
    const retired = r.retired === true;
    const primary = r.primary === true && !retired && !seen.has(sport);
    if (primary) seen.add(sport);
    out.push({
      id: r.id.slice(0, 40), name: r.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60), kind, sport,
      startKm: num(r.startKm, 100_000), since: typeof r.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.since) ? r.since : sgDay(Date.now()),
      ...(num(r.limitKm, 100_000) ? { limitKm: num(r.limitKm, 100_000) } : {}), primary, retired,
    });
  }
  return out;
}

// ─── Store ──────────────────────────────────────────────────────────────────

const KEY = "gear:v1";
interface State { items: GearItem[]; uid: string | null; error: string | null }
let state: State = { items: cleanGear(readJson(KEY)), uid: null, error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const l of [...listeners]) l(); };
export const subscribeGear = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getGear = () => state;
export function useGear(): State { return useSyncExternalStore(subscribeGear, getGear, getGear); }

const fb = (): Promise<FirebaseHandles> => loadFirebase(CFG.FIREBASE_EMULATORS);
const ref = (h: FirebaseHandles, uid: string) => h.F.doc(h.db, "users", uid, "gear", "list");

async function upload(items: GearItem[]): Promise<void> {
  const uid = getAppState().user?.uid;
  if (!uid) return;
  try {
    const h = await fb();
    await h.F.setDoc(ref(h, uid), { data: JSON.stringify(items), updatedAt: h.F.serverTimestamp() });
    set({ error: null });
  } catch {
    set({ error: "Couldn’t save your gear to your account. It’s saved on this device." });
  }
}

/** Replace the list: saved here and, signed in, to the account. */
export function saveGear(items: GearItem[]): void {
  const clean = cleanGear(items);
  writeStorage(KEY, JSON.stringify(clean));
  set({ items: clean });
  void upload(clean);
}

/** On sign-in: the account's list wins; an account without one takes this device's. Signed out: forget the account's. */
export async function syncGear(uid: string | null): Promise<void> {
  if (uid === state.uid) return;
  const was = state.uid;
  set({ uid });
  if (!uid) {
    if (was) { writeStorage(KEY, null); set({ items: [] }); }
    return;
  }
  try {
    const h = await fb();
    const d = await h.F.getDoc(ref(h, uid));
    if (state.uid !== uid) return;
    if (d.exists()) {
      let parsed: unknown = [];
      try { parsed = JSON.parse(String((d.data() as { data?: string }).data || "[]")); } catch { /* bad data: empty */ }
      const items = cleanGear(parsed);
      writeStorage(KEY, JSON.stringify(items));
      set({ items, error: null });
    } else if (state.items.length) {
      await upload(state.items);
    }
  } catch {
    set({ error: "Couldn’t load your gear from your account." });
  }
}

export const newGearId = () => crypto.randomUUID().slice(0, 12);
export const todaySg = () => sgDay(Date.now());
