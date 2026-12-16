// Training analytics over Garmin activities: weekly volume by sport, pace/speed and HR trends,
// training load (acute:chronic), personal records, VO2 max and race predictions (Riegel for runs;
// triathlons adjusted for open water, race-length bike pacing, climbing, run fatigue and transitions).
// Ported from run_bro's activityStore computeds (weekly charts, PR detection), garminVo2.ts and
// models/Activity.ts formatters, generalised from running to ride / run / swim.
import type { ActivitySummary, DailyWellness, GarminSport } from "../../app/types.ts";
import { raceDistanceKm, raceSport } from "../../lib/coach.ts";
import type { Profile, RaceSport, RaceType, TriRaceType } from "../../lib/coach.ts";
import type { ActivityType, TrainingActivity } from "../../services/garmin/types.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

// ─── Sports ─────────────────────────────────────────────────────────────────

export function sportOf(type: ActivityType): GarminSport {
  switch (type) {
    case "cycling": return "ride";
    case "running":
    case "trail_running": return "run";
    case "swimming": return "swim";
    case "strength": return "strength";
    default: return "other";
  }
}
export const isRun = (a: TrainingActivity) => a.type === "running" || a.type === "trail_running";

// ─── Formatting (run_bro models/Activity.ts) ─────────────────────────────────

