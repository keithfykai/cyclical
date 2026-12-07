// Pure maths for the home "Training load" card (LoadChart.tsx): weekly load by sport with a
// per-week optimal band (0.8–1.3 × the chronic load of the 4 weeks before), the acute:chronic gauge
// position, and a Garmin-style load focus (low aerobic / high aerobic / anaerobic).
// Load basis follows analytics.ts activityLoads: Garmin's training load, else minutes.
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { DAY_MS, activityLoads, sportOf } from "../training/analytics.ts";
import type { LoadStatus } from "../training/analytics.ts";

export const BAND_LOW = 0.8;
export const BAND_HIGH = 1.3;
export const LOAD_SPORTS = ["ride", "run", "swim", "other"] as const;
export type LoadSport = (typeof LOAD_SPORTS)[number];

// Weeks are Singapore weeks (Mon 00:00 SGT), like the calendar and health cards, so "this week"
// doesn't depend on the browser's time zone. Singapore has no DST, so a week is always 7 × DAY_MS.
const SG_OFFSET_MS = 8 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;

/** Monday 00:00 Singapore time of t's week, as unix ms. */
export function sgStartOfWeek(t: number): number {
  const day = Math.floor((t + SG_OFFSET_MS) / DAY_MS); // days since 1970-01-01 (a Thursday) in SGT
  const dow = (day + 3) % 7; // Mon = 0
  return (day - dow) * DAY_MS - SG_OFFSET_MS;
}
/** Monday starts (SGT) of the last `n` weeks, oldest first, ending with this week. */
export function sgWeekStarts(n: number, now = Date.now()): number[] {
  const cur = sgStartOfWeek(now);
  return Array.from({ length: n }, (_, i) => cur - (n - 1 - i) * WEEK_MS);
}
/** "MM-DD" of a week start, in Singapore. */
export function sgWeekLabel(t: number): string {
  return new Date(t + SG_OFFSET_MS).toISOString().slice(5, 10);
}

export interface LoadWeek {
  start: number;
  label: string;
  /** Rounded load per sport bucket. */
  bySport: Record<LoadSport, number>;
  total: number;
  /** Training time in minutes. */
  minutes: number;
  /** Optimal band from the 4 weeks before, or null without 4 full weeks of history / no load. */
  band: { low: number; high: number } | null;
  /** Where the total sits against the band (null without a band). */
  position: "below" | "in" | "above" | null;
  /** True for the current, partial week. */
  current: boolean;
  /** Current week only: total scaled to a full week (null for past weeks or too early to say). */
  projected: number | null;
}

export interface LoadSeries {
  weeks: LoadWeek[];
  basis: "garmin" | "minutes";
}

/** Band position of a value: below / in / above. */
export function bandPosition(total: number, band: { low: number; high: number } | null): LoadWeek["position"] {
  if (!band) return null;
  if (total < band.low) return "below";
  if (total > band.high) return "above";
  return "in";
}

/** Optimal band from a chronic (average weekly) load: 0.8–1.3 ×. Null for no chronic load. */
export function bandFromChronic(chronic: number): { low: number; high: number } | null {
  if (!(chronic > 0)) return null;
  return { low: Math.round(chronic * BAND_LOW), high: Math.round(chronic * BAND_HIGH) };
}

/**
 * The last `weeks` calendar weeks (Monday starts, oldest first, ending with this week) of load per
 * sport, each with its optimal band from the average of the 4 weeks before it. A band is only drawn
 * when synced history (the earliest activity) covers those 4 weeks, so a short history doesn't show a
 * misleadingly low band.
 */
