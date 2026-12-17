// Pure maths for the home page's Today card and health cards (Garmin "My Day" style): date
// series with gaps, personal baselines, verdicts, sleep debt, stress labels, weekly intensity
// minutes, today's plan session, and the best dry window from NEA's 24-hour forecast.
// No DOM, store or storage access, so everything here runs under vitest in node.
// Dates are YYYY-MM-DD strings; "today" is always passed in (the Singapore date in the app).
import type { DailyWellness, Wx24Forecast } from "../../app/types.ts";
import { sessionSetting } from "../../lib/coach.ts";
import type { PlanSession } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { sportOf } from "../training/analytics.ts";
import { requiredSports } from "./calendar.ts";

const DAY_MS = 86_400_000;
const SG_OFFSET_MS = 8 * 3_600_000; // Singapore is UTC+8 all year (no DST).

// ─── Dates ──────────────────────────────────────────────────────────────────

/** Today as YYYY-MM-DD in Singapore. */
export function sgDate(t: number | Date = Date.now()): string {
  const ms = typeof t === "number" ? t : t.getTime();
  return new Date(ms + SG_OFFSET_MS).toISOString().slice(0, 10);
}

function dayNum(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}
function fromDayNum(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}
/** date + n days (n may be negative). */
export function addDays(date: string, n: number): string {
  return fromDayNum(dayNum(date) + n);
}
/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return dayNum(b) - dayNum(a);
}
/** The Monday of date's week (Mon–Sun). */
export function mondayOf(date: string): string {
  const n = dayNum(date);
  const dow = (new Date(n * DAY_MS).getUTCDay() + 6) % 7; // Mon = 0
  return fromDayNum(n - dow);
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "today", "yesterday" or "Mon 5 Dec". */
export function dayLabel(date: string, today: string): string {
  const d = daysBetween(date, today);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  return shortDate(date);
}
/** "Mon 5 Dec". */
export function shortDate(date: string): string {
  const t = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(t.getTime())) return date;
  return `${WD[t.getUTCDay()]} ${t.getUTCDate()} ${MON[t.getUTCMonth()]}`;
}

// ─── Series ─────────────────────────────────────────────────────────────────

export type Metric = (d: DailyWellness) => number | null | undefined;

export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Index rows by date (the last row wins for duplicate dates). */
function byDate(days: readonly DailyWellness[]): Map<string, DailyWellness> {
  const m = new Map<string, DailyWellness>();
  for (const d of days) if (d && typeof d.date === "string") m.set(d.date, d);
  return m;
}

export interface SeriesPoint { date: string; value: number | null }

/** The n calendar days ending at `today`, with null for days without the metric (gaps). */
export function dailySeries(days: readonly DailyWellness[], pick: Metric, n: number, today: string): SeriesPoint[] {
  const m = byDate(days);
  const out: SeriesPoint[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const row = m.get(date);
    out.push({ date, value: row ? num(pick(row)) : null });
  }
  return out;
}

/** The most recent day (on or before today) with the metric, within `maxAge` days; else null. */
export function latestValue(days: readonly DailyWellness[], pick: Metric, today: string, maxAge = 14): { date: string; value: number; row: DailyWellness } | null {
  let best: { date: string; value: number; row: DailyWellness } | null = null;
  for (const row of days) {
    if (!row || typeof row.date !== "string") continue;
    const age = daysBetween(row.date, today);
    if (!(age >= 0 && age < maxAge)) continue;
    const v = num(pick(row));
    if (v == null) continue;
    if (!best || row.date > best.date) best = { date: row.date, value: v, row };
  }
  return best;
}

/** True when the metric has a value in the last `n` days (today included). */
export function hasRecent(days: readonly DailyWellness[], pick: Metric, today: string, n = 14): boolean {
  return latestValue(days, pick, today, n) != null;
}

export interface Stats { n: number; mean: number; sd: number; min: number; max: number }

export function stats(values: readonly (number | null | undefined)[]): Stats | null {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!xs.length) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1)) : 0;
  return { n: xs.length, mean, sd, min: Math.min(...xs), max: Math.max(...xs) };
}

export interface Baseline { mean: number; sd: number; n: number; lo: number; hi: number }

