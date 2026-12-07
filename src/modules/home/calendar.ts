// Pure date, grid and matching logic for the training calendar (Calendar.tsx). Every date here is a
// Singapore calendar date as "YYYY-MM-DD": Singapore has no DST, so a fixed +8 h offset is exact and
// the result doesn't depend on the browser's time zone. Date arithmetic works on those strings
// through UTC midnight, never through local time.
import type { GarminSport } from "../../app/types.ts";
import type { PlanSession } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { formatPace, sportOf } from "../training/analytics.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const SG_OFFSET_MS = 8 * 60 * 60 * 1000;

/** The Singapore calendar date (YYYY-MM-DD) of a unix-ms instant. */
export function sgDate(t: number): string {
  return new Date(t + SG_OFFSET_MS).toISOString().slice(0, 10);
}

const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** iso shifted by n days. */
export function addDays(iso: string, n: number): string {
  return fromMs(toMs(iso) + n * DAY_MS);
}

/** Day of week with Monday = 0 … Sunday = 6. */
export function weekdayMon0(iso: string): number {
  return (new Date(toMs(iso)).getUTCDay() + 6) % 7;
}

/** The Monday of iso's week. */
export function mondayOf(iso: string): string {
  return addDays(iso, -weekdayMon0(iso));
}

/** "YYYY-MM" of a date. */
export const monthOf = (iso: string) => iso.slice(0, 7);

/** The first of the month, shifted by `delta` months. */
export function shiftMonth(iso: string, delta: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return fromMs(d.getTime());
}

export interface GridDay { date: string; inMonth: boolean }

