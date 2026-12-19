// Intervals.icu: connect with a personal API key (stored encrypted on the coach Worker, like
// Garmin's), pull workouts and health days into this browser's training data (garminSync's
// mergeDeviceData), and send planned rides and runs to the Intervals.icu calendar, which can push
// them on to Garmin, COROS, Wahoo and Zwift. Through Intervals.icu, Cyclical gets COROS, Polar,
// Suunto, Wahoo, Zwift and Garmin workouts, and WHOOP, Oura and others' sleep, HRV and resting HR.
import { useSyncExternalStore } from "react";
import { getAppState, updateSlice } from "../../app/store.ts";
import type { DailyWellness } from "../../app/types.ts";
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/index.ts";
import { garminProxyBase, garminScope } from "../../services/garmin/config.ts";
import { authedFetch } from "../../services/garmin/garminAuth.ts";
import type { ActivityType, TrainingActivity } from "../../services/garmin/types.ts";
import { readJson, writeStorage } from "../../shared/storage.ts";
import { dropDeviceData, mergeDeviceData } from "./garminSync.ts";

const DAY = 86_400_000;
/** First sync reaches back this far; later ones re-pull a few days to catch late uploads. */
const FIRST_DAYS = 180;
const WELLNESS_DAYS = 90;
export const INTERVALS_STALE_MS = 15 * 60 * 1000;

// ─── Mapping (pure) ─────────────────────────────────────────────────────────

/** Intervals.icu activity types to Cyclical's. */
export function mapIntervalsType(t: unknown): ActivityType {
  const s = String(t || "");
  if (/TrailRun/i.test(s)) return "trail_running";
  if (/Run/i.test(s)) return "running";
  if (/Ride|Cycl|Velomobile|Handcycle/i.test(s)) return "cycling";
  if (/Swim/i.test(s)) return "swimming";
  if (/Walk|Hike/i.test(s)) return "walking";
  if (/Elliptical/i.test(s)) return "elliptical";
  if (/Weight|Strength|Crossfit|Workout/i.test(s)) return "strength";
  return "other";
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/**
 * One Intervals.icu activity in Cyclical's model, or null for ones Intervals can't share (Strava
 * imports come through as stubs with no data) or that make no sense.
 */
export function mapIntervalsActivity(a: Record<string, unknown>): TrainingActivity | null {
  if (!a || (typeof a.id !== "string" && typeof a.id !== "number")) return null;
  const start = typeof a.start_date === "string" ? Date.parse(a.start_date) : typeof a.start_date_local === "string" ? Date.parse(`${a.start_date_local}+08:00`) : NaN;
  const elapsed = num(a.elapsed_time) ?? num(a.moving_time);
  if (!Number.isFinite(start) || !elapsed) return null; // e.g. a Strava stub
  const moving = num(a.moving_time) ?? elapsed;
  const km = (num(a.distance) ?? 0) / 1000;
  const type = mapIntervalsType(a.type);
  return {
    id: `icu:${a.id}`,
    name: typeof a.name === "string" && a.name.trim() ? a.name.slice(0, 120) : "Workout",
    type,
    startTime: start,
    endTime: start + elapsed * 1000,
    movingTime: moving,
    isIndoor: a.trainer === true || /Virtual/i.test(String(a.type)),
    distance: Math.round(km * 100) / 100,
    duration: elapsed,
    avgPace: km > 0 ? Math.round(moving / km) : 0,
    ...(km > 0 ? { avgSpeed: Math.round((km / (moving / 3600)) * 10) / 10 } : {}),
    ...(num(a.average_heartrate) ? { avgHeartRate: Math.round(num(a.average_heartrate) as number) } : {}),
    ...(num(a.max_heartrate) ? { maxHeartRate: Math.round(num(a.max_heartrate) as number) } : {}),
    ...(num(a.total_elevation_gain) !== undefined ? { elevationGain: Math.round(num(a.total_elevation_gain) as number) } : {}),
    ...(num(a.average_cadence) ? { avgCadence: Math.round(num(a.average_cadence) as number) } : {}),
    ...(num(a.icu_average_watts) ? { avgPower: Math.round(num(a.icu_average_watts) as number) } : {}),
    ...(num(a.calories) ? { calories: Math.round(num(a.calories) as number) } : {}),
    ...(num(a.icu_training_load) ? { trainingLoad: Math.round(num(a.icu_training_load) as number) } : {}),
    source: "intervals",
  };
}

/** One Intervals.icu wellness day (its id is the date) in Cyclical's model. */
export function mapIntervalsWellness(w: Record<string, unknown>): DailyWellness | null {
  const date = typeof w.id === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.id) ? w.id : null;
  if (!date) return null;
  const out: DailyWellness = { date };
  if (num(w.restingHR)) out.restingHeartRate = Math.round(num(w.restingHR) as number);
  if (num(w.hrv)) out.hrv = Math.round(num(w.hrv) as number);
  if (num(w.sleepSecs)) out.sleepSeconds = Math.round(num(w.sleepSecs) as number);
  if (num(w.sleepScore)) out.sleepScore = Math.round(num(w.sleepScore) as number);
  if (num(w.vo2max)) out.vo2Max = num(w.vo2max);
  if (num(w.steps)) out.steps = Math.round(num(w.steps) as number);
  return Object.keys(out).length > 1 ? out : null;
}