/**
 * The athlete's usual value: the `window` days before `date` (the judged day excluded), mean ± 1 SD.
 * Null with fewer than `minN` days (default 3), so one or two nights never make a "usual" band.
 * The band is at least ±`minHalfWidth` wide so a very steady history doesn't flag tiny changes.
 */
export function baseline(days: readonly DailyWellness[], pick: Metric, date: string, window = 28, minN = 3, minHalfWidth = 0): Baseline | null {
  const prior = dailySeries(days, pick, window, addDays(date, -1)).map((p) => p.value);
  const s = stats(prior);
  if (!s || s.n < minN) return null;
  const half = Math.max(s.sd, minHalfWidth);
  return { mean: s.mean, sd: s.sd, n: s.n, lo: s.mean - half, hi: s.mean + half };
}

/** "rising", "falling" or "steady" from a least-squares slope over the points (gaps skipped). */
export function trend(values: readonly (number | null)[], tolerance: number): "rising" | "falling" | "steady" | null {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 3) return null;
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let num_ = 0, den = 0;
  for (const [x, y] of pts) { num_ += (x - mx) * (y - my); den += (x - mx) ** 2; }
  if (!den) return "steady";
  const change = (num_ / den) * ((pts[pts.length - 1] as readonly [number, number])[0] - (pts[0] as readonly [number, number])[0]);
  if (change > tolerance) return "rising";
  if (change < -tolerance) return "falling";
  return "steady";
}

// ─── Verdicts ───────────────────────────────────────────────────────────────

export type Tone = "good" | "ok" | "warn";
export interface Verdict { text: string; tone: Tone }

