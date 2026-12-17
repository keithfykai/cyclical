// What the athlete actually did against the coach's plan: which synced workouts match a planned
// session (and how they compare), which were the athlete's own, and which sessions were missed.
// The coach gets it as text, the plan checks use the real hours, and the Today card offers to
// adapt the plan. Pure, except for the "already handled" list in localStorage.
import type { PlanSession } from "../../lib/coach.ts";
import type { GarminSport } from "../../app/types.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { STORAGE_KEYS, readJson, writeStorage } from "../../shared/storage.ts";
import { activitiesByDate, addDays, isSessionDone, requiredSports, sessionsByDate, sgDate } from "../home/calendar.ts";
import { sportOf } from "./analytics.ts";

/**
 * planned: about what was planned. short / long: under 70% / over 130% of it. extra: the athlete's
 * own workout on a day the plan covers. unplanned: a day with no plan at all.
 */
export type Verdict = "planned" | "short" | "long" | "extra" | "unplanned";

export interface WorkoutEntry {
  id: string;
  date: string;
  sport: GarminSport;
  km: number;
  min: number;
  hr?: number;
  load?: number;
  indoor?: boolean;
  verdict: Verdict;
  /** What the plan had that day: the matched session, or for an extra what was planned instead. */
  plan?: string;
}
export interface WorkoutLog {
  /** Newest first. */
  workouts: WorkoutEntry[];
  /** Past sessions with no tick and no matching workout, newest first. */
  missed: { date: string; plan: string }[];
}

const LOG_DAYS = 14;
const MAX_LINES = 15;
/** The Today card only asks about the last few days: older workouts are already absorbed. */
const ASK_DAYS = 2;

const minutes = (a: TrainingActivity) => Math.round((a.movingTime ?? a.duration ?? 0) / 60);
const km1 = (n: number) => Math.round(n * 10) / 10;

/** A planned session in brief, e.g. "Long run 18 km". */
function sessionText(s: PlanSession): string {
  const amount = s.sport === "brick"
    ? [s.ride_km && `${s.ride_km} km ride`, s.run_km && `${s.run_km} km run`].filter(Boolean).join(" + ")
    : s.sport === "swim" && s.swim_m ? `${s.swim_m} m` : s.distance_km ? `${s.distance_km} km` : s.duration_min ? `${s.duration_min} min` : "";
  return [s.sport === "rest" ? "rest day" : s.title || s.sport, amount].filter(Boolean).join(" ");
}

/** Planned distance in km for one sport of a session, if it gives one. */
function plannedKm(s: PlanSession, sport: GarminSport): number | undefined {
  if (s.sport === "brick") return sport === "ride" ? s.ride_km : s.run_km;
  return s.sport === "swim" ? (s.swim_m ? s.swim_m / 1000 : undefined) : s.distance_km;
}

function compare(s: PlanSession, a: TrainingActivity): Verdict {
  const sport = sportOf(a.type);
  // Indoors, distance depends on the machine: go by time when the plan gives one.
  const inside = a.isIndoor || (sport === "ride" ? s.indoor_ride : s.indoor_run);
  const km = inside && s.duration_min && s.sport !== "brick" ? undefined : plannedKm(s, sport);
  const ratio = km && a.distance > 0 ? a.distance / km : s.duration_min && s.sport !== "brick" ? minutes(a) / s.duration_min : 1;
  return ratio < 0.7 ? "short" : ratio > 1.3 ? "long" : "planned";
}

export function buildWorkoutLog(activities: readonly TrainingActivity[], sessions: readonly PlanSession[], today: string, days = LOG_DAYS): WorkoutLog {
  const from = addDays(today, -days);
  const byDate = activitiesByDate(activities);
  const plans = sessionsByDate(sessions);
  const workouts: WorkoutEntry[] = [];
  const missed: WorkoutLog["missed"] = [];

  for (const [date, acts] of byDate) {
    if (date < from || date > today) continue;
    const planned = plans.get(date) ?? [];
    const left = new Set(acts);
    const found = new Map<TrainingActivity, PlanSession>();
    for (const s of planned) {
      for (const sport of requiredSports(s.sport)) {
        // The longest workout of the sport is the planned one; any others that day are extra.
        const best = [...left].filter((a) => sportOf(a.type) === sport).sort((a, b) => minutes(b) - minutes(a))[0];
        if (best) { left.delete(best); found.set(best, s); }
      }
    }
    const instead = planned.filter((s) => ![...found.values()].includes(s));
    for (const a of acts) {
      const s = found.get(a);
      const e: WorkoutEntry = {
        id: a.id, date, sport: sportOf(a.type), km: km1(a.distance || 0), min: minutes(a),
        verdict: s ? compare(s, a) : planned.length ? "extra" : "unplanned",
      };
      if (a.isIndoor) e.indoor = true;
      if (a.avgHeartRate) e.hr = Math.round(a.avgHeartRate);
      if (a.trainingLoad) e.load = Math.round(a.trainingLoad);
      const plan = s ? sessionText(s) : instead.map(sessionText).join(" and ");
      if (plan) e.plan = plan;
      workouts.push(e);
    }
  }
  for (const [date, list] of plans) {
    if (date < from || date >= today) continue;
    for (const s of list) if (s.sport !== "rest" && !isSessionDone(s, byDate.get(date))) missed.push({ date, plan: sessionText(s) });
  }
  const newest = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
  return { workouts: workouts.sort(newest), missed: missed.sort(newest) };
}