/** The month containing `iso` as weeks of Mon–Sun, with the previous and next months' days filling the first and last weeks. */
export function monthGrid(iso: string): GridDay[][] {
  const first = `${monthOf(iso)}-01`;
  const month = monthOf(iso);
  const next = shiftMonth(first, 1);
  let d = mondayOf(first);
  const weeks: GridDay[][] = [];
  while (d < next) {
    const week: GridDay[] = [];
    for (let i = 0; i < 7; i++) {
      week.push({ date: d, inMonth: monthOf(d) === month });
      d = addDays(d, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** The seven days (Mon–Sun) of iso's week. */
export function weekDays(iso: string): string[] {
  const mon = mondayOf(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
}

/** "December 2026". */
export function monthLabel(iso: string): string {
  return new Date(toMs(`${monthOf(iso)}-01`)).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "Mon 7 Dec". */
export function dayLabel(iso: string): string {
  return new Date(toMs(iso)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** "7–13 Dec 2026" for the week of iso. */
export function weekLabel(iso: string): string {
  const mon = mondayOf(iso), sun = addDays(mon, 6);
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(toMs(d)).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  const sameMonth = monthOf(mon) === monthOf(sun);
  return `${f(mon, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })}–${f(sun, { day: "numeric", month: "short", year: "numeric" })}`;
}

// ─── Activities by day ───────────────────────────────────────────────────────

/** Activities grouped by their Singapore start date, each day sorted by start time. */
export function activitiesByDate(acts: readonly TrainingActivity[]): Map<string, TrainingActivity[]> {
  const out = new Map<string, TrainingActivity[]>();
  for (const a of acts) {
    if (!a || !Number.isFinite(a.startTime)) continue;
    const d = sgDate(a.startTime);
    const list = out.get(d);
    if (list) list.push(a); else out.set(d, [a]);
  }
  for (const list of out.values()) list.sort((a, b) => a.startTime - b.startTime);
  return out;
}

/** Plan sessions grouped by date (sessions without a valid date are skipped). */
export function sessionsByDate(sessions: readonly PlanSession[] | null | undefined): Map<string, PlanSession[]> {
  const out = new Map<string, PlanSession[]>();
  for (const s of sessions ?? []) {
    if (!s || typeof s.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) continue;
    const list = out.get(s.date);
    if (list) list.push(s); else out.set(s.date, [s]);
  }
  return out;
}

// ─── Planned vs done ─────────────────────────────────────────────────────────

export type SessionStatus = "rest" | "done" | "missed" | "today" | "upcoming";

/** The Garmin sports a planned session needs on its date to count as done (all of them, for a brick). */
export function requiredSports(sport: PlanSession["sport"]): GarminSport[] {
  switch (sport) {
    case "ride": return ["ride"];
    case "run": return ["run"];
    case "swim": return ["swim"];
    case "strength": return ["strength"];
    case "brick": return ["ride", "run"];
    default: return [];
  }
}

/** Done when the plan says so or the day has a Garmin activity of each needed sport. */
export function isSessionDone(s: PlanSession, dayActivities: readonly TrainingActivity[] = []): boolean {
  if (s.sport === "rest") return false;
  if (s.done) return true;
  const need = requiredSports(s.sport);
  if (!need.length) return false;
  const have = new Set(dayActivities.map((a) => sportOf(a.type)));
  return need.every((k) => have.has(k));
}

/** Rest, done, missed (past and not done), today (not done yet) or upcoming. */
export function sessionStatus(s: PlanSession, dayActivities: readonly TrainingActivity[], today: string): SessionStatus {
  if (s.sport === "rest") return "rest";
  if (isSessionDone(s, dayActivities)) return "done";
  if (s.date < today) return "missed";
  return s.date === today ? "today" : "upcoming";
}

// ─── Totals and streak ───────────────────────────────────────────────────────

export interface SportTotal { n: number; km: number; s: number }
export type TotalSport = "ride" | "run" | "swim" | "strength" | "other";
export type Totals = Record<TotalSport, SportTotal>;

/** Count, distance (km) and time (s) per sport over activities whose SG date is in [from, to]. */
export function totalsBetween(acts: readonly TrainingActivity[], from: string, to: string): Totals {
  const t: Totals = {
    ride: { n: 0, km: 0, s: 0 }, run: { n: 0, km: 0, s: 0 }, swim: { n: 0, km: 0, s: 0 },
    strength: { n: 0, km: 0, s: 0 }, other: { n: 0, km: 0, s: 0 },
  };
  for (const a of acts) {
    if (!a || !Number.isFinite(a.startTime)) continue;
    const d = sgDate(a.startTime);
    if (d < from || d > to) continue;
    const k = sportOf(a.type) as TotalSport;
    const b = t[k] ?? t.other;
    b.n++;
    b.km += Number.isFinite(a.distance) ? a.distance : 0;
    b.s += Number.isFinite(a.movingTime ?? a.duration) ? (a.movingTime ?? a.duration) : 0;
  }
  return t;
}

/** Totals for the calendar month containing iso (only that month's days). */
export function monthTotals(acts: readonly TrainingActivity[], iso: string): Totals {
  const first = `${monthOf(iso)}-01`;
  return totalsBetween(acts, first, addDays(shiftMonth(first, 1), -1));
}

/**
 * Consecutive days with any activity, ending today. A today without an activity yet doesn't break
 * the streak: it is then counted up to yesterday.
 */
export function activeStreak(activeDates: ReadonlySet<string> | ReadonlyMap<string, unknown>, today: string): number {
  let d = activeDates.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (activeDates.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

// ─── Activity text ───────────────────────────────────────────────────────────

/**
 * Pace or speed for an activity: km/h for rides, /100m for swims, /km otherwise ("" when unknown).
 * A copy of ActivitiesFeed's rateText, kept here so the calendar doesn't import the feed it is
 * mounted in (an import cycle).
 */
export function rateText(a: Pick<TrainingActivity, "type" | "avgSpeed" | "avgPace" | "distance" | "duration" | "movingTime">): string {
  const sport = sportOf(a.type);
  if (sport === "ride") {
    const secs = a.movingTime ?? a.duration;
    const kmh = a.avgSpeed ?? (secs && a.distance ? a.distance / (secs / 3600) : 0);
    return Number.isFinite(kmh) && kmh > 0 ? `${kmh.toFixed(1)} km/h` : "";
  }
  if (!(Number.isFinite(a.avgPace) && a.avgPace > 0)) return "";
  if (sport === "swim") return a.distance ? `${formatPace(a.avgPace / 10)}/100m` : "";
  return `${formatPace(a.avgPace)}/km`;
}

/** "early_morning" → "early morning". */
export const words = (s: string | null | undefined): string => (typeof s === "string" ? s.replace(/_/g, " ").trim() : "");