export function loadSeries(acts: TrainingActivity[], weeks = 12, now = Date.now()): LoadSeries {
  const starts = sgWeekStarts(weeks + 4, now);
  const from = starts[0] as number;
  const end = sgStartOfWeek(now) + WEEK_MS;
  const window = acts.filter((a) => a && Number.isFinite(a.startTime) && a.startTime >= from && a.startTime < end && a.startTime <= now);
  const { loads, basis } = activityLoads(window);
  const earliest = acts.reduce((m, a) => (a && Number.isFinite(a.startTime) && a.startTime < m ? a.startTime : m), Infinity);
  const historyStart = Number.isFinite(earliest) ? sgStartOfWeek(earliest) : Infinity;

  const raw = starts.map((start) => {
    const next = start + WEEK_MS;
    const bySport: Record<LoadSport, number> = { ride: 0, run: 0, swim: 0, other: 0 };
    let minutes = 0;
    window.forEach((a, i) => {
      if (a.startTime < start || a.startTime >= next) return;
      const s = sportOf(a.type);
      const k: LoadSport = s === "ride" || s === "run" || s === "swim" ? s : "other";
      bySport[k] += Number.isFinite(loads[i]) ? (loads[i] as number) : 0;
      minutes += Number.isFinite(a.duration) && a.duration > 0 ? a.duration / 60 : 0;
    });
    const total = LOAD_SPORTS.reduce((s, k) => s + bySport[k], 0);
    return { start, bySport, total, minutes };
  });

  const curStart = sgStartOfWeek(now);
  const out: LoadWeek[] = raw.slice(4).map((w, j) => {
    const prior = raw.slice(j, j + 4);
    const covered = (prior[0]?.start ?? Infinity) >= historyStart;
    const chronic = prior.reduce((s, p) => s + p.total, 0) / 4;
    const band = covered ? bandFromChronic(chronic) : null;
    const total = Math.round(w.total);
    const current = w.start === curStart;
    const bySport = Object.fromEntries(LOAD_SPORTS.map((k) => [k, Math.round(w.bySport[k])])) as Record<LoadSport, number>;
    return {
      start: w.start,
      label: sgWeekLabel(w.start),
      bySport,
      total,
      minutes: Math.round(w.minutes),
      band,
      position: bandPosition(total, band),
      current,
      projected: current ? projectWeek(w.total, now - w.start) : null,
    };
  });
  return { weeks: out, basis };
}

/** Scale a partial week's load to 7 days; null in the first two days (too noisy) or with no load. */
export function projectWeek(load: number, elapsedMs: number): number | null {
  const days = elapsedMs / DAY_MS;
  if (!(load > 0) || days < 2) return null;
  if (days >= 7) return Math.round(load);
  return Math.round((load * 7) / days);
}

// ─── Acute:chronic gauge ────────────────────────────────────────────────────

/** Gauge scale: 0 to GAUGE_MAX; zones low <0.8, optimal 0.8–1.3, high 1.3–1.5, spike >1.5. */
export const GAUGE_MAX = 2;
export const GAUGE_ZONES: { status: LoadStatus; from: number; to: number; label: string }[] = [
  { status: "low", from: 0, to: 0.8, label: "Low" },
  { status: "optimal", from: 0.8, to: 1.3, label: "Optimal" },
  { status: "high", from: 1.3, to: 1.5, label: "High" },
  { status: "spike", from: 1.5, to: GAUGE_MAX, label: "Spike" },
];

/** Needle position as a 0–1 fraction of the gauge (clamped), or null without a ratio. */
export function gaugePosition(ratio: number | null | undefined): number | null {
  if (ratio == null || !Number.isFinite(ratio)) return null;
  return Math.min(1, Math.max(0, ratio / GAUGE_MAX));
}

// ─── Load focus ─────────────────────────────────────────────────────────────