/** "run 15.2 km, 88 min" */
export function workoutText(e: Pick<WorkoutEntry, "sport" | "km" | "min" | "indoor">): string {
  const name = e.indoor ? `indoor ${e.sport}` : e.sport === "other" ? "other activity" : e.sport;
  const dist = !e.km ? "" : e.sport === "swim" ? `${Math.round(e.km * 1000)} m` : `${e.km} km`;
  return [[name, dist].filter(Boolean).join(" "), e.min ? `${e.min} min` : ""].filter(Boolean).join(", ");
}

const VERDICT_TEXT: Record<Verdict, (plan?: string) => string> = {
  planned: (p) => `as planned (${p})`,
  short: (p) => `SHORTER than planned (${p})`,
  long: (p) => `LONGER than planned (${p})`,
  extra: (p) => `OWN WORKOUT, not in the plan${p ? ` (planned that day: ${p})` : " (on top of that day's plan)"}`,
  unplanned: () => "own workout, no plan that day",
};

/** The log as short lines for the coach. No names or places: Garmin titles can hold both. */
export function workoutLogText(log: WorkoutLog): string {
  if (!log.workouts.length && !log.missed.length) return "";
  const lines = log.workouts.slice(0, MAX_LINES).map((e) =>
    `${e.date} ${workoutText(e)}${e.hr ? `, avg HR ${e.hr}` : ""}${e.load ? `, load ${e.load}` : ""}: ${VERDICT_TEXT[e.verdict](e.plan)}`);
  if (log.missed.length) lines.push(`Missed: ${log.missed.slice(0, 6).map((m) => `${m.date} ${m.plan}`).join("; ")}.`);
  return [`Workouts done vs the plan (Garmin, last ${LOG_DAYS} days, newest first):`, ...lines].join("\n");
}

/** Hours of swim, bike, run and strength between two Singapore dates, inclusive. */
export function actualHours(activities: readonly TrainingActivity[], from: string, to: string): number {
  let min = 0;
  for (const a of activities) {
    if (!a || !Number.isFinite(a.startTime) || sportOf(a.type) === "other") continue;
    const d = sgDate(a.startTime);
    if (d >= from && d <= to) min += minutes(a);
  }
  return Math.round((min / 60) * 10) / 10;
}

/** Enough training to be worth changing a plan for: not a walk or a short jog. */
const matters = (e: WorkoutEntry) => (e.sport === "other" ? (e.load ?? 0) >= 50 : e.min >= 20 || (e.load ?? 0) >= 50);

/**
 * Recent workouts the plan should adapt to: the athlete's own, or much longer than planned. Empty
 * when the plan has nothing left to change, or the coach has already changed it since.
 */
export function workoutsToAdapt(log: WorkoutLog, sessions: readonly PlanSession[], today: string, handled: readonly string[] = []): WorkoutEntry[] {
  if (!sessions.some((s) => s.sport !== "rest" && !s.done && s.date > today)) return [];
  return log.workouts.filter((e) => (e.verdict === "extra" || e.verdict === "long") && e.date >= addDays(today, -ASK_DAYS) && matters(e) && !handled.includes(e.id));
}

/** Workouts already adapted to or dismissed, so they're only offered once. */
export function handledWorkouts(): string[] {
  const ids = readJson<unknown>(STORAGE_KEYS.workoutsHandled);
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}
export function markHandled(ids: readonly string[]): void {
  if (ids.length) writeStorage(STORAGE_KEYS.workoutsHandled, JSON.stringify([...new Set([...handledWorkouts(), ...ids])].slice(-100)));
}

/** What the app sends after a sync, and the short note shown for it in the chat. */
export function autoMessage(list: readonly WorkoutEntry[]): { text: string; short: string } {
  const what = list.map((e) => `${workoutText(e)} on ${e.date}${e.verdict === "long" ? " (longer than planned)" : ""}`).join("; ");
  return {
    text: `Automatic check (sent by the app, not typed by the athlete). They did training outside the plan: ${what}. Adapt the coming days if they need it, then say what changed in one or two short sentences.`,
    short: `Automatic check: ${what}`,
  };
}

/** What the athlete "says" to the coach when they tap Adapt my plan. */
export function adaptMessage(list: readonly WorkoutEntry[]): string {
  const what = list.map((e) => `${workoutText(e)} on ${e.date}${e.verdict === "long" ? " (longer than planned)" : ""}`).join("; ");
  return `I did my own training: ${what}. Please adapt the rest of my plan to it.`;
}