/** A planned ride or run in Intervals.icu's workout text, from the same steps as its Garmin file. */
export function intervalsWorkoutText(s: PlanSession): string | null {
  const w = L.garminWorkout(s);
  if (!w) return null;
  const len = (x: { seconds?: number; meters?: number }) => (x.meters ? `${+(x.meters / 1000).toFixed(2)}km` : `${Math.max(1, Math.round((x.seconds ?? 60) / 60))}m`);
  const target = (t: L.GarminTarget) => (t.type === "power" ? `${t.low}-${t.high}%` : t.type === "hr" ? `Z${t.zone} HR` : "");
  const lines: string[] = [];
  // A repeat covers the steps before it from `from`: write them as "Nx" then the steps.
  const steps = w.steps;
  for (let i = 0; i < steps.length; i++) {
    const x = steps[i];
    if (x.kind === "repeat") continue;
    const rep = steps.find((r, j) => r.kind === "repeat" && r.from === i && j > i);
    if (rep && rep.kind === "repeat") {
      const end = steps.indexOf(rep);
      lines.push("", `${rep.repeat}x`);
      for (let k = i; k < end; k++) {
        const y = steps[k];
        if (y.kind === "step") lines.push(`- ${y.name} ${len(y)} ${target(y.target)}`.trim());
      }
      lines.push("");
      i = end;
      continue;
    }
    lines.push(`- ${x.name} ${len(x)} ${target(x.target)}`.trim());
  }
  const details = (s.details || "").trim();
  return `${details ? `${details.slice(0, 500)}\n\n` : ""}${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}`;
}

/** This week's (and later) rides and runs as Intervals.icu calendar events, upserted on our own ids. */
export function intervalsEvents(sessions: readonly PlanSession[], today: string): Record<string, unknown>[] {
  return sessions
    .filter((s) => s.date >= today && !s.done && (s.sport === "ride" || s.sport === "run" || s.sport === "brick"))
    .map((s) => {
      const text = intervalsWorkoutText(s);
      if (!text) return null;
      const ride = s.sport === "ride" || s.sport === "brick";
      const nth = sessions.filter((x) => x.date === s.date).indexOf(s);
      return {
        category: "WORKOUT",
        start_date_local: `${s.date}T00:00:00`,
        type: ride ? (s.indoor_ride ? "VirtualRide" : "Ride") : "Run",
        name: s.title.slice(0, 80),
        description: text,
        ...(s.duration_min ? { moving_time: s.duration_min * 60 } : {}),
        external_id: `cyclical-${s.date}-${nth}`,
        ...(ride && s.indoor_ride ? { indoor: true } : {}),
      };
    })
    .filter(Boolean) as Record<string, unknown>[];
}

// ─── Store ──────────────────────────────────────────────────────────────────

interface Status { connected: boolean; last4?: string; athlete?: { id: string | null; name: string | null } | null }
interface State { status: Status | null; busy: "" | "connecting" | "syncing" | "removing" | "sending"; error: string | null; note: string | null; lastSync: number | null }
let state: State = { status: null, busy: "", error: null, note: null, lastSync: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const l of [...listeners]) l(); };
export const subscribeIntervals = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getIntervals = () => state;
export function useIntervals(): State { return useSyncExternalStore(subscribeIntervals, getIntervals, getIntervals); }

const base = () => { const g = garminProxyBase(); try { return g ? new URL(g).origin : ""; } catch { return ""; } };
const statusKey = () => `intervals:status:${garminScope()}`;
const syncKey = () => `intervals:lastSync:${garminScope()}`;
const ERR: Record<string, string> = {
  key_rejected: "Intervals.icu didn’t accept that key. Copy it again from Intervals.icu › Settings › Developer settings.",
  missing_key: "Paste your Intervals.icu API key first.",
  intervals_unreachable: "Intervals.icu couldn’t be reached. Try again in a minute.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  no_intervals_key: "Intervals.icu isn’t connected any more.",
};
async function errorOf(r: Response): Promise<string> {
  const j = (await r.json().catch(() => null)) as { error?: string } | null;
  return (j?.error && ERR[j.error]) || `Intervals.icu sync failed (${r.status}).`;
}

function applyStatus(s: Status) {
  writeStorage(statusKey(), JSON.stringify(s));
  set({ status: s });
  updateSlice("garmin", { intervals: s.connected });
}