export type FocusKey = "lowAerobic" | "highAerobic" | "anaerobic";
export const FOCUS_KEYS: FocusKey[] = ["lowAerobic", "highAerobic", "anaerobic"];
export const FOCUS_LABEL: Record<FocusKey, string> = {
  lowAerobic: "Low aerobic",
  highAerobic: "High aerobic",
  anaerobic: "Anaerobic",
};
/** Target share ranges (a balanced base-building mix, after Garmin's load focus). */
export const FOCUS_TARGET: Record<FocusKey, { min: number; max: number }> = {
  lowAerobic: { min: 0.4, max: 0.7 },
  highAerobic: { min: 0.2, max: 0.45 },
  anaerobic: { min: 0.05, max: 0.25 },
};
export const FOCUS_HINT: Record<FocusKey, string> = {
  lowAerobic: "Short on low aerobic: add a long, easy ride or run.",
  highAerobic: "Short on high aerobic: add a tempo or threshold session.",
  anaerobic: "Short on anaerobic: add some short, hard intervals or sprints.",
};

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * One activity's focus:
 *  - with Training Effect: anaerobic when anaerobic TE ≥ 2.0 and not far below aerobic TE
 *    (≥ aerobic − 1), high aerobic when aerobic TE ≥ 3.0, else low aerobic;
 *  - without TE: by the time-weighted average HR zone (≥ 4.5 anaerobic, ≥ 3 high aerobic);
 *  - otherwise low aerobic.
 */
export function classifyFocus(a: Pick<TrainingActivity, "aerobicTrainingEffect" | "anaerobicTrainingEffect" | "hrZones">): FocusKey {
  const ae = finite(a.aerobicTrainingEffect) ? a.aerobicTrainingEffect : null;
  const an = finite(a.anaerobicTrainingEffect) ? a.anaerobicTrainingEffect : null;
  if (ae != null || an != null) {
    if (an != null && an >= 2 && an >= (ae ?? 0) - 1) return "anaerobic";
    if (ae != null && ae >= 3) return "highAerobic";
    return "lowAerobic";
  }
  const z = averageZone(a.hrZones);
  if (z != null) {
    if (z >= 4.5) return "anaerobic";
    if (z >= 3) return "highAerobic";
  }
  return "lowAerobic";
}

/** Time-weighted average HR zone (1–5), or null without zone time. */
export function averageZone(z: TrainingActivity["hrZones"] | undefined): number | null {
  if (!z) return null;
  const secs = [z.zone1, z.zone2, z.zone3, z.zone4, z.zone5].map((s) => (finite(s) && s > 0 ? s : 0));
  const total = secs.reduce((s, x) => s + x, 0);
  if (total <= 0) return null;
  return secs.reduce((s, x, i) => s + x * (i + 1), 0) / total;
}

export interface LoadFocus {
  load: Record<FocusKey, number>;
  share: Record<FocusKey, number>;
  total: number;
  /** The category furthest below its target range, or null when none is short. */
  shortage: FocusKey | null;
  hint: string;
  basis: "garmin" | "minutes";
}

/** Split the last `days` days of load into low aerobic / high aerobic / anaerobic. Null without load. */
export function loadFocus(acts: TrainingActivity[], now = Date.now(), days = 28): LoadFocus | null {
  const list = acts.filter((a) => a && a.startTime > now - days * DAY_MS && a.startTime <= now);
  const { loads, basis } = activityLoads(list);
  const load: Record<FocusKey, number> = { lowAerobic: 0, highAerobic: 0, anaerobic: 0 };
  list.forEach((a, i) => {
    const l = loads[i];
    if (finite(l) && l > 0) load[classifyFocus(a)] += l;
  });
  const total = FOCUS_KEYS.reduce((s, k) => s + load[k], 0);
  if (!(total > 0)) return null;
  const share = Object.fromEntries(FOCUS_KEYS.map((k) => [k, load[k] / total])) as Record<FocusKey, number>;
  let shortage: FocusKey | null = null;
  let worst = 0;
  for (const k of FOCUS_KEYS) {
    const gap = FOCUS_TARGET[k].min - share[k];
    if (gap > worst) { worst = gap; shortage = k; }
  }
  const rounded = Object.fromEntries(FOCUS_KEYS.map((k) => [k, Math.round(load[k])])) as Record<FocusKey, number>;
  return {
    load: rounded,
    share,
    total: Math.round(total),
    shortage,
    hint: shortage ? FOCUS_HINT[shortage] : "Balanced: your load is spread well across easy, tempo and hard work.",
    basis,
  };
}
