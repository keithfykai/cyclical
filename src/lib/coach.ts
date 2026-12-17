// AI Coach: profile, plans and message text; changing a saved plan, photos in the chat.
// Ported from lib.js (lines 804-993, 1066-1111).
import { normalizeSteps, stepsMinutes } from "./zwift.ts";
import type { RideStep } from "./zwift.ts";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export type Weekday = (typeof DAYS)[number];

const clampNum = (v: unknown, lo: number, hi: number): number | undefined =>
  Number.isFinite(+(v as number)) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, +(v as number))) : undefined;
const cut = (s: unknown, n: number): string | undefined => (typeof s === "string" ? s.trim().slice(0, n) : undefined);
const isoDate = (s: unknown): string | undefined =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined;
const dayName = (s: unknown): Weekday | undefined => {
  const t = typeof s === "string" ? s.trim().toLowerCase() : "";
  return DAYS.find((d) => d.toLowerCase() === t || d.slice(0, 3).toLowerCase() === t);
};

/** Goal race types: triathlon distances, running races, a cycling event, an open-water swim, or none. */
export const RACE_TYPES = [
  "sprint", "olympic", "70.3", "ironman",
  "5k", "10k", "half_marathon", "marathon", "ultra",
  "ride", "swim", "none",
] as const;
export const TRI_RACE_TYPES = ["sprint", "olympic", "70.3", "ironman"] as const;
export const RUN_RACE_TYPES = ["5k", "10k", "half_marathon", "marathon", "ultra"] as const;
export const SWIM_LEVELS = ["beginner", "intermediate", "strong"] as const;
export const EXPERIENCE = ["first_triathlon", "some_races", "experienced"] as const;
/** Training approaches the athlete can pick; the coach follows the chosen one's rules. */
export const METHODOLOGIES = ["polarised", "classic", "maf", "time_crunched", "norwegian"] as const;
export const WEEKDAYS: readonly Weekday[] = DAYS;

export type RaceType = (typeof RACE_TYPES)[number];
export type TriRaceType = (typeof TRI_RACE_TYPES)[number];
export type RunRaceType = (typeof RUN_RACE_TYPES)[number];
/** The sport of a goal race. */
export type RaceSport = "triathlon" | "run" | "ride" | "swim";

/** The sport of a race type: triathlon, run, ride or swim, or null for none (or unknown). */
export function raceSport(type: string | null | undefined): RaceSport | null {
  if ((TRI_RACE_TYPES as readonly string[]).includes(type as string)) return "triathlon";
  if ((RUN_RACE_TYPES as readonly string[]).includes(type as string)) return "run";
  if (type === "ride" || type === "swim") return type;
  return null;
}

/** Fixed distances (km) of the standard running races. */
export const RUN_RACE_KM: Record<Exclude<RunRaceType, "ultra">, number> = { "5k": 5, "10k": 10, half_marathon: 21.0975, marathon: 42.195 };
/** The ultra distance assumed when the athlete hasn't given one (km). */
export const ULTRA_DEFAULT_KM = 50;
export const RACE_DISTANCE_LIMITS = [0.4, 400] as const;

/**
 * The goal race's distance in km for a single-sport race: race_distance_km when given (an override
 * for 5k–marathon), else the standard distance (50 km for an ultra). Null for a triathlon (its legs
 * are fixed), none, or a ride or swim without a distance.
 */
export function raceDistanceKm(profile: Pick<Profile, "race_type" | "race_distance_km"> | null | undefined): number | null {
  const type = profile?.race_type;
  const sport = raceSport(type);
  if (!sport || sport === "triathlon") return null;
  const given = profile?.race_distance_km;
  if (typeof given === "number" && given >= RACE_DISTANCE_LIMITS[0] && given <= RACE_DISTANCE_LIMITS[1]) return given;
  if (type === "ultra") return ULTRA_DEFAULT_KM;
  if (sport === "run") return RUN_RACE_KM[type as Exclude<RunRaceType, "ultra">];
  return null;
}
export type SwimLevel = (typeof SWIM_LEVELS)[number];
export type Experience = (typeof EXPERIENCE)[number];
export type Methodology = (typeof METHODOLOGIES)[number];

/** The athlete profile saved by the coach (localStorage coach:v1 and Firestore users/{uid}.profile). */
export const SETTINGS = ["outdoor", "indoor"] as const;
export type Setting = (typeof SETTINGS)[number];

export interface Profile {
  name?: string;
  race_name?: string;
  race_type?: RaceType;
  /** Race distance in km: needed for an ultra, a cycling event or a swim; an override for the others. */
  race_distance_km?: number;
  race_date?: string;
  race_location?: string;
  race_url?: string;
  /** Course facts from the race list or the athlete (climbing, conditions, water temperature). */
  race_course?: string;
  /** Total bike climbing on the race course in metres. */
  race_bike_elevation_m?: number;
  goal?: string;
  experience?: Experience;
  methodology?: Methodology;
  age?: number;
  weekly_hours?: number;
  long_ride_km?: number;
  long_run_km?: number;
  swim_level?: SwimLevel;
  rest_day?: Weekday;
  long_days?: Weekday[];
  ftp_w?: number;
  run_threshold_pace?: string;
  swim_css_per_100m?: string;
  max_hr?: number;
  indoor_trainer?: boolean;
  /** Where they'd rather ride and run. Missing: no preference (outdoors, or inside in bad weather). */
  ride_setting?: Setting;
  run_setting?: Setting;
  injuries?: string;
  notes?: string;
}

/** The profile with the target race and its goal removed, keeping everything about the athlete. Null when nothing is left. */
export function withoutRace(p: Profile | null | undefined): Profile | null {
  if (!p) return null;
  const { race_name: _a, race_type: _b, race_distance_km: _c, race_date: _d, race_location: _e, race_url: _f, race_course: _g, race_bike_elevation_m: _h, goal: _i, ...rest } = p;
  return Object.keys(rest).length ? rest : null;
}
export const hasRace = (p: Profile | null | undefined): boolean => !!p && !!(p.race_name || p.race_date || p.goal || (p.race_type && p.race_type !== "none"));

/** "m:ss" for a pace between lo and hi minutes, or undefined. */
const paceText = (v: unknown, lo: number, hi: number): string | undefined => {
  const s = String(v ?? "").trim();
  const m = s.match(/^(\d{1,2}):([0-5]\d)$/);
  const n = m ? +m[1] + +m[2] / 60 : NaN;
  return n >= lo && n <= hi && m ? `${+m[1]}:${m[2]}` : undefined;
};

