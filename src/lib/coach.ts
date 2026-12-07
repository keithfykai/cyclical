// AI Coach: profile, plans and message text; changing a saved plan, photos in the chat.
// Ported from lib.js (lines 804-993, 1066-1111).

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
export interface Profile {
  name?: string;
  race_name?: string;
  race_type?: RaceType;
  /** Race distance in km: needed for an ultra, a cycling event or a swim; an override for the others. */
  race_distance_km?: number;
  race_date?: string;
  race_location?: string;
  race_url?: string;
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
  injuries?: string;
  notes?: string;
}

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
const PLAN_LIMITS = { ride: [3, 150], run: [1, 50], elevation: [0, 1000], swim: [100, 10000] } as const;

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
}
export interface Plan {
  title: string;
  week_start?: string;
  focus?: string;
  sessions: PlanSession[];
}

/** How much of a plan is done: { done, total } over sessions that aren't rest days. */
export function planProgress(plan: { sessions?: readonly PlanSession[] } | null | undefined): { done: number; total: number } {
  const work = ((plan && plan.sessions) || []).filter((x) => x.sport !== "rest");
  return { done: work.filter((x) => x.done).length, total: work.length };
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
}

/**
 * What the coach is told at the start of every request: the saved profile, the race countdown and
 * the current plan with which sessions are done (past, unticked sessions count as not done).
 */
export function coachContext(profile: Profile | null | undefined, plan: Partial<Plan> | null | undefined, today: string): CoachContext {
  const p = profile && Object.keys(profile).length ? profile : null;
  const ctx: CoachContext = { today, profile: p };
  const ph = p && trainingPhase(p.race_date, today);
  if (ph) ctx.race_countdown = ph;
  if (plan && Array.isArray(plan.sessions) && plan.sessions.length) {
    ctx.current_plan = {
      title: plan.title as string,
      focus: plan.focus || "",
      sessions: plan.sessions.map((x) => {
        const status: SessionStatus = x.done ? "done" : x.date < today ? "not done" : x.date === today ? "today" : "upcoming";
        const keep: Record<string, unknown> = { date: x.date, sport: x.sport, title: x.title, status };
        for (const k of ["distance_km", "ride_km", "run_km", "swim_m", "elevation_m", "duration_min", "intensity"] as const) if (x[k] !== undefined) keep[k] = x[k];
        return keep as NonNullable<CoachContext["current_plan"]>["sessions"][number];
      }),
    };
  }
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
    if (sport === "ride" || sport === "brick") opt("elevation_m", clampNum(s.elevation_m, ...PLAN_LIMITS.elevation));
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
 * a brick's two legs, show pools, show gyms, or nothing for rest days.
 */
export function sessionActions(s: Partial<PlanSession> | null | undefined): SessionAction[] {
  if (!s) return [];
  const gain = Math.round(s.elevation_m || 0);
  if ((s.sport === "ride" || s.sport === "run") && s.distance_km) {
    return [{ action: "route", mode: s.sport, km: Math.round(s.distance_km), gain: s.sport === "ride" ? gain : 0, label: "Build this route" }];
  }
  if (s.sport === "brick") {
    const out: SessionAction[] = [];
    if (s.ride_km) out.push({ action: "route", mode: "ride", km: Math.round(s.ride_km), gain, label: "Build ride leg" });
    if (s.run_km) out.push({ action: "route", mode: "run", km: Math.round(s.run_km), gain: 0, label: "Build run leg" });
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
