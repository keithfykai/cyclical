// The Dashboard's At a glance tiles, the way WHOOP, Oura and Garmin show them: the latest value,
// a plain-words status, how it compares with the athlete's own normal (their 30-day average), and
// the last 7 days as bars. Pure.
import type { DailyWellness } from "../../app/types.ts";

export type Tone = "good" | "ok" | "warn" | "none";
export interface Tile {
  key: "sleep" | "hrv" | "rhr" | "vo2" | "km";
  label: string;
  icon: string;
  /** "7h 33", "42", or null with no data. */
  value: string | null;
  unit: string;
  status: string;
  tone: Tone;
  /** "↑ 6% vs your normal", "from Tue", "No data yet: …". */
  note: string;
  /** The last 7 days, oldest first (null: no data that day). */
  bars: (number | null)[];
  /** The athlete's normal, for the dashed line (same units as bars). */
  normal: number | null;
}

const DAY = 86_400_000;
export const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const WEEKDAY = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-SG", { weekday: "short", timeZone: "UTC" });

/** One metric's last `n` days ending today (null where missing). */
export function series(w: readonly DailyWellness[], today: string, n: number, pick: (x: DailyWellness) => number | undefined): (number | null)[] {
  const by = new Map(w.map((x) => [x.date, x]));
  return Array.from({ length: n }, (_, i) => { const x = by.get(addDay(today, i - n + 1)); const v = x ? pick(x) : undefined; return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null; });
}
const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
/** The latest value in the last 7 days and the day it's from. */
function latest(xs: (number | null)[], today: string): { v: number | null; day: string | null } {
  for (let i = xs.length - 1; i >= Math.max(0, xs.length - 7); i--) if (xs[i] !== null) return { v: xs[i], day: addDay(today, i - xs.length + 1) };
  return { v: null, day: null };
}
const from = (day: string | null, today: string) => (!day || day === today ? "" : day === addDay(today, -1) ? "from yesterday" : `from ${WEEKDAY(day)}`);
const join = (...xs: string[]) => xs.filter(Boolean).join(" · ");

export function hoursText(h: number): string {
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}`;
}

export function sleepTile(w: readonly DailyWellness[], today: string): Tile {
  const s = series(w, today, 30, (x) => (x.sleepSeconds ? x.sleepSeconds / 3600 : undefined));
  const { v, day } = latest(s, today);
  const normal = avg(s.slice(0, -1));
  const base = { key: "sleep" as const, label: "Sleep", icon: "🌙", unit: "", bars: s.slice(-7), normal };
  if (v === null) return { ...base, value: null, status: "No data", tone: "none", note: "Sync a watch or ring that tracks sleep" };
  const diff = normal !== null ? Math.round((v - normal) * 60) : null;
  return {
    ...base, value: hoursText(v),
    status: v >= 7.5 ? "Well rested" : v >= 6.5 ? "OK" : "Short", tone: v >= 7.5 ? "good" : v >= 6.5 ? "ok" : "warn",
    note: join(diff !== null && Math.abs(diff) >= 10 ? `${diff > 0 ? "↑" : "↓"} ${Math.abs(diff)} min vs your normal` : diff !== null ? "About your normal" : "", from(day, today)),
  };
}

export function hrvTile(w: readonly DailyWellness[], today: string): Tile {
  const s = series(w, today, 30, (x) => x.hrv);
  const { v, day } = latest(s, today);
  const normal = avg(s.slice(0, -1));
  const base = { key: "hrv" as const, label: "HRV", icon: "💓", unit: "ms", bars: s.slice(-7), normal };
  if (v === null) return { ...base, value: null, status: "No data", tone: "none", note: "Sync a device that measures HRV overnight" };
  if (normal === null) return { ...base, value: String(Math.round(v)), status: "Building", tone: "ok", note: join("Needs a few more nights for your normal", from(day, today)) };
  const pct = Math.round(((v - normal) / normal) * 100);
  return {
    ...base, value: String(Math.round(v)),
    status: pct > 10 ? "Above usual" : pct < -10 ? "Below usual" : "Normal", tone: pct < -10 ? "warn" : "good",
    note: join(Math.abs(pct) >= 3 ? `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)}% vs your normal` : "Right at your normal", from(day, today)),
  };
}

export function rhrTile(w: readonly DailyWellness[], today: string): Tile {
  const s = series(w, today, 30, (x) => x.restingHeartRate);
  const { v, day } = latest(s, today);
  const normal = avg(s.slice(0, -1));
  const base = { key: "rhr" as const, label: "Resting HR", icon: "❤️", unit: "bpm", bars: s.slice(-7), normal };
  if (v === null) return { ...base, value: null, status: "No data", tone: "none", note: "Sync a watch or ring worn overnight" };
  if (normal === null) return { ...base, value: String(Math.round(v)), status: "Building", tone: "ok", note: join("Needs a few more days for your normal", from(day, today)) };
  const diff = Math.round(v - normal);
  return {
    ...base, value: String(Math.round(v)),
    // Lower is better: a few beats up often means fatigue, illness or heat.
    status: diff >= 4 ? "Elevated" : diff <= -3 ? "Lower than usual" : "Normal", tone: diff >= 4 ? "warn" : "good",
    note: join(diff ? `${diff > 0 ? "↑" : "↓"} ${Math.abs(diff)} bpm vs your normal` : "Right at your normal", from(day, today)),
  };
}

/** Rough VO2 max bands for adults (ml/kg/min). */
export function vo2Word(v: number): string { return v >= 55 ? "Superior" : v >= 48 ? "Excellent" : v >= 42 ? "Good" : v >= 36 ? "Fair" : "Low"; }

export function vo2Tile(w: readonly DailyWellness[], today: string): Tile {
  const s = series(w, today, 60, (x) => x.vo2Max ?? x.vo2MaxCycling);
  const { v, day } = latest(s, today);
  const base = { key: "vo2" as const, label: "VO2 max", icon: "🫁", unit: "", bars: s.slice(-7), normal: null };
  if (v === null) return { ...base, value: null, status: "No data", tone: "none", note: "Comes from GPS runs and rides with heart rate" };
  const old = s.slice(0, 30).find((x) => x !== null) ?? null;
  const change = old !== null ? Math.round(v - old) : 0;
  return {
    ...base, value: String(Math.round(v)), status: vo2Word(v), tone: v >= 42 ? "good" : "ok",
    note: join(change ? `${change > 0 ? "↑" : "↓"} ${Math.abs(change)} in the last 2 months` : "Steady", from(day, today)),
  };
}

export function distanceTile(daily: number[], prevWeek: number, workouts: number): Tile {
  const km = daily.reduce((a, b) => a + b, 0);
  const pct = prevWeek > 0 ? Math.round(((km - prevWeek) / prevWeek) * 100) : null;
  return {
    key: "km", label: "Last 7 days", icon: "📍", value: String(Math.round(km)), unit: "km",
    status: `${workouts} workout${workouts === 1 ? "" : "s"}`, tone: workouts ? "good" : "none",
    note: pct === null ? (km ? "First week of data" : "No workouts synced this week") : Math.abs(pct) < 5 ? "Same as the week before" : `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)}% vs the week before`,
    bars: daily.map((x) => (x > 0 ? x : null)), normal: null,
  };
}