/** Pace from seconds/km to m:ss. */
export function formatPace(secondsPerKm: number): string {
  if (!secondsPerKm || secondsPerKm <= 0) return "--:--";
  let mins = Math.floor(secondsPerKm / 60);
  let secs = Math.round(secondsPerKm % 60);
  if (secs === 60) { mins++; secs = 0; }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/** Duration in seconds to h:mm:ss or m:ss. */
export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "0:00";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Minutes as "1h 05m" or "45m". */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

// ─── Weeks ──────────────────────────────────────────────────────────────────

/** Local midnight on the Monday of t's week (date-fns startOfWeek(t, { weekStartsOn: 1 })). */
export function startOfWeek(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}
/** Local midnight of t's day. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
/** Monday starts of the last `n` weeks, oldest first, ending with this week. */
export function weekStarts(n: number, now = Date.now()): number[] {
  const cur = startOfWeek(now);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(cur);
    d.setDate(d.getDate() - 7 * (n - 1 - i));
    return d.getTime();
  });
}
/** "MM-DD" label for a week start (run_bro weeklyDistanceChart). */
export function weekLabel(t: number): string {
  const d = new Date(t);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** YYYY-MM-DD in local time. */
export function localIso(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function inWeek(a: TrainingActivity, start: number): boolean {
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return a.startTime >= start && a.startTime < end.getTime();
}

// ─── Weekly volume by sport ─────────────────────────────────────────────────

export interface SportVolume { km: number; minutes: number; count: number }
export interface WeekVolume {
  start: number;
  label: string;
  ride: SportVolume;
  run: SportVolume;
  swim: SportVolume;
  other: SportVolume;
}

const vol = (): SportVolume => ({ km: 0, minutes: 0, count: 0 });
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Distance (km) and time (min) per week for ride / run / swim / everything else. */
export function weeklyBySport(acts: TrainingActivity[], weeks = 8, now = Date.now()): WeekVolume[] {
  return weekStarts(weeks, now).map((start) => {
    const w: WeekVolume = { start, label: weekLabel(start), ride: vol(), run: vol(), swim: vol(), other: vol() };
    for (const a of acts) {
      if (!inWeek(a, start)) continue;
      const s = sportOf(a.type);
      const bucket = s === "ride" || s === "run" || s === "swim" ? w[s] : w.other;
      bucket.km += a.distance;
      bucket.minutes += a.duration / 60;
      bucket.count++;
    }
    for (const k of ["ride", "run", "swim", "other"] as const) {
      w[k].km = round1(w[k].km);
      w[k].minutes = Math.round(w[k].minutes);
    }
    return w;
  });
}

// ─── Trends ─────────────────────────────────────────────────────────────────

export interface TrendPoint { start: number; label: string; value: number | null }

/**
 * Weekly trend for one sport:
 *  - "pace": runs, mean avg pace in s/km (run_bro weeklyAvgPaceChart);
 *  - "speed": rides, average speed in km/h (total km / total moving hours);
 *  - "swimPace": swims, s per 100 m;
 *  - "hr": mean average heart rate (run_bro weeklyAvgHRChart), for the given sport or all.
 * Weeks with no data are null (the chart leaves a gap).
 */
export function weeklyTrend(
  acts: TrainingActivity[],
  metric: "pace" | "speed" | "swimPace" | "hr",
  opts: { sport?: GarminSport; weeks?: number; now?: number } = {},
): TrendPoint[] {
  const { weeks = 12, now = Date.now() } = opts;
  const sport = opts.sport ?? (metric === "pace" ? "run" : metric === "speed" ? "ride" : metric === "swimPace" ? "swim" : undefined);
  return weekStarts(weeks, now).map((start) => {
    const list = acts.filter((a) => inWeek(a, start) && (!sport || sportOf(a.type) === sport));
    let value: number | null = null;
    if (metric === "pace") {
      const xs = list.filter((a) => a.avgPace > 0).map((a) => a.avgPace);
      value = xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
    } else if (metric === "speed" || metric === "swimPace") {
      const withDist = list.filter((a) => a.distance > 0 && a.duration > 0);
      const km = withDist.reduce((s, a) => s + a.distance, 0);
      const secs = withDist.reduce((s, a) => s + (a.movingTime ?? a.duration), 0);
      if (km > 0 && secs > 0) value = metric === "speed" ? round1(km / (secs / 3600)) : Math.round(secs / (km * 10));
    } else {
      const xs = list.map((a) => a.avgHeartRate ?? 0).filter((x) => x > 0);
      value = xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
    }
    return { start, label: weekLabel(start), value };
  });
}

// ─── Training load (acute:chronic) ──────────────────────────────────────────

export type LoadStatus = "low" | "optimal" | "high" | "spike";
export interface LoadRatio {
  /** Load in the last 7 days. */
  acute: number;
  /** Average weekly load over the last 28 days. */
  chronic: number;
  /** acute / chronic, or null without a chronic base. */
  ratio: number | null;
  /** "garmin": Garmin's per-activity training load (gaps filled from minutes); "minutes": time only. */
  basis: "garmin" | "minutes";
  status: LoadStatus | null;
  label: string;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

/**
 * Per-activity load for a window: Garmin's activityTrainingLoad when any activity in the window has
 * it (activities without one are estimated as minutes × the window's median load per minute),
 * otherwise plain minutes. One basis per window, so acute and chronic are comparable.
 */
export function activityLoads(acts: TrainingActivity[]): { loads: number[]; basis: "garmin" | "minutes" } {
  const perMin = median(
    acts.filter((a) => (a.trainingLoad ?? 0) > 0 && a.duration > 0).map((a) => (a.trainingLoad as number) / (a.duration / 60)),
  );
  if (perMin == null) return { loads: acts.map((a) => a.duration / 60), basis: "minutes" };
  return {
    loads: acts.map((a) => ((a.trainingLoad ?? 0) > 0 ? (a.trainingLoad as number) : (a.duration / 60) * perMin)),
    basis: "garmin",
  };
}

export function loadStatus(ratio: number): LoadStatus {
  if (ratio < 0.8) return "low";
  if (ratio <= 1.3) return "optimal";
  if (ratio <= 1.5) return "high";
  return "spike";
}
export const LOAD_COPY: Record<LoadStatus, string> = {
  low: "Below your usual load: fine for recovery, or room to build.",
  optimal: "In the productive range (0.8–1.3).",
  high: "Building fast: keep the next few days easy.",
  spike: "Load spike (over 1.5): higher injury risk. Back off.",
};

/** 7-day acute vs 28-day chronic load (as a weekly average) and their ratio. */
export function loadRatio(acts: TrainingActivity[], now = Date.now()): LoadRatio {
  const window = acts.filter((a) => a.startTime > now - 28 * DAY_MS && a.startTime <= now);
  const { loads, basis } = activityLoads(window);
  let acute = 0;
  let total = 0;
  window.forEach((a, i) => {
    const l = loads[i] as number;
    total += l;
    if (a.startTime > now - WEEK_MS) acute += l;
  });
  const chronic = total / 4;
  const ratio = chronic > 0 ? Math.round((acute / chronic) * 100) / 100 : null;
  const status = ratio == null ? null : loadStatus(ratio);
  return {
    acute: Math.round(acute),
    chronic: Math.round(chronic),
    ratio,
    basis,
    status,
    label: status ? LOAD_COPY[status] : "Not enough training in the last 4 weeks to compare.",
  };
}

/** Weekly load totals (same basis rules, per week) for a bar chart. */
export function weeklyLoad(acts: TrainingActivity[], weeks = 8, now = Date.now()): TrendPoint[] {
  const all = acts.filter((a) => a.startTime > now - (weeks + 1) * WEEK_MS);
  const { loads } = activityLoads(all);
  return weekStarts(weeks, now).map((start) => {
    let v = 0;
    all.forEach((a, i) => { if (inWeek(a, start)) v += loads[i] as number; });
    return { start, label: weekLabel(start), value: Math.round(v) };
  });
}

// ─── Personal records ───────────────────────────────────────────────────────

export const PR_DISTANCES = [
  { key: "1km", label: "1 km", km: 1 },
  { key: "5km", label: "5 km", km: 5 },
  { key: "10km", label: "10 km", km: 10 },
  { key: "half_marathon", label: "Half marathon", km: 21.0975 },
  { key: "marathon", label: "Marathon", km: 42.195 },
] as const;

export interface PersonalRecord { key: string; label: string; value: string; date: number; activityId: string }

/**
 * Bests: run_bro's run PRs (estimated time at each distance = avg pace × distance, over runs at
 * least that long), plus the longest ride / run / swim and the fastest ride of 20 km or more.
 */
export function personalRecords(acts: TrainingActivity[]): PersonalRecord[] {
  const out: PersonalRecord[] = [];
  for (const d of PR_DISTANCES) {
    let best: { a: TrainingActivity; time: number } | null = null;
    for (const a of acts) {
      if (!isRun(a) || a.distance < d.km || a.avgPace <= 0) continue;
      const time = Math.round(a.avgPace * d.km);
      if (!best || time < best.time) best = { a, time };
    }
    if (best) out.push({ key: d.key, label: d.label, value: formatDuration(best.time), date: best.a.startTime, activityId: best.a.id });
  }
  for (const [sport, label] of [["ride", "Longest ride"], ["run", "Longest run"], ["swim", "Longest swim"]] as const) {
    const list = acts.filter((a) => sportOf(a.type) === sport && a.distance > 0);
    if (!list.length) continue;
    const a = list.reduce((p, c) => (c.distance > p.distance ? c : p));
    out.push({ key: `longest_${sport}`, label, value: sport === "swim" ? `${Math.round(a.distance * 1000)} m` : `${a.distance.toFixed(1)} km`, date: a.startTime, activityId: a.id });
  }
  const rides = acts.filter((a) => sportOf(a.type) === "ride" && a.distance >= 20 && (a.avgSpeed ?? 0) > 0 && !a.isIndoor);
  if (rides.length) {
    const a = rides.reduce((p, c) => ((c.avgSpeed ?? 0) > (p.avgSpeed ?? 0) ? c : p));
    out.push({ key: "fastest_ride", label: "Fastest ride (20 km+)", value: `${(a.avgSpeed as number).toFixed(1)} km/h`, date: a.startTime, activityId: a.id });
  }
  return out;
}

// ─── Race predictions (Riegel) ──────────────────────────────────────────────

export const RIEGEL_EXPONENT = 1.06;

/** Riegel: T2 = T1 × (D2 / D1)^1.06. Times in seconds, distances in any (same) unit. */
export function riegel(t1: number, d1: number, d2: number, exponent = RIEGEL_EXPONENT): number {
  if (!(t1 > 0 && d1 > 0 && d2 > 0)) return NaN;
  return t1 * Math.pow(d2 / d1, exponent);
}

export const RUN_RACES = [
  { key: "5k", label: "5K", km: 5 },
  { key: "10k", label: "10K", km: 10 },
  { key: "half", label: "Half marathon", km: 21.0975 },
  { key: "full", label: "Marathon", km: 42.195 },
] as const;

export interface BaseEffort { activityId: string; name: string; date: number; km: number; seconds: number }

/**
 * The run that predicts fastest: runs of 3 km or more in the last 120 days. Riegel's exponent is the
 * same for every target, so the best base effort is the same whichever distance is predicted.
 */
export function bestBaseEffort(acts: TrainingActivity[], now = Date.now()): BaseEffort | null {
  let best: { e: BaseEffort; score: number } | null = null;
  for (const a of acts) {
    if (!isRun(a) || a.distance < 3 || a.avgPace <= 0 || a.startTime < now - 120 * DAY_MS || a.startTime > now) continue;
    const seconds = a.avgPace * a.distance;
    const score = riegel(seconds, a.distance, 10);
    if (!best || score < best.score) best = { e: { activityId: a.id, name: a.name, date: a.startTime, km: a.distance, seconds }, score };
  }
  return best?.e ?? null;
}

export interface Prediction { key: string; label: string; km: number; seconds: number }

export function predictRuns(base: BaseEffort, targets: readonly { key: string; label: string; km: number }[] = RUN_RACES): Prediction[] {
  return targets.map((t) => ({ ...t, seconds: Math.round(riegel(base.seconds, base.km, t.km)) }));
}

/** Leg distances for the coach's triathlon race types (km). */
export const TRI_LEGS: Record<TriRaceType, { swimKm: number; rideKm: number; runKm: number; label: string }> = {
  sprint: { swimKm: 0.75, rideKm: 20, runKm: 5, label: "Sprint triathlon" },
  olympic: { swimKm: 1.5, rideKm: 40, runKm: 10, label: "Olympic triathlon" },
  "70.3": { swimKm: 1.9, rideKm: 90, runKm: 21.0975, label: "Ironman 70.3" },
  ironman: { swimKm: 3.8, rideKm: 180, runKm: 42.195, label: "Ironman" },
};

/** Labels for the single-sport race types. */
const SINGLE_LABEL: Record<Exclude<RaceType, TriRaceType | "none">, string> = {
  "5k": "5K", "10k": "10K", half_marathon: "Half marathon", marathon: "Marathon", ultra: "Ultra",
  ride: "Cycling event", swim: "Open-water swim",
};

export interface RaceTarget {
  name: string;
  date: string | null;
  /** The race's sport, or null when it isn't known (a named race with no type or distance). */
  sport: RaceSport | null;
  /** The whole race distance for a run, ride or swim event (km); null for a triathlon or when unknown. */
  km: number | null;
  /** Run distance (the whole race for a run, the run leg for a triathlon), km. */
  runKm: number | null;
  legs: { swimKm: number; rideKm: number; runKm: number } | null;
  typeLabel: string;
  /** The triathlon distance, for a triathlon. */
  triType?: TriRaceType;
  /** Total bike climbing on the race course (m) from the profile, or null when not given (flat assumed). */
  bikeElevationM?: number | null;
}

const kmText = (km: number) => `${Math.round(km * 10) / 10} km`;

/** The race chosen in the coach's profile (race picker), with its distances, or null. */
export function raceTarget(profile: Profile | null | undefined): RaceTarget | null {
  if (!profile || (!profile.race_name && (!profile.race_type || profile.race_type === "none"))) return null;
  const name = profile.race_name || "";
  const date = profile.race_date || null;
  const type = profile.race_type;
  const sport = raceSport(type);
  if (sport === "triathlon") {
    const legs = TRI_LEGS[type as TriRaceType];
    // race_bike_elevation_m is being added to Profile separately: read it defensively.
    const elev = (profile as { race_bike_elevation_m?: unknown }).race_bike_elevation_m;
    const bikeElevationM = typeof elev === "number" && Number.isFinite(elev) && elev >= 0 ? Math.min(5000, elev) : null;
    return {
      name: name || legs.label, date, sport, km: null, runKm: legs.runKm,
      legs: { swimKm: legs.swimKm, rideKm: legs.rideKm, runKm: legs.runKm }, typeLabel: legs.label,
      triType: type as TriRaceType, bikeElevationM,
    };
  }
  if (sport) {
    const km = raceDistanceKm(profile);
    const base = SINGLE_LABEL[type as keyof typeof SINGLE_LABEL];
    const fixed = type === "5k" || type === "10k" || type === "half_marathon" || type === "marathon";
    const typeLabel = km != null && (!fixed || profile.race_distance_km != null) ? `${base} (${kmText(km)})` : base;
    return { name: name || typeLabel, date, sport, km, runKm: sport === "run" ? km : null, legs: null, typeLabel };
  }
  // No race type: work out a run distance from the name, as before.
  const n = name.toLowerCase();
  let runKm: number | null = null;
  if (/half[\s-]*marathon/.test(n)) runKm = 21.0975;
  else if (/marathon/.test(n)) runKm = 42.195;
  else {
    const m = n.match(/(\d+(?:\.\d+)?)\s*k(?:m)?\b/);
    if (m) runKm = Number(m[1]);
  }
  return { name, date, sport: runKm ? "run" : null, km: runKm, runKm, legs: null, typeLabel: runKm ? `${runKm} km run` : "Race" };
}

export interface RacePrediction {
  run: number | null;
  ride: number | null;
  swim: number | null;
  /**
   * Triathlons: the likely finish time (legs plus transitions) when all three legs are known.
   * Null otherwise.
   */
  total: number | null;
  /** Triathlons only: the full breakdown with best/likely ranges and the cut-off check. */
  tri?: TriPrediction;
}

/** Recent (60-day) seconds per km for outdoor rides of 10 km or more and for swims, or null. */
export function recentRates(acts: TrainingActivity[], now = Date.now()): { ride: number | null; swim: number | null } {
  const r = recentRideAndSwim(acts, now);
  return { ride: r.ride, swim: r.swim };
}

function recentRideAndSwim(acts: TrainingActivity[], now: number): { ride: number | null; swim: number | null; rideHours: number | null } {
  const recent = acts.filter((a) => a.startTime > now - 60 * DAY_MS && a.startTime <= now && a.distance > 0 && a.duration > 0);
  const secsOf = (xs: TrainingActivity[]) => xs.reduce((s, a) => s + (a.movingTime ?? a.duration), 0);
  const rate = (xs: TrainingActivity[]) => {
    const km = xs.reduce((s, a) => s + a.distance, 0);
    return km > 0 ? secsOf(xs) / km : null; // s per km
  };
  const rides = recent.filter((a) => sportOf(a.type) === "ride" && a.distance >= 10 && !a.isIndoor);
  return {
    ride: rate(rides),
    swim: rate(recent.filter((a) => sportOf(a.type) === "swim")),
    rideHours: rides.length ? secsOf(rides) / rides.length / 3600 : null,
  };
}

/** Longest run (km) in the last 90 days, or 0. */
export function longestRecentRun(acts: TrainingActivity[], now = Date.now()): number {
  return acts
    .filter((a) => isRun(a) && a.startTime > now - 90 * DAY_MS && a.startTime <= now)
    .reduce((m, a) => Math.max(m, a.distance), 0);
}

// ─── Triathlon predictions ──────────────────────────────────────────────────
//
// A triathlon is not three fresh single-sport efforts added up. Each factor below is a simple,
// documented rule of thumb, applied as a range: "best" (a good day, well paced) and "likely"
// (a normal day for an age-grouper). They are deliberately on the cautious side: it is better to
// plan for a slower day than to be surprised by a cut-off.

/** A time (seconds) or a factor as a best-case / likely pair. */
export interface Range { best: number; likely: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Swim: pool pace to open water. Sighting, no wall push-offs, chop and a mass start make open water
 * slower than the pool, typically 5–10 %; a wetsuit claws some of that back. Best +3 % (calm water,
 * wetsuit), likely +8 %.
 */
export const SWIM_OPEN_WATER: Range = { best: 0.03, likely: 0.08 };

export function predictSwimLeg(poolSecPerKm: number, km: number): Range {
  const t = poolSecPerKm * km;
  return { best: Math.round(t * (1 + SWIM_OPEN_WATER.best)), likely: Math.round(t * (1 + SWIM_OPEN_WATER.likely)) };
}

/**
 * Bike duration factor (a speed multiplier, at most 1). Your training average comes from rides of a
 * certain length; a race ride several times longer has to be ridden at a lower, steady effort to
 * leave legs for the run, so speed falls as a power law of the length ratio:
 *   factor = (trainingHours / raceHours)^exponent   (only when the race is longer).
 * Exponents 0.04 (best) and 0.07 (likely): a 7 h race leg off 2 h training rides comes out about
 * 5 % and 9 % slower. Short races (sprint, olympic) are ridden harder than training, which roughly
 * cancels out, so they stay at training speed.
 */
export const RIDE_DURATION_EXPONENT: Range = { best: 0.04, likely: 0.07 };
/** Typical training ride length is clamped to this range (hours) so odd data can't skew it. */
const TRAINING_RIDE_HOURS = [0.75, 4] as const;

export function rideDurationFactor(raceHours: number, trainingHours: number, exponent: number): number {
  const train = clamp(trainingHours, ...TRAINING_RIDE_HOURS);
  if (!(raceHours > train)) return 1;
  return Math.pow(train / raceHours, exponent);
}

/**
 * Bike course climbing. Lifting rider and bike up 100 m at age-group race power costs several
 * minutes, and descents only win part of it back (braking, corners, already near top speed). Rule of
 * thumb: 1.5 min (best) to 2.5 min (likely) per 100 m of climbing for a 27 km/h rider, scaled by
 * 27 / your flat speed (slower riders produce less power, so they lose more time on each climb),
 * with that scale kept between 0.8 and 1.5.
 */
export const CLIMB_SEC_PER_100M: Range = { best: 90, likely: 150 };
const CLIMB_REF_KMH = 27;

export function climbSeconds(elevationM: number, flatKmh: number, secPer100m: number): number {
  if (!(elevationM > 0) || !(flatKmh > 0)) return 0;
  return (elevationM / 100) * secPer100m * clamp(CLIMB_REF_KMH / flatKmh, 0.8, 1.5);
}

/** Bike leg: training speed, slowed for race length, plus course climbing (none when null: flat). */
export function predictRideLeg(secPerKm: number, trainingHours: number, km: number, elevationM: number | null): Range {
  const freshSecs = secPerKm * km;
  const leg = (k: "best" | "likely") => {
    const flat = freshSecs / rideDurationFactor(freshSecs / 3600, trainingHours, RIDE_DURATION_EXPONENT[k]);
    return Math.round(flat + climbSeconds(elevationM ?? 0, km / (flat / 3600), CLIMB_SEC_PER_100M[k]));
  };
  return { best: leg("best"), likely: leg("likely") };
}

/**
 * Run off the bike: the open-race (Riegel) time slowed by fatigue from the swim and bike. Typical
 * slowdowns vs a fresh race at the same distance: sprint 3–5 %, olympic 5–8 %, 70.3 10–15 %,
 * Ironman 15–30 %.
 */
export const RUN_FATIGUE: Record<TriRaceType, { lo: number; hi: number }> = {
  sprint: { lo: 0.03, hi: 0.05 },
  olympic: { lo: 0.05, hi: 0.08 },
  "70.3": { lo: 0.10, hi: 0.15 },
  ironman: { lo: 0.15, hi: 0.30 },
};
/** A long run of this fraction of the run leg counts as full long-run preparation. */
export const LONG_RUN_READY = 0.75;

/**
 * Fatigue factors for the run leg, scaled within the race type's range by long-run evidence:
 * readiness = longest recent run / (75 % of the leg), capped at 1. With no long runs the range sits
 * at the slow end (mid to hi); fully prepared, at the fast end (lo to mid).
 */
export function runFatigue(type: TriRaceType, longestRunKm: number, legKm: number): Range {
  const { lo, hi } = RUN_FATIGUE[type];
  const mid = (lo + hi) / 2;
  const ready = legKm > 0 ? clamp(longestRunKm / (legKm * LONG_RUN_READY), 0, 1) : 0;
  return { best: lerp(mid, lo, ready), likely: lerp(hi, mid, ready) };
}

export function predictRunLeg(openSeconds: number, fatigue: Range): Range {
  return { best: Math.round(openSeconds * (1 + fatigue.best)), likely: Math.round(openSeconds * (1 + fatigue.likely)) };
}

/**
 * Transitions (minutes), likely case: wetsuit off, helmet on, the run to the mount line, and back
 * again. Big races have long transition areas, so Ironman is about 12 min in all. Best case is 70 %.
 */
export const TRANSITION_MIN: Record<TriRaceType, { t1: number; t2: number }> = {
  sprint: { t1: 2.5, t2: 1.5 },
  olympic: { t1: 3, t2: 2 },
  "70.3": { t1: 5, t2: 3 },
  ironman: { t1: 7, t2: 5 },
};
const TRANSITION_BEST = 0.7;

export function transitions(type: TriRaceType): { t1: Range; t2: Range; total: Range } {
  const { t1, t2 } = TRANSITION_MIN[type];
  const r = (min: number): Range => ({ best: Math.round(min * 60 * TRANSITION_BEST), likely: Math.round(min * 60) });
  return { t1: r(t1), t2: r(t2), total: r(t1 + t2) };
}

/**
 * Standard IRONMAN-brand cut-offs, measured from your start (seconds): swim, swim + T1 + bike, and
 * the finish. Sprint and olympic races set their own (usually generous) cut-offs, so none here.
 * Check your race's athlete guide: some courses differ.
 */
export const CUTOFFS: Partial<Record<TriRaceType, { swim: number; bike: number; finish: number }>> = {
  ironman: { swim: 2 * 3600 + 20 * 60, bike: 10 * 3600 + 30 * 60, finish: 17 * 3600 },
  "70.3": { swim: 70 * 60, bike: 5 * 3600 + 30 * 60, finish: 8 * 3600 + 30 * 60 },
};
/** Inside 90 % of a cut-off is comfortable; inside the cut-off but past 90 % is close. */
export const CUTOFF_MARGIN = 0.9;

export type CutoffStatus = "comfortable" | "close" | "at_risk";
export interface CutoffCheck {
  status: CutoffStatus;
  /** Which cut-off decides the status. */
  point: "swim" | "bike" | "finish";
  /** That cut-off's time limit (s) and your likely time at it (s). */
  limit: number;
  likely: number;
  label: string;
}

const CUTOFF_RANK: Record<CutoffStatus, number> = { comfortable: 0, close: 1, at_risk: 2 };
const POINT_NAME = { swim: "swim", bike: "bike", finish: "finish" } as const;

function cutoffStatus(likely: number, limit: number): CutoffStatus {
  if (likely <= limit * CUTOFF_MARGIN) return "comfortable";
  return likely <= limit ? "close" : "at_risk";
}

/**
 * Checks the likely (slower) times against the race's cut-offs: at the end of the swim, at the end
 * of the bike (swim + T1 + bike) and at the finish. The worst status wins; ties go to the earliest
 * cut-off, since that's the one you'd miss first.
 */
export function checkCutoffs(
  type: TriRaceType,
  likely: { swim: number | null; t1: number; ride: number | null; total: number | null },
): CutoffCheck | null {
  const c = CUTOFFS[type];
  if (!c) return null;
  const points: { point: CutoffCheck["point"]; likely: number; limit: number }[] = [];
  if (likely.swim != null) points.push({ point: "swim", likely: likely.swim, limit: c.swim });
  if (likely.swim != null && likely.ride != null) points.push({ point: "bike", likely: likely.swim + likely.t1 + likely.ride, limit: c.bike });
  if (likely.total != null) points.push({ point: "finish", likely: likely.total, limit: c.finish });
  let worst: (typeof points)[number] & { status: CutoffStatus } | null = null;
  for (const p of points) {
    const status = cutoffStatus(p.likely, p.limit);
    if (!worst || CUTOFF_RANK[status] > CUTOFF_RANK[worst.status]) worst = { ...p, status };
  }
  if (!worst) return null;
  const at = `${POINT_NAME[worst.point]} cut-off (${formatDuration(worst.limit)})`;
  const checked = points.map((p) => POINT_NAME[p.point]);
  const label = worst.status === "comfortable"
    ? points.length === 3
      ? "Comfortably inside every cut-off."
      : `Comfortably inside the ${checked.join(" and ")} cut-off${checked.length > 1 ? "s" : ""}. Log rides and runs to check the rest.`
    : worst.status === "close"
      ? `Close to the ${at}: likely ${formatDuration(worst.likely)}.`
      : `At risk of missing the ${at}: likely ${formatDuration(worst.likely)}.`;
  return { status: worst.status, point: worst.point, limit: worst.limit, likely: worst.likely, label };
}

export interface TriPrediction {
  type: TriRaceType;
  swim: Range | null;
  ride: Range | null;
  run: Range | null;
  /** T1 + T2. */
  transitions: Range;
  /** Legs plus transitions, when all three legs are known. */
  total: Range | null;
  /** Course climbing used for the bike (m), or null: a flat course was assumed. */
  climbM: number | null;
  /** Run fatigue factors used (fractions). */
  runFatigue: Range;
  longestRunKm: number;
  cutoff: CutoffCheck | null;
}

/** Full triathlon prediction from recent training (see the factors above). */
export function predictTriathlon(
  type: TriRaceType,
  acts: TrainingActivity[],
  opts: { bikeElevationM?: number | null; now?: number } = {},
): TriPrediction {
  const now = opts.now ?? Date.now();
  const legs = TRI_LEGS[type];
  const climbM = opts.bikeElevationM != null && opts.bikeElevationM > 0 ? opts.bikeElevationM : null;
  const r = recentRideAndSwim(acts, now);
  const base = bestBaseEffort(acts, now);
  const longest = longestRecentRun(acts, now);
  const fatigue = runFatigue(type, longest, legs.runKm);
  const swim = r.swim ? predictSwimLeg(r.swim, legs.swimKm) : null;
  const ride = r.ride ? predictRideLeg(r.ride, r.rideHours ?? 2, legs.rideKm, climbM) : null;
  const run = base ? predictRunLeg(riegel(base.seconds, base.km, legs.runKm), fatigue) : null;
  const tr = transitions(type);
  const total = swim && ride && run
    ? { best: swim.best + ride.best + run.best + tr.total.best, likely: swim.likely + ride.likely + run.likely + tr.total.likely }
    : null;
  const cutoff = checkCutoffs(type, { swim: swim?.likely ?? null, t1: tr.t1.likely, ride: ride?.likely ?? null, total: total?.likely ?? null });
  return { type, swim, ride, run, transitions: tr.total, total, climbM, runFatigue: fatigue, longestRunKm: longest, cutoff };
}

/**
 * Predicted times for a race target. Single-sport runs by Riegel from the best base effort; cycling
 * events and open-water swims at your recent (60-day) average outdoor ride speed and swim pace.
 * Triathlons use predictTriathlon (legs adjusted for race conditions, plus transitions); the flat
 * fields hold its likely times.
 */
export function predictRace(target: RaceTarget, acts: TrainingActivity[], now = Date.now()): RacePrediction {
  if (target.legs && target.triType) {
    const tri = predictTriathlon(target.triType, acts, { bikeElevationM: target.bikeElevationM ?? null, now });
    return { run: tri.run?.likely ?? null, ride: tri.ride?.likely ?? null, swim: tri.swim?.likely ?? null, total: tri.total?.likely ?? null, tri };
  }
  const runKm = target.sport === "run" ? target.km ?? target.runKm : null;
  const rideKm = target.sport === "ride" ? target.km : null;
  const swimKm = target.sport === "swim" ? target.km : null;
  const base = runKm ? bestBaseEffort(acts, now) : null;
  const run = base && runKm ? Math.round(riegel(base.seconds, base.km, runKm)) : null;
  let ride: number | null = null;
  let swim: number | null = null;
  if (rideKm || swimKm) {
    const r = recentRates(acts, now);
    if (r.ride && rideKm) ride = Math.round(r.ride * rideKm);
    if (r.swim && swimKm) swim = Math.round(r.swim * swimKm);
  }
  return { run, ride, swim, total: null };
}

// ─── VO2 max (run_bro garminVo2.ts, plus cycling) ───────────────────────────

export interface Vo2Series {
  latest: number;
  latestTime: number;
  history: { time: number; value: number }[];
  source: "daily" | "activity";
}

function localDateMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y ?? 1970, (m || 1) - 1, d || 1).getTime();
}

/**
 * Garmin's own VO2 max for running ("run") or cycling ("ride"): the daily wellness series when
 * present, else the per-activity values.
 */
export function garminVo2(acts: TrainingActivity[], wellness: DailyWellness[], sport: "run" | "ride"): Vo2Series | null {
  const key = sport === "run" ? "vo2Max" : "vo2MaxCycling";
  const daily = wellness
    .filter((w) => typeof w[key] === "number" && (w[key] as number) > 0)
    .map((w) => ({ time: localDateMs(w.date), value: Math.round((w[key] as number) * 10) / 10 }))
    .sort((a, b) => a.time - b.time);
  const history = daily.length
    ? daily
    : acts
        .filter((a) => sportOf(a.type) === sport && (a.vo2Max ?? 0) > 0)
        .map((a) => ({ time: a.startTime, value: Math.round((a.vo2Max as number) * 10) / 10 }))
        .sort((a, b) => a.time - b.time);
  const last = history[history.length - 1];
  if (!last) return null;
  return { latest: last.value, latestTime: last.time, history, source: daily.length ? "daily" : "activity" };
}

// ─── Store rollup ───────────────────────────────────────────────────────────

/** The compact per-sport rollup kept in store.garmin.activities (last `days` days). */
export function activityRollup(acts: TrainingActivity[], now = Date.now(), days = 28): ActivitySummary {
  const list = acts.filter((a) => a.startTime > now - days * DAY_MS && a.startTime <= now).sort((a, b) => a.startTime - b.startTime);
  const { loads, basis } = activityLoads(list);
  const bySport: ActivitySummary["bySport"] = {};
  list.forEach((a, i) => {
    const s = sportOf(a.type);
    const b = bySport[s] ?? { count: 0, km: 0, minutes: 0 };
    b.count++;
    b.km = round1(b.km + a.distance);
    b.minutes = Math.round(b.minutes + a.duration / 60);
    if (basis === "garmin") b.load = Math.round((b.load ?? 0) + (loads[i] as number));
    bySport[s] = b;
  });
  const last = list[list.length - 1];
  return {
    from: list.length ? localIso((list[0] as TrainingActivity).startTime) : null,
    to: last ? localIso(last.startTime) : null,
    count: list.length,
    bySport,
    lastActivity: last
      ? { date: localIso(last.startTime), sport: sportOf(last.type), name: last.name, km: last.distance, minutes: Math.round(last.duration / 60) }
      : null,
  };
}

/**
 * The athlete's usual session distance for a sport: the median of the last 28 days' sessions, or
 * null with fewer than two.
 */
export function usualDistance(acts: TrainingActivity[], sport: GarminSport, now = Date.now()): number | null {
  const xs = acts
    .filter((a) => sportOf(a.type) === sport && a.distance > 0 && a.startTime > now - 28 * DAY_MS && a.startTime <= now)
    .map((a) => a.distance);
  return xs.length >= 2 ? median(xs) : null;
}
