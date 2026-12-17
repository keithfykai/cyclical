// How the training is going: a score out of 100 made of a few parts, each with a plain reason.
// Rules only (no AI call), from the coach's plan, synced workouts and recovery data, so it's free,
// explainable and up to date after every workout. Load and readiness use the same thresholds as
// their own cards. Pure: pass `now` to get the score as it stood at any moment.
import type { DailyWellness } from "../../app/types.ts";
import { seasonWeek, sessionMinutes, trainingPhase } from "../../lib/coach.ts";
import type { PlanSession, Profile, Season } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { DAY_MS, formatDuration, garminVo2, isRun, loadRatio, longestRecentRun, predictRace, raceTarget, sportOf } from "../training/analytics.ts";
import type { RaceTarget } from "../training/analytics.ts";
import { readinessFromWellness } from "../training/readiness.ts";
import { buildWorkoutLog, workoutText } from "../training/workoutLog.ts";
import type { WorkoutEntry } from "../training/workoutLog.ts";
import { activitiesByDate, addDays, isSessionDone, sgDate } from "./calendar.ts";

export type Tone = "good" | "ok" | "warn";
export interface Part {
  key: "plan" | "load" | "fitness" | "race" | "recovery";
  label: string;
  /** 0-100, or null when there isn't enough data to judge it. */
  score: number | null;
  tone: Tone | null;
  /** One line: what the data says. */
  text: string;
}
export interface Assessment {
  /** Null until there's enough to go on. */
  score: number | null;
  verdict: string;
  tone: Tone | null;
  parts: Part[];
  /** What would help most now. */
  next: string;
}
export interface AssessmentInput {
  activities: readonly TrainingActivity[];
  sessions: readonly PlanSession[];
  profile: Profile | null;
  season?: Season | null;
  wellness?: readonly DailyWellness[];
  /** Garmin is connected (without it, only the plan's ticks count). */
  connected: boolean;
  now?: number;
}