/** On sign-in (or sign-out): show the cached status, confirm it with the Worker, then sync if stale. */
export async function setIntervalsAccount(uid: string | null): Promise<void> {
  if (!uid) { set({ status: null, error: null, note: null, lastSync: null }); updateSlice("garmin", { intervals: false }); return; }
  const cached = readJson<Status>(statusKey());
  const lastSync = Number(readJson<number>(syncKey())) || null;
  set({ status: cached, lastSync, error: null });
  updateSlice("garmin", { intervals: !!cached?.connected });
  if (!base()) return;
  try {
    const r = await authedFetch(`${base()}/intervals-key`);
    if (garminScope() !== uid) return;
    if (r.status === 404) return; // an older coach server without Intervals.icu
    if (!r.ok) return;
    const s = (await r.json()) as Status;
    if (!s.connected && cached?.connected) dropDeviceData("intervals");
    applyStatus(s);
    if (s.connected && (!lastSync || Date.now() - lastSync > INTERVALS_STALE_MS)) await syncIntervals();
  } catch { /* offline: keep the cached status */ }
}

export async function connectIntervals(apiKey: string): Promise<boolean> {
  if (!apiKey.trim() || state.busy) return false;
  set({ busy: "connecting", error: null, note: null });
  try {
    const r = await authedFetch(`${base()}/intervals-key`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiKey: apiKey.trim() }) });
    if (!r.ok) { set({ busy: "", error: await errorOf(r) }); return false; }
    applyStatus((await r.json()) as Status);
    set({ busy: "" });
    await syncIntervals(true);
    return true;
  } catch {
    set({ busy: "", error: "Couldn’t reach the coach server. Check your connection." });
    return false;
  }
}

export async function disconnectIntervals(): Promise<void> {
  if (state.busy) return;
  set({ busy: "removing", error: null, note: null });
  try {
    const r = await authedFetch(`${base()}/intervals-key`, { method: "DELETE" });
    if (!r.ok) { set({ busy: "", error: await errorOf(r) }); return; }
    dropDeviceData("intervals");
    writeStorage(syncKey(), null);
    applyStatus({ connected: false });
    set({ busy: "", lastSync: null });
  } catch {
    set({ busy: "", error: "Couldn’t reach the coach server. Check your connection." });
  }
}

/** Pull workouts and health days. `full` re-reads the whole window (first connect). */
export async function syncIntervals(full = false): Promise<void> {
  const scope = garminScope();
  if (!scope || !state.status?.connected || (state.busy && state.busy !== "connecting")) return;
  set({ busy: "syncing", error: null });
  try {
    const now = Date.now();
    const from = !full && state.lastSync ? state.lastSync - 3 * DAY : now - FIRST_DAYS * DAY;
    const day = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
    const fields = "id,name,type,start_date,start_date_local,distance,moving_time,elapsed_time,total_elevation_gain,average_heartrate,max_heartrate,average_cadence,icu_average_watts,calories,icu_training_load,trainer";
    const [ra, rw] = await Promise.all([
      authedFetch(`${base()}/intervals/api/v1/athlete/0/activities?oldest=${day(from)}&newest=${day(now)}&fields=${fields}`),
      authedFetch(`${base()}/intervals/api/v1/athlete/0/wellness?oldest=${day(now - WELLNESS_DAYS * DAY)}&newest=${day(now)}`),
    ]);
    if (garminScope() !== scope) return;
    if (!ra.ok) { set({ busy: "", error: await errorOf(ra) }); if (ra.status === 404) applyStatus({ connected: false }); return; }
    const acts = ((await ra.json()) as Record<string, unknown>[]).map(mapIntervalsActivity).filter((a): a is TrainingActivity => !!a);
    const well = rw.ok ? ((await rw.json()) as Record<string, unknown>[]).map(mapIntervalsWellness).filter((w): w is DailyWellness => !!w) : [];
    mergeDeviceData("intervals", acts, well, now);
    writeStorage(syncKey(), JSON.stringify(now));
    set({ busy: "", lastSync: now, error: rw.ok ? null : "Workouts synced, but health data didn’t." });
    // Without Garmin, this is the device data's last sync (auto-adapt waits for fresh data).
    if (!getAppState().garmin.connected) updateSlice("garmin", { lastSync: now });
  } catch {
    set({ busy: "", error: "Couldn’t reach Intervals.icu. Try again later." });
  }
}

/** Send the plan's coming rides and runs to the Intervals.icu calendar. Returns how many went. */
export async function sendPlanToIntervals(sessions: readonly PlanSession[], today: string): Promise<number> {
  const events = intervalsEvents(sessions, today);
  if (!events.length || state.busy) { if (!events.length) set({ note: "No rides or runs to send from today on." }); return 0; }
  set({ busy: "sending", error: null, note: null });
  try {
    const r = await authedFetch(`${base()}/intervals/api/v1/athlete/0/events/bulk?upsert=true&upsertOnUid=false&updatePlanApplied=false`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(events),
    });
    if (!r.ok) { set({ busy: "", error: await errorOf(r) }); return 0; }
    set({ busy: "", note: `Sent ${events.length} workout${events.length === 1 ? "" : "s"} to your Intervals.icu calendar.` });
    return events.length;
  } catch {
    set({ busy: "", error: "Couldn’t reach the coach server. Check your connection." });
    return 0;
  }
}