/** Garmin's HRV status (e.g. "BALANCED", "UNBALANCED", "LOW") as "Balanced". */
export function statusText(s: string | null | undefined): string {
  if (!s || typeof s !== "string") return "";
  const t = s.toLowerCase().replace(/_/g, " ").trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

/** HRV: Garmin status (when given) and where last night sits against your usual band. */
export function hrvVerdict(value: number | null, base: Baseline | null, status?: string | null): Verdict | null {
  if (value == null) return null;
  const st = statusText(status);
  const tone: Tone = /poor|low|unbalanced/i.test(st) ? "warn" : st ? "good" : "ok";
  if (!base) return st ? { text: st, tone } : null;
  const lo = Math.round(base.lo), hi = Math.round(base.hi);
  const where = value < base.lo ? `below your usual ${lo}–${hi} ms` : value > base.hi ? `above your usual ${lo}–${hi} ms` : `within your usual ${lo}–${hi} ms`;
  const label = st || (value < base.lo ? "Low" : value > base.hi ? "High" : "Balanced");
  const t: Tone = st ? tone : value < base.lo ? "warn" : "good";
  return { text: `${label} · ${where}`, tone: t };
}

/** Resting HR vs. your 28-day baseline: flagged at 5 bpm or more above. */
export function rhrVerdict(value: number | null, base: Baseline | null): (Verdict & { delta: number; flag: boolean }) | null {
  if (value == null || !base) return null;
  const delta = Math.round(value - base.mean);
  const flag = delta >= 5;
  const text = delta === 0 ? `At your usual ${Math.round(base.mean)}` : delta > 0 ? `+${delta} above usual (${Math.round(base.mean)})` : `${-delta} below usual (${Math.round(base.mean)})`;
  return { text: flag ? `${text} · watch for illness or fatigue` : text, tone: flag ? "warn" : delta <= 0 ? "good" : "ok", delta, flag };
}

/** Garmin's stress bands on 0–100: 0–25 rest, 26–50 low, 51–75 medium, 76–100 high (rounded first). */
export function stressLabel(v: number | null | undefined): "Rest" | "Low" | "Medium" | "High" | null {
  if (v == null || !Number.isFinite(v)) return null;
  const r = Math.round(v);
  if (r <= 25) return "Rest";
  if (r <= 50) return "Low";
  if (r <= 75) return "Medium";
  return "High";
}

export interface Split { key: string; label: string; seconds: number; frac: number }

/** Rest / low / medium / high seconds as fractions of their total, or null when none are given. */
export function stressSplit(d: DailyWellness | null | undefined): Split[] | null {
  if (!d) return null;
  const parts = [
    { key: "rest", label: "Rest", seconds: num(d.stressRestSeconds) ?? 0 },
    { key: "low", label: "Low", seconds: num(d.stressLowSeconds) ?? 0 },
    { key: "medium", label: "Medium", seconds: num(d.stressMediumSeconds) ?? 0 },
    { key: "high", label: "High", seconds: num(d.stressHighSeconds) ?? 0 },
  ];
  const total = parts.reduce((a, p) => a + Math.max(0, p.seconds), 0);
  if (!total) return null;
  return parts.map((p) => ({ ...p, frac: Math.max(0, p.seconds) / total }));
}

/** Deep / light / REM / awake as fractions, or null without stage data. */
export function sleepStages(d: DailyWellness | null | undefined): Split[] | null {
  if (!d) return null;
  const parts = [
    { key: "deep", label: "Deep", seconds: num(d.deepSleepSeconds) ?? 0 },
    { key: "light", label: "Light", seconds: num(d.lightSleepSeconds) ?? 0 },
    { key: "rem", label: "REM", seconds: num(d.remSleepSeconds) ?? 0 },
    { key: "awake", label: "Awake", seconds: num(d.awakeSleepSeconds) ?? 0 },
  ];
  const total = parts.reduce((a, p) => a + Math.max(0, p.seconds), 0);
  if (!total) return null;
  return parts.map((p) => ({ ...p, frac: Math.max(0, p.seconds) / total }));
}

export interface SleepDebt {
  /** Average sleep over the nights with data in the last 7 days, seconds. */
  avg7: number;
  nights: number;
  /** What it's compared with: 8 h, or your 28-day average when that's lower than 8 h but at least 7 h. */
  target: number;
  targetLabel: string;
  /** Total shortfall over those nights, seconds (0 when you're at or above target). */
  debt: number;
}

/**
 * Sleep debt: the last 7 nights' average against 8 h. If your own 28-day average is between 7 and
 * 8 h, that is used as the target instead (it's your normal, and still a healthy amount).
 */
export function sleepDebt(days: readonly DailyWellness[], today: string): SleepDebt | null {
  const last7 = stats(dailySeries(days, (d) => d.sleepSeconds, 7, today).map((p) => p.value));
  if (!last7) return null;
  const avg28 = stats(dailySeries(days, (d) => d.sleepSeconds, 28, today).map((p) => p.value));
  const EIGHT = 8 * 3600, SEVEN = 7 * 3600;
  const own = avg28 && avg28.n >= 10 && avg28.mean >= SEVEN && avg28.mean < EIGHT ? avg28.mean : null;
  const target = own ?? EIGHT;
  return {
    avg7: last7.mean,
    nights: last7.n,
    target,
    targetLabel: own ? "your 28-day average" : "8 h",
    debt: Math.max(0, (target - last7.mean) * last7.n),
  };
}

/** Steps against the day's goal (10 000 when Garmin gives none). */
export function stepsProgress(steps: number | null | undefined, goal: number | null | undefined): { steps: number; goal: number; frac: number } | null {
  const s = num(steps);
  if (s == null) return null;
  const g = num(goal) && (goal as number) > 0 ? (goal as number) : 10_000;
  return { steps: s, goal: g, frac: s / g };
}

/** WHO's weekly target: 150 moderate minutes (vigorous count double). */
export const WHO_MINUTES = 150;

/** This week's (Mon–Sun, containing today) intensity minutes: moderate + 2 × vigorous. */
export function intensityWeek(days: readonly DailyWellness[], today: string): { minutes: number; moderate: number; vigorous: number; target: number; frac: number; hasData: boolean } {
  const mon = mondayOf(today);
  let moderate = 0, vigorous = 0, hasData = false;
  for (const d of days) {
    if (!d || typeof d.date !== "string" || d.date < mon || d.date > today) continue;
    const m = num(d.moderateIntensityMinutes), v = num(d.vigorousIntensityMinutes);
    if (m != null) { moderate += m; hasData = true; }
    if (v != null) { vigorous += v; hasData = true; }
  }
  const minutes = moderate + 2 * vigorous;
  return { minutes, moderate, vigorous, target: WHO_MINUTES, frac: minutes / WHO_MINUTES, hasData };
}

/** Intensity minutes for one day (moderate + 2 × vigorous), or null without either field. */
export function dayIntensity(d: DailyWellness): number | null {
  const m = num(d.moderateIntensityMinutes), v = num(d.vigorousIntensityMinutes);
  if (m == null && v == null) return null;
  return (m ?? 0) + 2 * (v ?? 0);
}

/** "7 h 32 m" from seconds. */
export function hm(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const m = Math.round(Math.abs(seconds) / 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} m` : `${m} m`;
}

// ─── Today's plan session ───────────────────────────────────────────────────

/**
 * Today's session from the coach plan: the first one not done (by the plan's tick or a synced Garmin
 * activity), else the first workout, else the rest day. Pass activities so a swim synced this
 * morning moves the card on to the evening run.
 */
export function todaySession(sessions: readonly PlanSession[] | null | undefined, today: string, activities: readonly Pick<TrainingActivity, "type" | "startTime">[] = []): PlanSession | null {
  const list = (sessions ?? []).filter((s) => s && s.date === today);
  if (!list.length) return null;
  const work = list.filter((s) => s.sport !== "rest");
  return work.find((s) => !sessionDone(s, activities, today)) ?? work[0] ?? list[0] ?? null;
}

/**
 * Whether today's session is done: the plan says so, or synced Garmin activities started today
 * (Singapore date) cover every sport it needs. Same rule as the calendar (calendar.ts
 * isSessionDone): a brick needs both a ride and a run; strength counts a strength activity.
 */
export function sessionDone(session: PlanSession, activities: readonly Pick<TrainingActivity, "type" | "startTime">[], today: string): "plan" | "garmin" | false {
  if (session.done) return "plan";
  const need = requiredSports(session.sport);
  if (!need.length) return false;
  const have = new Set(
    activities
      .filter((a) => a && Number.isFinite(a.startTime) && sgDate(a.startTime) === today)
      .map((a) => sportOf(a.type)),
  );
  return need.every((k) => have.has(k)) ? "garmin" : false;
}

export interface RouteAction { kind: "route"; mode: "ride" | "run"; km: number; gain: number }
export interface PoolAction { kind: "pools" }
export interface GymAction { kind: "gyms" }

/**
 * What the Today card's button does for a session: a route for ride/run (brick → its ride leg),
 * pools for swims, nothing otherwise. Distance falls back to `fallback` (the readiness suggestion
 * or the mode's default) when the plan gives only a duration.
 */
export function sessionAction(session: PlanSession, fallback: (mode: "ride" | "run") => { km: number; gain: number } | null, hasTrainer = false): RouteAction | PoolAction | GymAction | null {
  if (session.sport === "swim") return { kind: "pools" };
  // Indoors needs no route: a gym, or nothing for a ride on the athlete's own trainer. A brick with
  // one leg inside gets a route for the other.
  if (sessionSetting(session) === "indoor") return session.sport === "ride" && hasTrainer ? null : { kind: "gyms" };
  if (session.sport !== "ride" && session.sport !== "run" && session.sport !== "brick") return null;
  const mode: "ride" | "run" = session.sport === "run" || session.indoor_ride ? "run" : session.sport === "brick" && session.indoor_run ? "ride" : session.sport === "brick" && !num(session.ride_km) && num(session.run_km) ? "run" : "ride";
  const planned = session.sport === "brick" ? (mode === "ride" ? num(session.ride_km) : num(session.run_km)) ?? num(session.distance_km) : num(session.distance_km);
  const gain = mode === "ride" ? Math.max(0, Math.round(num(session.elevation_m) ?? 0)) : 0;
  if (planned && planned > 0) return { kind: "route", mode, km: Math.round(planned), gain };
  const fb = fallback(mode);
  return fb ? { kind: "route", mode, km: Math.round(fb.km), gain: Math.round(fb.gain) } : null;
}

// ─── Weather: best window today ─────────────────────────────────────────────

const WET_RE = /thunder|shower|rain|storm|drizzle/i; // same words as lib isWet()
const isWetText = (t: string | null | undefined) => WET_RE.test(t || "");

/** "6 am", "12 pm", "6 pm" for an ISO time, in Singapore (fixed UTC+8, locale-independent). */
export function sgHour(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t + SG_OFFSET_MS);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  if (h === 0 && m === 0) return "midnight";
  if (h === 12 && m === 0) return "noon";
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/** sgHour plus " tomorrow" (or the date) when it's not on `now`'s Singapore date. */
function sgWhen(iso: string, now: number): string {
  const t = Date.parse(iso);
  const h = sgHour(iso);
  if (Number.isNaN(t) || !h) return h;
  const diff = daysBetween(sgDate(now), sgDate(t));
  if (diff === 0) return h;
  // "midnight" at the start of tomorrow reads better as "midnight" than "midnight tomorrow".
  if (diff === 1 && h === "midnight") return h;
  if (diff === 1) return `${h} tomorrow`;
  return `${h} ${shortDate(sgDate(t))}`;
}

type Period = NonNullable<Wx24Forecast["records"]>[number]["periods"][number];

/** A period's forecast for `region`, or (no region, or region missing) the most common wet/dry verdict across regions. */
function periodForecast(p: Period, region: string | null): { wet: boolean; text: string } | null {
  const regions = p.regions || {};
  const own = region ? regions[region] : undefined;
  if (own && own.text) return { wet: isWetText(own.text), text: own.text };
  const texts = Object.values(regions).map((r) => r && r.text).filter((t): t is string => !!t);
  if (!texts.length) return null;
  const wet = texts.filter(isWetText);
  const dry = texts.filter((t) => !isWetText(t));
  if (dry.length > wet.length) return { wet: false, text: mostCommon(dry) };
  return { wet: true, text: mostCommon(wet.length ? wet : texts) };
}
function mostCommon(xs: string[]): string {
  const c = new Map<string, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best = xs[0] ?? "", n = 0;
  for (const [k, v] of c) if (v > n) { best = k; n = v; }
  return best;
}
const cleanText = (t: string) => t.replace(/\s*\((Day|Night)\)/i, "").trim();

export interface BestWindow {
  /** "dry-now": dry from now until `to`; "later": the next dry stretch; "none": wet in every remaining period. */
  kind: "dry-now" | "later" | "none";
  text: string;
  from?: string;
  to?: string;
}

/**
 * The best (dry) window today from the 24-hour forecast's periods, for `region` (north, south,
 * east, west or central; null = most regions). Periods already over are skipped; periods without
 * start/end times are used in order with their own text label. Null without periods.
 */
export function bestWindow(wx24: Wx24Forecast | null | undefined, region: string | null, now: number): BestWindow | null {
  const rec = wx24 && wx24.records && wx24.records[0];
  const periods = (rec && Array.isArray(rec.periods) ? rec.periods : []).filter(Boolean);
  if (!periods.length) return null;
  const timed = periods.every((p) => p.timePeriod && p.timePeriod.start && p.timePeriod.end);
  const upcoming = timed
    ? periods
      .filter((p) => Date.parse(p.timePeriod.end as string) > now)
      .sort((a, b) => Date.parse(a.timePeriod.start as string) - Date.parse(b.timePeriod.start as string))
    : periods;
  const f = upcoming.map((p) => ({ p, f: periodForecast(p, region) })).filter((x): x is { p: Period; f: { wet: boolean; text: string } } => x.f != null);
  if (!f.length) return null;

  const first = f[0]!;
  const startsNow = timed ? Date.parse(first.p.timePeriod.start as string) <= now : true;
  // The first run of consecutive dry periods.
  const i0 = f.findIndex((x) => !x.f.wet);
  if (i0 < 0) {
    return { kind: "none", text: `Showers or storms in every period${region ? ` for the ${region}` : ""} — keep it short or go indoors` };
  }
  let i1 = i0;
  while (i1 + 1 < f.length && !f[i1 + 1]!.f.wet) i1++;
  const a = f[i0]!, b = f[i1]!;
  const label = cleanText(a.f.text);
  if (!timed) {
    const span = i0 === i1 ? a.p.timePeriod.text : `${a.p.timePeriod.text} – ${b.p.timePeriod.text}`;
    return { kind: i0 === 0 ? "dry-now" : "later", text: `Best window: ${span} (${label})` };
  }
  const from = a.p.timePeriod.start as string, to = b.p.timePeriod.end as string;
  if (i0 === 0 && startsNow) {
    const rest = i1 + 1 < f.length ? `, then ${cleanText(f[i1 + 1]!.f.text).toLowerCase()}` : "";
    return { kind: "dry-now", text: `Dry until ${sgWhen(to, now)} (${label})${rest}`, from, to };
  }
  return { kind: "later", text: `Best window: ${sgWhen(from, now)}–${sgWhen(to, now)} (${label})`, from, to };
}