const WEIGHT: Record<Part["key"], number> = { plan: 35, load: 20, fitness: 20, race: 15, recovery: 10 };
const PLAN_DAYS = 14;
const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));
const toneOf = (n: number): Tone => (n >= 75 ? "good" : n >= 50 ? "ok" : "warn");
const part = (key: Part["key"], label: string, score: number | null, text: string): Part => {
  const s = score === null ? null : Math.round(clamp(score));
  return { key, label, score: s, tone: s === null ? null : toneOf(s), text };
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- The race goal ----------

/** A race time no more precise than a prediction deserves: "2 h 04" from an hour up, else "45:30". */
export function raceTime(seconds: number): string {
  if (seconds < 3600) return formatDuration(seconds);
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}
/** "4 min", "1 h 05" or "40 sec" */
export const gapText = (seconds: number): string =>
  seconds < 60 ? `${Math.max(1, Math.round(seconds))} sec` : seconds < 3600 ? `${Math.round(seconds / 60)} min` : raceTime(seconds);

/**
 * A finish time in seconds from a goal such as "Sub 2 hours", "sub 1:55", "under 45 min" or "3h30".
 * Null unless it's clearly a time that's possible for the race.
 */
export function goalSeconds(goal: string | undefined, target: RaceTarget | null): number | null {
  const g = (goal || "").toLowerCase();
  const km = target?.km ?? null, tri = target?.legs ? target.legs.swimKm + target.legs.rideKm + target.legs.runKm : null;
  if (!g || (!km && !tri)) return null;
  // Seconds per km that a real finisher could hold, to tell 1:55 (h:mm) from 45:30 (mm:ss).
  const [lo, hi] = tri ? [60, 600] : target?.sport === "ride" ? [60, 360] : target?.sport === "swim" ? [550, 3600] : [145, 900];
  const ok = (s: number) => { const p = s / (km ?? (tri as number)); return p >= lo && p <= hi; };
  const tries: number[] = [];
  let m: RegExpMatchArray | null;
  if ((m = g.match(/(\d{1,2}):(\d{2}):(\d{2})/))) tries.push(+m[1] * 3600 + +m[2] * 60 + +m[3]);
  else if ((m = g.match(/(\d{1,3}):(\d{2})/))) tries.push(+m[1] * 3600 + +m[2] * 60, +m[1] * 60 + +m[2]);
  else if ((m = g.match(/(\d{1,2}(?:\.\d+)?)\s*-?\s*h(?:ou)?rs?\b\s*(?:and\s*)?(\d{1,2})?/)) || (m = g.match(/(\d{1,2})\s*h\s*(\d{1,2})?/))) tries.push(+m[1] * 3600 + +(m[2] || 0) * 60);
  else if ((m = g.match(/(\d{1,3})\s*-?\s*min/))) tries.push(+m[1] * 60);
  else if ((m = g.match(/\b(?:sub|under|below)[\s-]*(\d{1,3})\b/))) tries.push(+m[1] * 3600, +m[1] * 60);
  return tries.find(ok) ?? null;
}

/** The likely finish time for the profile's race from training up to `now`, in seconds. */
export function likelyFinish(target: RaceTarget | null, activities: readonly TrainingActivity[], now: number): number | null {
  if (!target) return null;
  const p = predictRace(target, activities as TrainingActivity[], now);
  return target.legs ? p.total : p.run ?? p.ride ?? p.swim;
}

// ---------- The parts ----------

/** Planned sessions due in the last two weeks, each worth how much of it was done. */
function planPart(i: Required<Pick<AssessmentInput, "activities" | "sessions" | "connected">>, today: string): { part: Part; due: number } {
  const label = "Following your plan";
  const byDate = activitiesByDate(i.activities);
  const from = addDays(today, -PLAN_DAYS);
  const due = i.sessions.filter((s) => s.sport !== "rest" && s.date >= from && (s.date < today || (s.date === today && isSessionDone(s, byDate.get(s.date)))));
  if (!due.length) return { part: part("plan", label, null, i.sessions.length ? "Your plan has only just started." : "No training plan to compare with yet."), due: 0 };
  // Without Garmin, nothing ticked may just mean nothing was ticked: that's not a zero.
  if (!i.connected && !due.some((s) => s.done)) return { part: part("plan", label, null, `None of your last ${plural(due.length, "session")} ticked as done yet.`), due: 0 };
  const log = buildWorkoutLog(i.activities, due, today, PLAN_DAYS);
  let total = 0, got = 0, done = 0, short = 0, swapped = 0;
  for (const s of due) {
    const min = Math.max(20, sessionMinutes(s));
    total += min;
    const acts = log.workouts.filter((w) => w.date === s.date);
    if (isSessionDone(s, byDate.get(s.date))) {
      done++;
      // Ticked by hand counts in full; a synced workout well under the plan counts for part.
      if (!s.done && acts.some((w) => w.verdict === "short") && !acts.some((w) => w.verdict === "planned" || w.verdict === "long")) { short++; got += min * 0.6; } else got += min;
    } else if (acts.some((w) => w.verdict === "extra" && w.min >= 20)) { swapped++; got += min * 0.7; }
  }
  const bits = [`${done} of ${plural(due.length, "session")} done in the last 2 weeks`, short ? `${short} cut short` : "", swapped ? `${swapped} swapped for your own workout` : ""].filter(Boolean);
  return { part: part("plan", label, (got / total) * 100, `${bits.join(", ")}.`), due: due.length };
}

function loadPart(activities: readonly TrainingActivity[], now: number, easing: boolean): Part {
  const label = "Training load";
  const first = activities.reduce((m, a) => Math.min(m, a.startTime), Infinity);
  const r = loadRatio(activities as TrainingActivity[], now);
  if (r.ratio === null || first > now - 21 * DAY_MS) return part("load", label, null, "Needs about 3 weeks of workouts to compare with.");
  const n = r.ratio;
  if (n < 0.8 && easing) return part("load", label, 95, `Lighter than usual (${n}× your normal week), as it should be at this point in your plan.`);
  if (n > 1.5) return part("load", label, 20, `A jump to ${n}× your normal week. Injury risk is higher, so ease off.`);
  if (n > 1.3) return part("load", label, 60, `Building fast at ${n}× your normal week. Keep the next few days easy.`);
  if (n >= 0.8) return part("load", label, 95, `Steady at ${n}× your normal week.`);
  return part("load", label, n >= 0.5 ? 60 : 35, `Lighter than usual: ${n}× your normal week.`);
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const DAYS_28 = 28 * DAY_MS;

/** Percent change in speed per heartbeat, the last 4 weeks against the 4 before. Outdoor, steady-length sessions only. */
export function efficiencyChange(activities: readonly TrainingActivity[], sport: "run" | "ride", now: number): number | null {
  const eff = (from: number, to: number) => activities
    .filter((a) => (sport === "run" ? isRun(a) : sportOf(a.type) === "ride") && !a.isIndoor && a.startTime > from && a.startTime <= to && (a.avgHeartRate ?? 0) > 80 && a.duration >= 20 * 60 && a.distance > 0)
    .map((a) => a.distance / ((a.movingTime ?? a.duration) / 3600) / (a.avgHeartRate as number));
  const late = eff(now - DAYS_28, now), early = eff(now - 2 * DAYS_28, now - DAYS_28);
  return late.length >= 3 && early.length >= 3 ? (mean(late) / mean(early) - 1) * 100 : null;
}

function fitnessPart(i: AssessmentInput, target: RaceTarget | null, now: number): Part {
  const label = "Fitness trend";
  const sports: ("run" | "ride")[] = target?.sport === "run" ? ["run"] : target?.sport === "ride" ? ["ride"] : ["run", "ride"];
  const changes: number[] = [];
  const bits: string[] = [];
  for (const s of sports) {
    const v = garminVo2(i.activities as TrainingActivity[], (i.wellness || []) as DailyWellness[], s);
    const upTo = v?.history.filter((h) => h.time <= now) ?? [];
    const last = upTo[upTo.length - 1], before = upTo.filter((h) => h.time <= now - 21 * DAY_MS).pop();
    if (last && before && last.time > now - DAYS_28) {
      const d = Math.round((last.value - before.value) * 10) / 10;
      changes.push((d / before.value) * 100);
      bits.push(`${s === "run" ? "running" : "cycling"} VO2 max ${d === 0 ? `steady at ${last.value}` : `${d > 0 ? "up" : "down"} ${Math.abs(d)} to ${last.value}`}`);
    }
    const e = efficiencyChange(i.activities, s, now);
    if (e !== null) {
      changes.push(clamp(e, -8, 8)); // heat and hills can swing this a lot
      bits.push(Math.abs(e) < 1 ? `same ${s === "run" ? "pace" : "speed"} for the same heart rate` : `${Math.abs(e).toFixed(0)}% ${e > 0 ? "faster" : "slower"} for the same heart rate`);
    }
  }
  if (!changes.length) return part("fitness", label, null, "Needs a few more weeks of runs or rides with heart rate.");
  const text = `${bits.join(", ")} over the last month.`;
  return part("fitness", label, 75 + mean(changes) * 8, text.charAt(0).toUpperCase() + text.slice(1));
}

function racePart(i: AssessmentInput, target: RaceTarget | null, now: number, today: string): Part {
  const label = "Race goal";
  if (!target) return part("race", label, null, "Pick a race to track your progress towards it.");
  const days = trainingPhase(target.date, today)?.days ?? null;
  if (days !== null && days < 0) return part("race", label, null, "Race day has passed.");
  const likely = likelyFinish(target, i.activities, now), goal = goalSeconds(i.profile?.goal, target);
  const scores: number[] = [];
  const bits: string[] = [];
  if (likely && goal) {
    const gap = (likely / goal - 1) * 100; // % slower than the goal
    scores.push(gap <= 0 ? 100 : gap <= 3 ? 85 - gap * 3 : clamp(76 - (gap - 3) * 5, 20));
    bits.push(gap <= 0 ? `On course for about ${raceTime(likely)}, inside your ${raceTime(goal)} goal` : `Predicted about ${raceTime(likely)}, ${gapText(likely - goal)} off your ${raceTime(goal)} goal`);
  }
  // Long run: most runners need about three quarters of the distance in training, less when it's far off.
  if (target.runKm && target.runKm >= 10 && i.activities.length) {
    const weeks = days === null ? 8 : days / 7;
    const need = Math.min(32, target.runKm * 0.75) * clamp(1 - (weeks - 3) * 0.04, 0.5, 1);
    const have = longestRecentRun(i.activities as TrainingActivity[], now);
    scores.push(clamp((have / need) * 90, 10, 95));
    bits.push(have ? `longest recent run ${have.toFixed(1)} km${have < need ? ` (aim for ${Math.round(need)} km by now)` : ""}` : "no long run yet");
  }
  if (!scores.length) return part("race", label, null, "Needs more training in your race’s sport to judge.");
  const text = `${bits.join("; ")}.`;
  return part("race", label, mean(scores), text.charAt(0).toUpperCase() + text.slice(1));
}

function recoveryPart(wellness: readonly DailyWellness[], today: string): Part {
  const label = "Recovery";
  const upTo = wellness.filter((d) => d.date <= today);
  const last = upTo[upTo.length - 1];
  if (!last || last.date < addDays(today, -2)) return part("recovery", label, null, "Wear your watch overnight to track recovery.");
  const r = readinessFromWellness(upTo);
  if (r.score === null) return part("recovery", label, null, "Wear your watch overnight to track recovery.");
  // Same levels as the readiness ring: ready 70+, moderate 45+.
  return part("recovery", label, r.level === "ready" ? 90 : r.level === "moderate" ? 70 : 35, r.level === "ready" ? `Well recovered (readiness ${r.score}).` : r.level === "moderate" ? `Mostly recovered (readiness ${r.score}).` : `Below your usual (readiness ${r.score}). Take it easy today.`);
}

// ---------- The whole ----------

const NEXT: Record<Part["key"], string> = {
  plan: "Aim to finish the next few planned sessions, even if you shorten them. If the plan doesn’t fit your week, ask the coach to change it.",
  load: "Bring your week back towards normal: no sudden jumps, no long gaps.",
  fitness: "Keep most sessions easy and don’t skip the hard one. Heat can also slow you down, so compare early-morning sessions.",
  race: "Put your long session and race-pace work first each week.",
  recovery: "Sleep and easy days come first until your recovery is back to normal.",
};

export function assess(i: AssessmentInput): Assessment {
  const now = i.now ?? Date.now();
  const today = sgDate(now);
  const activities = i.connected ? i.activities.filter((a) => a && Number.isFinite(a.startTime) && a.startTime <= now) : [];
  const input = { ...i, activities };
  const target = raceTarget(i.profile);
  const phase = trainingPhase(i.profile?.race_date, today)?.phase;
  const easing = phase === "taper" || phase === "race_week" || !!seasonWeek(i.season, today)?.recovery;
  const plan = planPart(input, today);
  const parts = [plan.part];
  if (i.connected) parts.push(loadPart(activities, now, easing), fitnessPart(input, target, now), racePart(input, target, now, today), recoveryPart(i.wellness || [], today));
  const known = parts.filter((p): p is Part & { score: number } => p.score !== null);
  const weight = known.reduce((t, p) => t + WEIGHT[p.key], 0);
  const recent = activities.filter((a) => a.startTime > now - DAYS_28).length;
  // Enough to go on: several planned sessions due, or a month with regular training in it.
  const enough = plan.due >= 4 || (recent >= 4 && weight >= 40);
  if (!enough) {
    return { score: null, verdict: "Not enough yet", tone: null, parts, next: i.connected ? "A couple of weeks of workouts, or a few planned sessions, will give you a score." : "Tick off a few planned sessions, or connect Garmin, to get a score." };
  }
  const score = Math.round(known.reduce((t, p) => t + p.score * WEIGHT[p.key], 0) / weight);
  // A load spike or poor recovery can't hide behind good scores elsewhere.
  const risk = known.some((p) => (p.key === "load" && p.score <= 20));
  const verdict = risk ? "Ease off a little" : score >= 85 ? "Going really well" : score >= 70 ? "On track" : score >= 50 ? "Could be better" : "Falling behind";
  // The tip is for whatever holds the score back most; recovery only when it's really down.
  const worst = known.filter((p) => p.score < 75 && (p.key !== "recovery" || p.tone === "warn"))
    .sort((a, b) => (100 - b.score) * WEIGHT[b.key] - (100 - a.score) * WEIGHT[a.key])[0] as Part | undefined;
  return { score, verdict, tone: risk ? "warn" : score >= 70 ? "good" : score >= 50 ? "ok" : "warn", parts, next: risk ? NEXT.load : worst ? NEXT[worst.key] : "Keep doing what you’re doing." };
}

export interface WorkoutEffect {
  entry: WorkoutEntry;
  /** Points the workout added or took away, or null without a score on both sides. */
  change: number | null;
  text: string;
}

/** The latest workout (last 7 days) and what it did to the score. */
export function latestEffect(i: AssessmentInput): WorkoutEffect | null {
  const now = i.now ?? Date.now(), today = sgDate(now);
  if (!i.connected) return null;
  const last = i.activities.filter((a) => a.startTime <= now && a.startTime > now - 7 * DAY_MS).reduce<TrainingActivity | null>((m, a) => (!m || a.startTime > m.startTime ? a : m), null);
  const entry = last && buildWorkoutLog(i.activities, i.sessions, today, 7).workouts.find((w) => w.id === last.id);
  if (!last || !entry) return null;
  const after = assess({ ...i, now }).score, before = assess({ ...i, now, activities: i.activities.filter((a) => a.id !== last.id) }).score;
  const how = { planned: "just as planned", short: "shorter than planned", long: "longer than planned", extra: "your own workout, outside the plan", unplanned: "your own workout" }[entry.verdict];
  return { entry, change: after !== null && before !== null ? after - before : null, text: `${workoutText(entry)}: ${how}` };
}

/** The score after each of the last `n` workouts, oldest first (workouts without a score are left out). */
export function scoreHistory(i: AssessmentInput, n = 12): { time: number; score: number }[] {
  const now = i.now ?? Date.now();
  if (!i.connected) return [];
  return [...i.activities].filter((a) => a.startTime <= now).sort((a, b) => a.startTime - b.startTime).slice(-n)
    .flatMap((a) => { const s = assess({ ...i, now: Math.min(now, a.startTime + a.duration * 1000 + 60_000) }).score; return s === null ? [] : [{ time: a.startTime, score: s }]; });
}

/** The assessment for the coach's context, in a few short lines. */
export function assessmentText(a: Assessment): string {
  if (a.score === null) return "";
  return [`Training assessment shown in the app: ${a.score}/100, ${a.verdict}.`, ...a.parts.filter((p) => p.score !== null).map((p) => `${p.label} ${p.score}/100: ${p.text}`)].join("\n");
}