/**
 * Merge an update (from the coach or the profile form) into a saved athlete profile, keeping only
 * known, sane fields. An empty string or null for a field clears it.
 */
export function normalizeProfile(saved: Profile | null | undefined, update: Record<string, unknown> | null | undefined): Profile {
  const out: Record<string, unknown> = { ...(saved || {}) };
  const u: Record<string, unknown> = update || {};
  const set = (k: string, v: unknown) => {
    if (u[k] === "" || u[k] === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  };
  const oneOf = (k: string, list: readonly string[]) => set(k, list.includes(u[k] as string) ? u[k] : undefined);
  set("name", cut(u.name, 60) || undefined);
  set("race_name", cut(u.race_name, 80) || undefined);
  oneOf("race_type", RACE_TYPES);
  set("race_distance_km", clampNum(u.race_distance_km, ...RACE_DISTANCE_LIMITS));
  set("race_date", isoDate(u.race_date));
  set("race_location", cut(u.race_location, 80) || undefined);
  set("race_url", typeof u.race_url === "string" && /^https:\/\/[^\s"<>]+$/.test(u.race_url.trim()) ? u.race_url.trim().slice(0, 300) : undefined);
  set("race_course", cut(u.race_course, 400) || undefined);
  set("race_bike_elevation_m", clampNum(u.race_bike_elevation_m, 0, 5000));
  set("goal", cut(u.goal, 120) || undefined);
  oneOf("experience", EXPERIENCE);
  oneOf("methodology", METHODOLOGIES);
  set("age", clampNum(u.age, 14, 90));
  set("weekly_hours", clampNum(u.weekly_hours, 1, 40));
  set("long_ride_km", clampNum(u.long_ride_km, 0, 400));
  set("long_run_km", clampNum(u.long_run_km, 0, 60));
  oneOf("swim_level", SWIM_LEVELS);
  set("rest_day", dayName(u.rest_day));
  if (Array.isArray(u.long_days)) {
    const days = [...new Set(u.long_days.map(dayName).filter(Boolean))];
    if (days.length) out.long_days = days; else delete out.long_days;
  }
  set("ftp_w", clampNum(u.ftp_w, 50, 600));
  set("run_threshold_pace", paceText(u.run_threshold_pace, 2.5, 12));
  set("swim_css_per_100m", paceText(u.swim_css_per_100m, 0.75, 5));
  set("max_hr", clampNum(u.max_hr, 120, 230));
  if (typeof u.indoor_trainer === "boolean") out.indoor_trainer = u.indoor_trainer;
  oneOf("ride_setting", SETTINGS);
  oneOf("run_setting", SETTINGS);
  set("injuries", cut(u.injuries, 300) || undefined);
  set("notes", cut(u.notes, 400) || undefined);
  return out as Profile;
}

export type TrainingPhaseName = "base" | "build" | "peak" | "taper" | "race_week" | "done";
export interface TrainingPhase {
  days: number;
  weeks: number;
  phase: TrainingPhaseName;
}

/** Weeks to race day and the training phase: base, build, peak, taper, race_week or done. */
export function trainingPhase(raceDate: string | null | undefined, today: string | null | undefined): TrainingPhase | null {
  if (!isoDate(raceDate) || !isoDate(today)) return null;
  const days = Math.round((Date.parse(raceDate as string) - Date.parse(today as string)) / 86400000);
  if (days < 0) return { days, weeks: 0, phase: "done" };
  const weeks = Math.floor(days / 7);
  const phase: TrainingPhaseName = days < 7 ? "race_week" : weeks < 2 ? "taper" : weeks < 8 ? "peak" : weeks < 16 ? "build" : "base";
  return { days, weeks, phase };
}

export const PLAN_SPORTS = ["ride", "run", "swim", "brick", "strength", "rest"] as const;
export type PlanSport = (typeof PLAN_SPORTS)[number];
export type TimeOfDay = "early_morning" | "morning" | "evening" | "any";
export const PLAN_LIMITS = { ride: [3, 200], run: [1, 50], elevation: [0, 1000], swim: [100, 10000] } as const;

/** One day of a training plan. */
export interface PlanSession {
  date: string;
  sport: PlanSport;
  title: string;
  time_of_day?: TimeOfDay;
  intensity?: string;
  duration_min?: number;
  details?: string;
  done?: boolean;
  distance_km?: number;
  elevation_m?: number;
  ride_km?: number;
  run_km?: number;
  swim_m?: number;
  /** The ride (or a brick's ride leg) is on an indoor trainer or gym bike. */
  indoor_ride?: boolean;
  /** The run (or a brick's run leg) is on a treadmill. */
  indoor_run?: boolean;
  /** An indoor ride's exact steps in % of FTP (a brick's are its ride leg). */
  steps?: RideStep[];
}

/** Where a session happens: "indoor", "outdoor", or "mixed" for a brick with one leg inside. Null for other sports. */
export function sessionSetting(s: Pick<PlanSession, "sport" | "indoor_ride" | "indoor_run">): Setting | "mixed" | null {
  if (s.sport === "ride") return s.indoor_ride ? "indoor" : "outdoor";
  if (s.sport === "run") return s.indoor_run ? "indoor" : "outdoor";
  if (s.sport !== "brick") return null;
  return s.indoor_ride && s.indoor_run ? "indoor" : s.indoor_ride || s.indoor_run ? "mixed" : "outdoor";
}

/** "Indoor", "Ride indoors" / "Run indoors" for a mixed brick, or "" outdoors. */
export function settingLabel(s: Pick<PlanSession, "sport" | "indoor_ride" | "indoor_run">): string {
  const w = sessionSetting(s);
  return w === "indoor" ? "Indoor" : w === "mixed" ? (s.indoor_ride ? "Ride indoors" : "Run indoors") : "";
}

/**
 * The athlete's indoor preferences on sessions from the coach that don't say where they are. One
 * the coach explicitly put outdoors (indoor_ride: false) stays outdoors.
 */
export function withSettings(sessions: unknown, profile: Profile | null | undefined): unknown {
  if (!Array.isArray(sessions) || !profile) return sessions;
  return sessions.map((s) => {
    if (!s || typeof s !== "object") return s;
    const x = { ...(s as Record<string, unknown>) };
    if (profile.ride_setting === "indoor" && (x.sport === "ride" || x.sport === "brick") && typeof x.indoor_ride !== "boolean") x.indoor_ride = true;
    if (profile.run_setting === "indoor" && (x.sport === "run" || x.sport === "brick") && typeof x.indoor_run !== "boolean") x.indoor_run = true;
    return x;
  });
}
/** One week of training: what save_week_plan delivers. */
export interface WeekPlan {
  title: string;
  week_start?: string;
  focus?: string;
  sessions: PlanSession[];
  /** Plan check notes shown to the athlete (warnings, or errors the coach couldn't fix). */
  issues?: string[];
}
/**
 * The saved plan (localStorage coach:v1 and Firestore users/{uid}.plan): the current week at the
 * top level (same shape as a single week, so older readers and the Telegram bot keep working),
 * plus the season plan and every stored week (past and upcoming, the current one included).
 */
export interface Plan extends WeekPlan {
  season?: Season;
  weeks?: WeekPlan[];
  /** Ids of synced workouts this plan already takes into account, so no device adapts to one twice. */
  adapted?: string[];
}

/** How much of a plan is done: { done, total } over sessions that aren't rest days. */
export function planProgress(plan: { sessions?: readonly PlanSession[] } | null | undefined): { done: number; total: number } {
  const work = ((plan && plan.sessions) || []).filter((x) => x.sport !== "rest");
  return { done: work.filter((x) => x.done).length, total: work.length };
}

/** What the athlete really did, from synced workouts (the training module provides it). */
export interface ActualTraining {
  /** A workout of the planned sport was recorded that day. */
  isDone(s: PlanSession): boolean;
  /** Hours trained between two dates, inclusive. */
  hours(from: string, to: string): number;
}

export type SessionStatus = "done" | "not done" | "today" | "upcoming";
export interface CoachContext {
  today: string;
  profile: Profile | null;
  race_countdown?: TrainingPhase;
  current_plan?: {
    title: string;
    focus: string;
    sessions: (Partial<PlanSession> & { date: string; sport: PlanSport; title: string; status: SessionStatus })[];
  };
  /** The season plan in brief, with this and next week's targets. */
  season?: SeasonSummary;
  /** Stored weeks before the current one, oldest first: planned vs done. */
  recent_weeks?: WeekSummary[];
  /** Stored weeks after the current one. */
  upcoming_weeks?: { week_start: string; title: string; planned_h: number }[];
}

/**
 * What the coach is told at the start of every request: the saved profile, the race countdown,
 * the current week with which sessions are done (past, unticked sessions count as not done), the
 * season plan's targets for this and next week, and a short history of recent weeks. With
 * `actual`, sessions done on the watch count as done without a tick, and recent weeks add the
 * hours really trained.
 */
export function coachContext(profile: Profile | null | undefined, plan: Partial<Plan> | null | undefined, today: string, actual?: ActualTraining | null): CoachContext {
  const p = profile && Object.keys(profile).length ? profile : null;
  const ctx: CoachContext = { today, profile: p };
  const ph = p && trainingPhase(p.race_date, today);
  if (ph) ctx.race_countdown = ph;
  const weeks = planWeeks(plan);
  const i = currentWeekIndex(weeks, today);
  const cur = i >= 0 ? weeks[i] : null;
  if (cur && cur.sessions.length) {
    ctx.current_plan = {
      title: cur.title,
      focus: cur.focus || "",
      sessions: cur.sessions.map((x) => {
        const status: SessionStatus = x.done || (actual && x.date <= today && actual.isDone(x)) ? "done" : x.date < today ? "not done" : x.date === today ? "today" : "upcoming";
        const keep: Record<string, unknown> = { date: x.date, sport: x.sport, title: x.title, status };
        for (const k of ["distance_km", "ride_km", "run_km", "swim_m", "elevation_m", "duration_min", "intensity", "indoor_ride", "indoor_run"] as const) if (x[k] !== undefined) keep[k] = x[k];
        return keep as NonNullable<CoachContext["current_plan"]>["sessions"][number];
      }),
    };
  }
  const season = plan && plan.season;
  if (season && Array.isArray(season.phases) && season.phases.length) ctx.season = seasonSummary(season, today);
  if (i > 0) ctx.recent_weeks = weeks.slice(Math.max(0, i - 6), i).map((w) => weekSummary(w, today, actual));
  const later = i >= 0 ? weeks.slice(i + 1) : [];
  if (later.length) ctx.upcoming_weeks = later.slice(0, 8).map((w) => ({ week_start: weekRange(w)[0], title: w.title, planned_h: round1(weekHours(w)) }));
  return ctx;
}

/**
 * Check a plan from the coach. Sessions are sorted by date, unknown sports dropped and
 * distances kept to what the app can build. Returns { plan, warnings }.
 */
export function normalizePlan(raw: unknown): { plan: Plan; warnings: string[] } {
  const warnings: string[] = [];
  const r = (raw || {}) as Record<string, unknown>;
  const sessions: PlanSession[] = [];
  for (const s of (Array.isArray(r.sessions) ? r.sessions.slice(0, 14) : []) as Record<string, unknown>[]) {
    if (!s || !PLAN_SPORTS.includes(s.sport as PlanSport) || !isoDate(s.date)) { warnings.push("Skipped a session with no valid sport or date."); continue; }
    const sport = s.sport as PlanSport;
    const date = s.date as string;
    const out: PlanSession = { date, sport, title: cut(s.title, 80) || sport };
    const opt = <K extends keyof PlanSession>(k: K, v: PlanSession[K] | undefined) => { if (v !== undefined) out[k] = v; };
    opt("time_of_day", ["early_morning", "morning", "evening", "any"].includes(s.time_of_day as string) ? (s.time_of_day as TimeOfDay) : undefined);
    opt("intensity", cut(s.intensity, 20));
    if (sport !== "rest" && +(s.duration_min as number) > 0) opt("duration_min", clampNum(s.duration_min, 5, 600));
    opt("details", cut(s.details, 600));
    if (s.done === true) out.done = true;
    const km = (v: unknown, [lo, hi]: readonly [number, number], what: string) => {
      const n = clampNum(v, lo, hi);
      if (n !== undefined && n !== +(v as number)) warnings.push(`${what} on ${date} changed from ${v} to ${n} km to fit the route builder.`);
      return n;
    };
    if (sport === "ride" || sport === "run") opt("distance_km", km(s.distance_km, PLAN_LIMITS[sport], sport === "ride" ? "Ride" : "Run"));
    if ((sport === "ride" || sport === "brick") && s.indoor_ride === true) out.indoor_ride = true;
    if ((sport === "run" || sport === "brick") && s.indoor_run === true) out.indoor_run = true;
    const steps = out.indoor_ride ? normalizeSteps(s.steps) : undefined;
    if (steps) {
      out.steps = steps;
      // What's shown and what's ridden must agree: the steps decide how long the ride is.
      const total = stepsMinutes(steps);
      if (sport === "ride") {
        if (out.duration_min && Math.abs(out.duration_min - total) > Math.max(5, total * 0.1)) warnings.push(`The steps on ${date} add up to ${total} min, not ${out.duration_min}; saved as ${total} min.`);
        out.duration_min = total;
      }
    } else if (out.indoor_ride && Array.isArray(s.steps)) warnings.push(`The steps on ${date} weren't valid, so they were left out.`);
    if ((sport === "ride" || sport === "brick") && !out.indoor_ride) opt("elevation_m", clampNum(s.elevation_m, ...PLAN_LIMITS.elevation));
    if (sport === "brick") {
      opt("ride_km", km(s.ride_km, PLAN_LIMITS.ride, "Brick ride"));
      opt("run_km", km(s.run_km, PLAN_LIMITS.run, "Brick run"));
    }
    if (sport === "swim") opt("swim_m", clampNum(s.swim_m, ...PLAN_LIMITS.swim));
    sessions.push(out);
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return {
    plan: {
      title: cut(r.title, 80) || "Your training week",
      week_start: isoDate(r.week_start) || (sessions[0] && sessions[0].date) || "",
      focus: cut(r.focus, 240) || "",
      sessions,
    },
    warnings,
  };
}

export type SessionAction =
  | { action: "route"; mode: "ride" | "run"; km: number; gain: number; label: string }
  | { action: "pools"; label: string }
  | { action: "gyms"; label: string };

/**
 * What a session's Build button does: build a route ({ action: "route", mode, km, gain }),
 * a brick's two legs, show pools, show gyms, or nothing for rest days. Indoor legs need no route:
 * they get a gym, unless it's a ride and the athlete has a trainer at home.
 */
export function sessionActions(s: Partial<PlanSession> | null | undefined, hasTrainer = false): SessionAction[] {
  if (!s) return [];
  const gym: SessionAction = { action: "gyms", label: "Find a gym" };
  if (s.sport === "ride" && s.indoor_ride) return hasTrainer ? [] : [gym];
  if (s.sport === "run" && s.indoor_run) return [gym];
  const gain = Math.round(s.elevation_m || 0);
  if ((s.sport === "ride" || s.sport === "run") && s.distance_km) {
    return [{ action: "route", mode: s.sport, km: Math.round(s.distance_km), gain: s.sport === "ride" ? gain : 0, label: "Build this route" }];
  }
  if (s.sport === "brick") {
    const out: SessionAction[] = [];
    if (s.ride_km && !s.indoor_ride) out.push({ action: "route", mode: "ride", km: Math.round(s.ride_km), gain, label: "Build ride leg" });
    if (s.run_km && !s.indoor_run) out.push({ action: "route", mode: "run", km: Math.round(s.run_km), gain: 0, label: "Build run leg" });
    if (s.indoor_run || (s.indoor_ride && !hasTrainer)) out.push(gym);
    return out;
  }
  if (s.sport === "swim") return [{ action: "pools", label: "Find a pool" }];
  if (s.sport === "strength") return [{ action: "gyms", label: "Find a gym" }];
  return [];
}

const TEXT_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Coach text to HTML: escaped, with **bold**, line breaks and "- " bullet lists. */
export function coachText(text: unknown): string {
  const escape = (s: string) => s.replace(/[&<>"']/g, (c) => TEXT_ESC[c]);
  const inline = (s: string) => escape(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const out: string[] = [];
  let list: string[] | null = null;
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    const m = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) { (list = list || []).push(`<li>${inline(m[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    if (line.trim()) out.push(`<p>${inline(line.replace(/^#+\s*/, ""))}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("");
}

// ---------- Changing a saved plan, photos in the chat ----------

export interface PlanChange {
  date: string;
  from: string | null;
  to: string;
}

/**
 * Apply the coach's changes to a saved plan: each update replaces the session on its date (or adds
 * the date). Other days, and their done ticks, are kept. Returns { plan, changes, warnings }, where
 * changes is [{ date, from, to }] with the old and new titles.
 */
export function mergePlanSessions(plan: Plan | null | undefined, updates: unknown): { plan: Plan; changes: PlanChange[]; warnings: string[] } {
  const { plan: clean, warnings } = normalizePlan({ sessions: updates });
  const sessions = ((plan && plan.sessions) || []).map((x) => ({ ...x }));
  const changes: PlanChange[] = [];
  for (const u of clean.sessions) {
    const i = sessions.findIndex((x) => x.date === u.date);
    changes.push({ date: u.date, from: i >= 0 ? sessions[i].title : null, to: u.sport === "rest" ? `Rest: ${u.title}` : u.title });
    if (i >= 0) sessions[i] = u; else sessions.push(u);
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return { plan: { ...(plan || { title: "Your training week", focus: "" }), sessions }, changes, warnings };
}

const EASY_WORDS = /easy|recovery|long|aerobic|endurance|zone ?[12]\b/i;
const HARD_WORDS = /hard|tempo|threshold|interval|vo2|race|sweet/i;

/**
 * Whether an update is really the same training: same sport, title and amounts, and not a switch
 * between easy and hard. Rewording, or leaving an amount out, doesn't count as a change.
 */
export function sameTraining(a: PlanSession, b: PlanSession): boolean {
  if (a.sport !== b.sport) return false;
  if (a.sport === "rest") return true;
  if (a.title.trim().toLowerCase() !== b.title.trim().toLowerCase()) return false;
  for (const k of ["distance_km", "ride_km", "run_km", "swim_m", "elevation_m", "duration_min"] as const) {
    if (a[k] !== undefined && b[k] !== undefined && a[k] !== b[k]) return false;
  }
  if (!a.indoor_ride !== !b.indoor_ride || !a.indoor_run !== !b.indoor_run) return false;
  const x = a.intensity || "", y = b.intensity || "";
  return !((EASY_WORDS.test(x) && HARD_WORDS.test(y)) || (HARD_WORDS.test(x) && EASY_WORDS.test(y)));
}

/** Tick or untick the session on a date. Returns the new plan, or null when no session is on it. */
export function setSessionDone<P extends { sessions?: PlanSession[] }>(plan: P | null | undefined, date: string, done: boolean): (P & { sessions: PlanSession[] }) | null {
  if (!plan || !Array.isArray(plan.sessions)) return null;
  const i = plan.sessions.findIndex((x) => x.date === date && x.sport !== "rest");
  if (i < 0) return null;
  const sessions = plan.sessions.map((x, j) => {
    if (j !== i) return x;
    const y = { ...x };
    if (done) y.done = true; else delete y.done;
    return y;
  });
  return { ...plan, sessions };
}

/** A chat message in the OpenAI-style format the coach Worker accepts. */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
export interface ChatMessage {
  role: "user" | "assistant" | "system" | "tool";
  content?: string | ChatContentPart[] | null;
  [extra: string]: unknown;
}

/**
 * Replace photos in past user messages with a short note, so stored and resent history stays small.
 * The coach already described each photo in its reply.
 */
export function stripImages(messages: readonly ChatMessage[] | null | undefined): ChatMessage[] {
  return (messages || []).map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    const parts = m.content;
    const text = parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n");
    const n = parts.filter((p) => p.type === "image_url").length;
    return { role: "user", content: `${text}${n ? `\n[${n} photo${n > 1 ? "s" : ""} shared earlier; see the coach's reply about ${n > 1 ? "them" : "it"}]` : ""}`.trim() };
  });
}

// ---------- Season plan ----------

export const SEASON_PHASES = ["base", "build", "peak", "taper", "race_week"] as const;
export type SeasonPhaseName = (typeof SEASON_PHASES)[number];
export const MILESTONE_KINDS = ["long_ride", "long_run", "long_swim", "brick", "rehearsal", "test", "open_water", "race", "other"] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

export interface SeasonPhase {
  phase: SeasonPhaseName;
  start: string;
  end: string;
  /** Typical weekly hours in this block (a week entry overrides it). */
  weekly_hours?: number;
  focus?: string;
}
export interface SeasonWeek {
  week_start: string;
  hours?: number;
  recovery?: boolean;
  note?: string;
}
export interface SeasonMilestone {
  date: string;
  kind: MilestoneKind;
  title: string;
  target?: string;
}
/** The macrocycle from today to race day (save_season_plan). */
export interface Season {
  title: string;
  race_date?: string;
  created?: string;
  phases: SeasonPhase[];
  weeks: SeasonWeek[];
  milestones: SeasonMilestone[];
  notes?: string;
}

const DAY_MS = 86400000;
/** A YYYY-MM-DD plus n days. */
export const addDaysIso = (d: string, n: number): string => new Date(Date.parse(d) + n * DAY_MS).toISOString().slice(0, 10);
/** Whole days from date a to date b (YYYY-MM-DD). */
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Check a season plan from the coach: phases sorted with valid date ranges, week targets and
 * milestones kept to known, sane values. Returns { season: null } with no usable phase.
 */
export function normalizeSeason(raw: unknown, today = ""): { season: Season | null; warnings: string[] } {
  const warnings: string[] = [];
  const r = (raw || {}) as Record<string, unknown>;
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n) : []) as Record<string, unknown>[];
  const phases: SeasonPhase[] = [];
  for (const x of list(r.phases, 12)) {
    const start = isoDate(x?.start), end = isoDate(x?.end);
    if (!x || !SEASON_PHASES.includes(x.phase as SeasonPhaseName) || !start || !end || end < start) { warnings.push("Skipped a phase with no valid name or dates."); continue; }
    const ph: SeasonPhase = { phase: x.phase as SeasonPhaseName, start, end };
    const h = clampNum(x.weekly_hours, 1, 40);
    if (h !== undefined) ph.weekly_hours = h;
    const focus = cut(x.focus, 160);
    if (focus) ph.focus = focus;
    phases.push(ph);
  }
  phases.sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 1; i < phases.length; i++) if (phases[i].start <= phases[i - 1].end) warnings.push(`The ${phases[i - 1].phase} and ${phases[i].phase} phases overlap.`);
  if (!phases.length) return { season: null, warnings: [...warnings, "A season plan needs at least one phase with a start and end date."] };
  const weeks = new Map<string, SeasonWeek>();
  for (const x of list(r.weeks, 80)) {
    const week_start = isoDate(x?.week_start);
    if (!week_start) continue;
    const w: SeasonWeek = { week_start };
    const h = clampNum(x.hours, 0, 40);
    if (h !== undefined) w.hours = h;
    if (x.recovery === true) w.recovery = true;
    const note = cut(x.note, 120);
    if (note) w.note = note;
    weeks.set(week_start, w);
  }
  const milestones: SeasonMilestone[] = [];
  for (const x of list(r.milestones, 40)) {
    const date = isoDate(x?.date), title = cut(x?.title, 80);
    if (!date || !title) continue;
    const m: SeasonMilestone = { date, kind: MILESTONE_KINDS.includes(x.kind as MilestoneKind) ? (x.kind as MilestoneKind) : "other", title };
    const target = cut(x.target, 80);
    if (target) m.target = target;
    milestones.push(m);
  }
  milestones.sort((a, b) => a.date.localeCompare(b.date));
  const season: Season = {
    title: cut(r.title, 80) || "Your season",
    phases,
    weeks: [...weeks.values()].sort((a, b) => a.week_start.localeCompare(b.week_start)),
    milestones,
  };
  const race = isoDate(r.race_date);
  if (race) season.race_date = race;
  if (isoDate(today)) season.created = today;
  const notes = cut(r.notes, 400);
  if (notes) season.notes = notes;
  return { season, warnings };
}

/** Where a date falls in the season: its phase, week number, hour target and milestones that week. */
export interface SeasonWeekInfo {
  phase: SeasonPhaseName;
  week: number;
  of: number;
  hours?: number;
  recovery: boolean;
  focus?: string;
  note?: string;
  milestones: SeasonMilestone[];
}

/** The season week holding `date` (the 7 days from it for milestones), or null outside the season. */
export function seasonWeek(season: Season | null | undefined, date: string): SeasonWeekInfo | null {
  if (!season || !Array.isArray(season.phases) || !season.phases.length || !isoDate(date)) return null;
  const ph = season.phases.find((p) => p.start <= date && date <= p.end);
  if (!ph) return null;
  const first = season.phases[0].start;
  const last = season.phases[season.phases.length - 1].end;
  const w = (season.weeks || []).find((x) => x.week_start <= date && date < addDaysIso(x.week_start, 7));
  const end = addDaysIso(date, 6);
  const out: SeasonWeekInfo = {
    phase: ph.phase,
    week: Math.floor(daysBetween(first, date) / 7) + 1,
    of: Math.ceil((daysBetween(first, last) + 1) / 7),
    recovery: !!(w && w.recovery),
    milestones: (season.milestones || []).filter((m) => m.date >= date && m.date <= end),
  };
  const hours = w && w.hours !== undefined ? w.hours : ph.weekly_hours;
  if (hours !== undefined) out.hours = hours;
  if (ph.focus) out.focus = ph.focus;
  if (w && w.note) out.note = w.note;
  return out;
}

export interface SeasonSummary {
  title: string;
  phases: { phase: SeasonPhaseName; start: string; end: string; weekly_hours?: number }[];
  this_week: SeasonWeekInfo | null;
  next_week: SeasonWeekInfo | null;
  next_milestones: SeasonMilestone[];
}

/** The season in brief for the coach context: phases, this and next week's targets, next milestones. */
export function seasonSummary(season: Season, today: string): SeasonSummary {
  return {
    title: season.title,
    phases: season.phases.map(({ phase, start, end, weekly_hours }) => (weekly_hours === undefined ? { phase, start, end } : { phase, start, end, weekly_hours })),
    this_week: seasonWeek(season, today),
    next_week: seasonWeek(season, addDaysIso(today, 7)),
    next_milestones: (season.milestones || []).filter((m) => m.date >= today).slice(0, 4),
  };
}

// ---------- Plan history ----------

/** How many stored weeks are kept: recent past weeks and upcoming ones (Firestore docs stay small). */
export const KEEP_PAST_WEEKS = 12;
export const KEEP_UPCOMING_WEEKS = 8;

/** A stored week's first and last dates (from its sessions, else week_start). */
export function weekRange(w: Pick<WeekPlan, "sessions" | "week_start">): [string, string] {
  const dates = (w.sessions || []).map((x) => x.date).sort();
  const first = dates[0] || w.week_start || "";
  return [first, dates[dates.length - 1] || (first && addDaysIso(first, 6))];
}

const weekOnly = (p: Partial<Plan>): WeekPlan => {
  const w: WeekPlan = { title: p.title || "Your training week", sessions: Array.isArray(p.sessions) ? p.sessions : [] };
  if (p.week_start) w.week_start = p.week_start;
  if (p.focus) w.focus = p.focus;
  if (Array.isArray(p.issues) && p.issues.length) w.issues = p.issues;
  return w;
};

/** Every stored week, sorted by date. An older saved plan (one week, no weeks list) is one week. */
export function planWeeks(plan: Partial<Plan> | null | undefined): WeekPlan[] {
  if (!plan) return [];
  const list = Array.isArray(plan.weeks) && plan.weeks.length
    ? plan.weeks.filter((w) => w && Array.isArray(w.sessions) && w.sessions.length)
    : Array.isArray(plan.sessions) && plan.sessions.length ? [weekOnly(plan)] : [];
  return list.slice().sort((a, b) => weekRange(a)[0].localeCompare(weekRange(b)[0]));
}

/** The current week: the one holding today, else the nearest upcoming one, else the latest. -1 for none. */
export function currentWeekIndex(weeks: readonly WeekPlan[], today: string): number {
  let best = -1;
  weeks.forEach((w, i) => {
    const [a, b] = weekRange(w);
    if (a <= today && today <= b) best = i; // sorted, so the latest-starting holder wins
  });
  if (best >= 0) return best;
  const next = weeks.findIndex((w) => weekRange(w)[0] > today);
  return next >= 0 ? next : weeks.length - 1;
}

/**
 * Add a week to the stored weeks. Sessions of other weeks on the new week's dates are replaced;
 * a week left with no sessions is dropped. Weeks on other dates (and their done ticks) are kept.
 */
export function addWeek(weeks: readonly WeekPlan[], week: WeekPlan): WeekPlan[] {
  const [a, b] = weekRange(week);
  const out: WeekPlan[] = [];
  for (const w of weeks) {
    const sessions = w.sessions.filter((x) => x.date < a || x.date > b);
    if (sessions.length === w.sessions.length) out.push(w);
    else if (sessions.length) out.push({ ...w, sessions, week_start: sessions[0].date });
  }
  out.push(week);
  return out.sort((x, y) => weekRange(x)[0].localeCompare(weekRange(y)[0]));
}

/** Keep the current week, the latest KEEP_PAST_WEEKS before it and the next KEEP_UPCOMING_WEEKS. */
export function capWeeks(weeks: readonly WeekPlan[], today: string): WeekPlan[] {
  const i = currentWeekIndex(weeks, today);
  if (i < 0) return [];
  return weeks.slice(Math.max(0, i - KEEP_PAST_WEEKS), i + 1 + KEEP_UPCOMING_WEEKS);
}

/**
 * The saved plan from the stored weeks and season: the current week at the top level (what the
 * Today card, calendar and Telegram bot read), with `weeks` and `season` alongside. Null when empty.
 */
export function composePlan(weeks: readonly WeekPlan[], season: Season | null | undefined, today: string): Plan | null {
  const kept = capWeeks(weeks.slice().sort((a, b) => weekRange(a)[0].localeCompare(weekRange(b)[0])), today);
  if (!kept.length && !season) return null;
  const cur = kept[currentWeekIndex(kept, today)];
  const plan: Plan = cur ? { ...cur } : { title: season ? season.title : "Your training week", focus: "", sessions: [] };
  if (season) plan.season = season;
  if (kept.length) plan.weeks = kept;
  return plan;
}

/** Every stored session, in date order (the calendar shows upcoming weeks too). */
export function allPlanSessions(plan: Partial<Plan> | null | undefined): PlanSession[] {
  return planWeeks(plan).flatMap((w) => w.sessions).sort((a, b) => a.date.localeCompare(b.date));
}

const RIDE_KMH = 25;
const RUN_MIN_PER_KM = 6.5;
const SWIM_MIN_PER_KM = 25;

/** A session's minutes: its duration, else an estimate from its distance. */
export function sessionMinutes(s: Partial<PlanSession>): number {
  if (s.sport === "rest") return 0;
  if (s.duration_min && s.duration_min > 0) return s.duration_min;
  if (s.sport === "ride") return ((s.distance_km || 0) / RIDE_KMH) * 60;
  if (s.sport === "run") return (s.distance_km || 0) * RUN_MIN_PER_KM;
  if (s.sport === "swim") return ((s.swim_m || 0) / 1000) * SWIM_MIN_PER_KM;
  if (s.sport === "brick") return ((s.ride_km || 0) / RIDE_KMH) * 60 + (s.run_km || 0) * RUN_MIN_PER_KM;
  if (s.sport === "strength") return 45;
  return 0;
}

/** A brick's ride and run legs in minutes. */
function brickLegs(s: Partial<PlanSession>): { ride: number; run: number } {
  const ride = ((s.ride_km || 0) / RIDE_KMH) * 60, run = (s.run_km || 0) * RUN_MIN_PER_KM;
  const total = sessionMinutes(s);
  if (ride + run > 0) return { ride: (total * ride) / (ride + run), run: (total * run) / (ride + run) };
  return { ride: total * 0.8, run: total * 0.2 };
}

/** A week's planned hours. */
export function weekHours(w: Pick<WeekPlan, "sessions"> | null | undefined): number {
  return ((w && w.sessions) || []).reduce((t, x) => t + sessionMinutes(x), 0) / 60;
}

export interface WeekSummary {
  week_start: string;
  title: string;
  planned_h: number;
  done_h: number;
  sessions: number;
  done: number;
  /** Hours really trained in the week, the athlete's own workouts included (with Garmin). */
  actual_h?: number;
}

/** Planned vs done for one stored week (rest days don't count as sessions). */
export function weekSummary(w: WeekPlan, _today?: string, actual?: ActualTraining | null): WeekSummary {
  const work = w.sessions.filter((x) => x.sport !== "rest");
  const done = work.filter((x) => x.done || (actual && actual.isDone(x)));
  return {
    week_start: weekRange(w)[0],
    title: w.title,
    planned_h: round1(weekHours(w)),
    done_h: round1(weekHours({ sessions: done })),
    sessions: work.length,
    done: done.length,
    ...(actual ? { actual_h: actual.hours(...weekRange(w)) } : {}),
  };
}

/**
 * The planned load of the 7 days before `first`, across every stored week: { hours, days } where
 * days counts the dates that had an entry. Null when fewer than 5 of those days were planned.
 */
export function previousWeekLoad(weeks: readonly WeekPlan[], first: string): { hours: number; days: number } | null {
  const from = addDaysIso(first, -7);
  const before = weeks.flatMap((w) => w.sessions).filter((x) => x.date >= from && x.date < first);
  const days = new Set(before.map((x) => x.date)).size;
  return days >= 5 ? { hours: weekHours({ sessions: before }), days } : null;
}

// ---------- Plan checks ----------

export interface PlanIssue {
  level: "error" | "warning";
  code: string;
  message: string;
}
export interface PlanCheckContext {
  /** The week's phase (from the season plan), else worked out from the race date. */
  phase?: TrainingPhaseName;
  /** A lighter recovery week. */
  recovery?: boolean;
  /** The season plan's hours for this week. */
  target_hours?: number;
  /** The previous stored week's planned hours. */
  previous_hours?: number;
  previous_recovery?: boolean;
  /** Checking a changed week (update_plan_sessions): missing sessions only warn, so easing a week is fine. */
  partial?: boolean;
  /** Whole weeks from today to the week's first day (0 = this or next week). */
  weeks_ahead?: number;
}

/**
 * Beyond this many weeks out, the profile's weekly hours describe today's training, not that week's:
 * without a season target they don't cap the week (the athlete will have built up by then).
 */
export const PROFILE_HOURS_HORIZON_WEEKS = 3;

/** What the coach is told when a change to a saved week is sent back. */
export const PLAN_UPDATE_FIX_HINT = "Not changed yet. Your change adds the errors listed. Send update_plan_sessions again with just the changed days fixed. Don't resend the whole week with save_week_plan: that would drop the athlete's done ticks.";

const HARD = new Set(["intervals", "tempo", "race_pace"]);
/** Long session minimums (min) in build and peak weeks, by race type. */
const TRI_LONG: Record<TriRaceType, { ride: number; run: number }> = {
  sprint: { ride: 60, run: 40 }, olympic: { ride: 90, run: 50 }, "70.3": { ride: 150, run: 60 }, ironman: { ride: 210, run: 60 },
};
const RUN_LONG: Record<RunRaceType, number> = { "5k": 45, "10k": 55, half_marathon: 75, marathon: 90, ultra: 120 };
const fmtH = (min: number) => (min >= 60 ? `${round1(min / 60)} h` : `${Math.round(min)} min`);

/**
 * Check a week plan against sound training rules for the athlete's goal, phase and hours. Errors
 * are things the coach should fix before saving; warnings are worth showing but don't block.
 * Lenient in base, recovery, taper and race weeks.
 */
export function validatePlan(plan: Pick<WeekPlan, "sessions">, profile: Profile | null | undefined, ctx: PlanCheckContext = {}): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const sessions = (plan && plan.sessions) || [];
  if (!sessions.length) return [{ level: "error", code: "empty", message: "The plan has no sessions." }];
  const p = profile || {};
  const dates = [...new Set(sessions.map((x) => x.date))].sort();
  const first = dates[0];
  const phase = ctx.phase || trainingPhase(p.race_date, first)?.phase;
  const recovery = !!ctx.recovery;
  const late = phase === "taper" || phase === "race_week" || phase === "done";
  const lenient = !phase || phase === "base" || late || recovery;
  const PARTIAL_SOFT = new Set(["days", "long_ride", "long_run", "swims", "brick", "hours_low", "same_day"]);
  const add = (level: PlanIssue["level"], code: string, message: string) => {
    issues.push({ level: ctx.partial && PARTIAL_SOFT.has(code) ? "warning" : level, code, message });
  };
  const sev: PlanIssue["level"] = lenient ? "warning" : "error";

  // Shape: 7 consecutive days, a rest or recovery day.
  if (dates.length !== 7 || daysBetween(first, dates[dates.length - 1]) !== 6) add("error", "days", `The week covers ${dates.length} day${dates.length === 1 ? "" : "s"}; plan exactly 7 days in a row, one entry per date.`);
  if (!sessions.some((x) => x.sport === "rest" || x.intensity === "recovery")) add("error", "rest", "Add at least one rest or recovery day.");

  // The race itself isn't training load: leave it out of the hard-session and hours checks, so a
  // race week with an opener the day before (and the race's own hours) isn't rejected.
  const training = p.race_date ? sessions.filter((x) => x.date !== p.race_date) : sessions;

  // Hard sessions: never on consecutive days, and no more than the methodology allows.
  const hard = training.filter((x) => HARD.has(x.intensity || ""));
  const hardDays = [...new Set(hard.map((x) => x.date))].sort();
  for (let i = 1; i < hardDays.length; i++) {
    if (daysBetween(hardDays[i - 1], hardDays[i]) === 1) add("error", "hard_back_to_back", `Hard sessions on ${hardDays[i - 1]} and ${hardDays[i]} are back to back; put an easy day between them.`);
  }
  const m = p.methodology;
  const hardMax = m === "maf" ? (phase === "peak" || late ? 1 : 0) : m === "norwegian" || m === "time_crunched" ? 3 : 2;
  if (hard.length > hardMax) {
    add("error", "too_hard", m === "maf" && hardMax === 0
      ? "Low heart rate (MAF) base weeks have no intervals, tempo or race-pace work: keep every session under the heart-rate cap."
      : `${hard.length} hard sessions (intervals, tempo or race pace) is too many; keep it to ${hardMax} this week.`);
  }

  // Long sessions and key sessions for the goal sport.
  const scale = phase === "base" || recovery ? 0.6 : 1;
  const farOut = ctx.target_hours === undefined && (ctx.weeks_ahead ?? 0) > PROFILE_HOURS_HORIZON_WEEKS;
  const hoursTarget = ctx.target_hours ?? (farOut ? undefined : p.weekly_hours);
  const capFor = (share: number, floor: number) => (hoursTarget ? Math.max(floor, hoursTarget * 60 * share) : Infinity);
  const rides = sessions.filter((x) => x.sport === "ride");
  const runs = sessions.filter((x) => x.sport === "run");
  const bricks = sessions.filter((x) => x.sport === "brick");
  const swims = sessions.filter((x) => x.sport === "swim");
  const longestRide = Math.max(0, ...rides.map(sessionMinutes), ...bricks.map((b) => brickLegs(b).ride));
  const longestRun = Math.max(0, ...runs.map(sessionMinutes));
  const sport = raceSport(p.race_type);
  const checkLong = (what: "ride" | "run", have: number, need: number) => {
    if (late || need <= 0 || have >= need) return;
    add(sev, `long_${what}`, have
      ? `The longest ${what} is ${fmtH(have)}; this week needs a long ${what} of at least ${fmtH(need)}.`
      : `Add a long ${what} (at least ${fmtH(need)}).`);
  };
  if (sport === "triathlon") {
    const t = TRI_LONG[p.race_type as TriRaceType];
    const needRide = Math.min(t.ride * scale, capFor(0.35, 45)), needRun = Math.min(t.run * scale, capFor(0.2, 30));
    checkLong("ride", longestRide, needRide);
    checkLong("run", longestRun, needRun);
    const longRide = rides.find((x) => sessionMinutes(x) === longestRide && longestRide >= needRide);
    const longRun = runs.find((x) => sessionMinutes(x) === longestRun && longestRun >= needRun);
    if (longRide && longRun && longRide.date === longRun.date) add(sev, "same_day", `The long ride and long run are both on ${longRide.date}; split them over two days, or make it a brick.`);
    if (phase !== "race_week" && phase !== "done") {
      const need = (p.race_type === "70.3" || p.race_type === "ironman") && (hoursTarget ?? p.weekly_hours ?? 0) >= 10 ? 3 : 2;
      if (swims.length < need) add(phase === "taper" ? "warning" : sev, "swims", `${swims.length} swim${swims.length === 1 ? "" : "s"} this week; plan at least ${need}.`);
    }
    if ((phase === "build" || phase === "peak") && !recovery && !bricks.length) add("error", "brick", "Build and peak weeks need a brick (a ride straight into a run).");
  } else if (sport === "run") {
    checkLong("run", longestRun, Math.min(RUN_LONG[p.race_type as RunRaceType] * scale, capFor(0.3, 30)));
  } else if (sport === "ride") {
    const event = raceDistanceKm(p);
    const need = Math.min(event ? Math.max(60, Math.min(240, (event / RIDE_KMH) * 60 * 0.6)) : 120, 240);
    checkLong("ride", longestRide, Math.min(need * scale, capFor(0.4, 45)));
  } else if (sport === "swim" && !late) {
    const need = hoursTarget && hoursTarget < 5 ? 2 : 3;
    if (swims.length < need) add(sev, "swims", `${swims.length} swim${swims.length === 1 ? "" : "s"} this week; plan at least ${need}.`);
  }
  if (phase === "base" && !recovery && (hoursTarget || 0) >= 6 && !sessions.some((x) => x.sport === "strength")) {
    add("warning", "strength", "Base weeks should include a strength session (30-45 min) when there's time.");
  }

  // Load: hours near the target, and no more than about 10% over last week.
  const planned = weekHours({ sessions: training }) * 60;
  if (hoursTarget) {
    const t = hoursTarget * 60;
    if (planned > t * 1.2) add(!late && (ctx.target_hours !== undefined || !lenient) ? "error" : "warning", "hours_high", `${fmtH(planned)} planned is well over the ${fmtH(t)} target for this week.`);
    else if (planned < t * 0.8 && (ctx.target_hours !== undefined || !lenient)) add("warning", "hours_low", `${fmtH(planned)} planned is well under the ${fmtH(t)} target for this week.`);
  }
  const prev = ctx.previous_hours;
  if (!late && prev && prev > 0 && !ctx.previous_recovery && planned > prev * 66 + 30) {
    add("error", "ramp", `${fmtH(planned)} is more than 10% over last week's ${fmtH(prev * 60)}; build by about 10% a week.`);
  }
  return issues;
}

/** The coach hint sent back with plan check errors. */
export const PLAN_FIX_HINT = "Not saved yet. Fix the errors and send the whole week again. Warnings are fine to keep if you have a reason.";
