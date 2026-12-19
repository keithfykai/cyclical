/**
 * Garmin → app mapping (port of run_bro src/services/garmin/garminMapper.ts). Response schemas are
 * undocumented, so everything is read defensively: any field may be missing or a string.
 * `any` is deliberate here — these are untyped JSON payloads, narrowed by num()/dateOf().
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DailyWellness } from "../../app/types.ts";
import type { GarminActivitySummary } from "./garminApi.ts";
import type { ActivityType, HRZoneData, TrainingActivity } from "./types.ts";

// ─── Activities ─────────────────────────────────────────────────────────────

export function mapType(typeKey: string | undefined, name?: string): ActivityType {
  const t = `${typeKey ?? ""}`.toLowerCase();
  const n = `${name ?? ""}`.toLowerCase();
  if (t.includes("trail")) return "trail_running";
  if (t.includes("run") || (!t && n.includes("run"))) return "running";
  if (t.includes("cycl") || t.includes("bik") || t.includes("ride") || t.includes("gravel")) return "cycling";
  if (t.includes("swim")) return "swimming";
  if (t.includes("walk") || t.includes("hik")) return "walking";
  if (t.includes("elliptical")) return "elliptical";
  if (t.includes("strength") || t.includes("fitness_equipment") || t.includes("hiit")) return "strength";
  return "other";
}

/** Garmin local timestamps look like "2026-12-06 07:01:23" (no zone). */
export function parseGarminLocal(s: string | undefined): number | null {
  if (!s) return null;
  const ms = new Date(s.replace(" ", "T")).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function startTimeOf(g: GarminActivitySummary): number {
  return parseGarminLocal(g.startTimeLocal) ?? g.beginTimestamp ?? parseGarminLocal(g.startTimeGMT) ?? Date.now();
}

function mapZones(g: GarminActivitySummary): HRZoneData | undefined {
  const z = [g.hrTimeInZone_1, g.hrTimeInZone_2, g.hrTimeInZone_3, g.hrTimeInZone_4, g.hrTimeInZone_5];
  if (z.every((v) => v == null)) return undefined;
  const [zone1 = 0, zone2 = 0, zone3 = 0, zone4 = 0, zone5 = 0] = z.map((v) => Math.round(Number(v) || 0));
  return { zone1, zone2, zone3, zone4, zone5 };
}

/** Drop undefined values so optional fields are absent rather than `undefined`. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

export function mapGarminActivity(g: GarminActivitySummary): TrainingActivity {
  const startTime = startTimeOf(g);
  const duration = Math.round(Number(g.elapsedDuration ?? g.duration ?? 0));
  const movingTime = g.movingDuration != null ? Math.round(g.movingDuration) : undefined;
  const distKm = (Number(g.distance) || 0) / 1000;
  const paceBase = movingTime ?? duration;
  const typeKey = g.activityType?.typeKey;
  const lower = `${typeKey ?? ""} ${g.activityName ?? ""}`.toLowerCase();
  const type = mapType(typeKey, g.activityName);
  const cadence = type === "cycling" ? g.averageBikingCadenceInRevPerMinute : g.averageRunningCadenceInStepsPerMinute;
  const speed = Number(g.averageSpeed);

  return compact<TrainingActivity>({
    id: `garmin_${g.activityId}`,
    name: g.activityName || "Activity",
    type,
    startTime,
    endTime: startTime + duration * 1000,
    movingTime,
    isIndoor: lower.includes("treadmill") || lower.includes("indoor") || lower.includes("virtual"),
    distance: Math.round(distKm * 100) / 100,
    duration,
    avgPace: distKm > 0 ? Math.round(paceBase / distKm) : 0,
    avgSpeed: Number.isFinite(speed) && speed > 0
      ? Math.round(speed * 3.6 * 10) / 10
      : distKm > 0 && paceBase > 0 ? Math.round((distKm / (paceBase / 3600)) * 10) / 10 : undefined,
    avgHeartRate: g.averageHR ? Math.round(g.averageHR) : undefined,
    maxHeartRate: g.maxHR ? Math.round(g.maxHR) : undefined,
    hrZones: mapZones(g),
    elevationGain: g.elevationGain != null ? Math.round(g.elevationGain) : undefined,
    elevationLoss: g.elevationLoss != null ? Math.round(g.elevationLoss) : undefined,
    avgCadence: cadence ? Math.round(cadence) : undefined,
    avgPower: g.avgPower ?? undefined,
    calories: g.calories != null ? Math.round(g.calories) : undefined,
    vo2Max: g.vO2MaxValue ?? undefined,
    trainingLoad: g.activityTrainingLoad != null ? Math.round(g.activityTrainingLoad) : undefined,
    aerobicTrainingEffect: g.aerobicTrainingEffect ?? undefined,
    anaerobicTrainingEffect: g.anaerobicTrainingEffect ?? undefined,
    source: "garmin",
    garminId: String(g.activityId),
  });
}

// ─── Wellness (schemas undocumented — read defensively) ────────────────────

function asArray(res: any, ...keys: string[]): any[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  for (const k of keys) if (Array.isArray(res[k])) return res[k];
  return [];
}

export function num(...vals: unknown[]): number | undefined {
  for (const v of vals) {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n === "number" && Number.isFinite(n)) return n;
  }
  return undefined;
}

function dateOf(o: any): string | undefined {
  const d = o?.calendarDate ?? o?.date ?? o?.generic?.calendarDate ?? o?.dailySleepDTO?.calendarDate;
  return typeof d === "string" ? d.slice(0, 10) : undefined;
}

export type WellnessPart = Partial<DailyWellness> & { date: string };

export function mapVo2(res: unknown): WellnessPart[] {
  return asArray(res, "data").flatMap((o) => {
    const date = dateOf(o);
    const v = num(o?.generic?.vo2MaxPreciseValue, o?.generic?.vo2MaxValue, o?.vo2MaxPreciseValue, o?.vo2MaxValue);
    const cyc = num(o?.cycling?.vo2MaxPreciseValue, o?.cycling?.vo2MaxValue);
    return date && (v != null || cyc != null) ? [compact({ date, vo2Max: v, vo2MaxCycling: cyc })] : [];
  });
}

export function mapHrv(res: unknown): WellnessPart[] {
  return asArray(res, "hrvSummaries", "data").flatMap((o) => {
    const date = dateOf(o);
    const v = num(o?.lastNightAvg, o?.lastNight, o?.hrvSummary?.lastNightAvg);
    const status = o?.status ?? o?.hrvSummary?.status;
    return date && v != null
      ? [compact({ date, hrv: v, hrvWeeklyAvg: num(o?.weeklyAvg), hrvStatus: typeof status === "string" ? status : undefined })]
      : [];
  });
}

export function mapSleep(res: unknown): WellnessPart[] {
  return asArray(res, "data", "dailySleepSummaries").flatMap((raw) => {
    const o = raw?.dailySleepDTO ?? raw;
    const date = dateOf(raw) ?? dateOf(o);
    const secs = num(o?.sleepTimeSeconds, o?.totalSleepSeconds);
    const score = num(o?.sleepScores?.overall?.value, o?.overallSleepScore?.value, o?.sleepScore);
    return date && (secs != null || score != null)
      ? [compact({
          date, sleepSeconds: secs, sleepScore: score,
          // Sleep summaries often carry the night's resting heart rate too.
          restingHeartRate: findRestingHr(raw),
          deepSleepSeconds: num(o?.deepSleepSeconds, o?.deepSleepDuration),
          lightSleepSeconds: num(o?.lightSleepSeconds, o?.lightSleepDuration),
          remSleepSeconds: num(o?.remSleepSeconds, o?.remSleepDuration),
          awakeSleepSeconds: num(o?.awakeSleepSeconds, o?.awakeDuration),
        })]
      : [];
  });
}

export function mapBodyBattery(res: unknown): WellnessPart[] {
  return asArray(res, "data").flatMap((o) => {
    const date = dateOf(o);
    // Entries look like [timestamp, level] (sometimes with more columns).
    const pairs: [number, number][] = Array.isArray(o?.bodyBatteryValuesArray)
      ? o.bodyBatteryValuesArray
          .map((p: any) => (Array.isArray(p) ? [Number(p[0]), p[1] == null ? NaN : Number(p[1])] : [NaN, NaN]))
          .filter((p: number[]) => Number.isFinite(p[1]))
      : [];
    const values = pairs.map((p) => p[1]);
    // The curve needs real timestamps (unix ms).
    const curve = pairs.filter((p) => Number.isFinite(p[0]) && p[0] > 1e11).sort((a, b) => a[0] - b[0]);
    const high = num(o?.bodyBatteryHighestValue, values.length ? Math.max(...values) : undefined);
    const low = num(o?.bodyBatteryLowestValue, values.length ? Math.min(...values) : undefined);
    return date && (high != null || o?.charged != null)
      ? [compact({ date, bodyBatteryHigh: high, bodyBatteryLow: low, bodyBatteryCharged: num(o?.charged), bodyBatteryCurve: curve.length > 1 ? curve : undefined })]
      : [];
  });
}

const RHR_KEYS = /^(restingHeartRate|restingHeartRateValue|restingHeartRateInBeatsPerMinute|restingHr|rhr|restingHeartRateBpm)$/i;
/**
 * Resting heart rate wherever Garmin put it: Garmin publishes no schema for the Personal API and
 * its responses name it differently (restingHeartRate, restingHeartRateInBeatsPerMinute…), at the
 * top level or nested. Searches a few levels down for a plausible value (25-120 bpm).
 */
export function findRestingHr(o: unknown, depth = 0): number | undefined {
  if (!o || typeof o !== "object" || depth > 3) return undefined;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (RHR_KEYS.test(k)) {
      const n = typeof v === "number" ? v : v && typeof v === "object" ? num((v as Record<string, unknown>).value) : undefined;
      if (n != null && n >= 25 && n <= 120) return Math.round(n);
    }
  }
  for (const v of Object.values(o as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const n = findRestingHr(v, depth + 1);
      if (n != null) return n;
    }
  }
  return undefined;
}

/** /wellness-service/wellness/dailyHeartRate?date=…: that day's resting heart rate. */
export function mapDailyHeartRate(res: unknown, date: string): WellnessPart[] {
  const rhr = findRestingHr(res);
  return rhr != null ? [{ date, restingHeartRate: rhr }] : [];
}

export function mapDailySummaries(res: unknown): WellnessPart[] {
  return asArray(res, "data").flatMap((o) => {
    const date = dateOf(o);
    return date
      ? [compact({
          date,
          restingHeartRate: findRestingHr(o),
          avgStress: num(o?.averageStressLevel, o?.avgStressLevel),
          steps: num(o?.totalSteps, o?.steps),
          stepGoal: num(o?.dailyStepGoal, o?.stepGoal),
          moderateIntensityMinutes: num(o?.moderateIntensityMinutes),
          vigorousIntensityMinutes: num(o?.vigorousIntensityMinutes),
          bodyBatteryHigh: num(o?.bodyBatteryHighestValue),
          bodyBatteryLow: num(o?.bodyBatteryLowestValue),
          stressRestSeconds: num(o?.restStressDuration),
          stressLowSeconds: num(o?.lowStressDuration),
          stressMediumSeconds: num(o?.mediumStressDuration),
          stressHighSeconds: num(o?.highStressDuration),
        })]
      : [];
  });
}

/** /usersummary-service/stats/stress/daily/{s}/{e}: average stress and time at each level. */
export function mapDailyStress(res: unknown): WellnessPart[] {
  return asArray(res, "values", "data").flatMap((raw) => {
    const o = raw?.values ?? raw;
    const date = dateOf(raw) ?? dateOf(o);
    const avg = num(o?.overallStressLevel, o?.averageStressLevel, o?.avgStressLevel, o?.stressLevel);
    return date && avg != null && avg >= 0
      ? [compact({
          date, avgStress: avg,
          stressRestSeconds: num(o?.restStressDuration),
          stressLowSeconds: num(o?.lowStressDuration),
          stressMediumSeconds: num(o?.mediumStressDuration),
          stressHighSeconds: num(o?.highStressDuration),
        })]
      : [];
  });
}

/** /usersummary-service/stats/steps/daily/{s}/{e}: steps and the day's goal. */
export function mapDailySteps(res: unknown): WellnessPart[] {
  return asArray(res, "values", "data").flatMap((raw) => {
    const o = raw?.values ?? raw;
    const date = dateOf(raw) ?? dateOf(o);
    const steps = num(o?.totalSteps, o?.steps);
    return date && steps != null ? [compact({ date, steps, stepGoal: num(o?.stepGoal, o?.dailyStepGoal) })] : [];
  });
}

/** Merge partial per-day records from several endpoints into one row per date. */
export function mergeWellness(...lists: WellnessPart[][]): DailyWellness[] {
  const byDate = new Map<string, DailyWellness>();
  for (const list of lists) {
    for (const p of list) {
      const prev = byDate.get(p.date) ?? { date: p.date };
      const next: Record<string, unknown> = { ...prev };
      for (const [k, v] of Object.entries(p)) if (v !== undefined) next[k] = v;
      byDate.set(p.date, next as unknown as DailyWellness);
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// ─── Heart-rate zones and profile ───────────────────────────────────────────

/** One sport's zone set: the lower bound (bpm) of zones 1-5 and the max HR it was built from. */
export interface GarminZoneSet {
  sport: string; // DEFAULT, RUNNING, CYCLING, SWIMMING...
  floors: [number, number, number, number, number];
  maxHr: number;
  restingHr?: number;
  method?: string;
}

/**
 * /biometric-service/heartRateZones/v2. Garmin Connect returns an array of zone sets like
 * { sport, trainingMethod, zone1Floor..zone5Floor, maxHeartRateUsed, restingHeartRateUsed };
 * keys are read defensively and sets with missing or non-increasing floors are dropped.
 */
export function mapHrZones(res: unknown): GarminZoneSet[] {
  return asArray(res, "zones", "heartRateZones", "data").flatMap((o) => {
    const floors = [1, 2, 3, 4, 5].map((i) => num(o?.[`zone${i}Floor`], o?.[`zone${i}LowBoundary`], o?.zones?.[i - 1]?.low));
    const maxHr = num(o?.maxHeartRateUsed, o?.maxHeartRate, o?.maxHr);
    if (floors.some((f) => f == null) || maxHr == null) return [];
    const f = floors as number[];
    for (let i = 1; i < 5; i++) if ((f[i] as number) <= (f[i - 1] as number)) return [];
    if ((f[4] as number) >= maxHr + 1) return [];
    const sport = typeof o?.sport === "string" ? o.sport.toUpperCase() : "DEFAULT";
    const resting = num(o?.restingHeartRateUsed, o?.restingHeartRate);
    const method = typeof o?.trainingMethod === "string" ? o.trainingMethod : undefined;
    const set: GarminZoneSet = { sport, floors: f as GarminZoneSet["floors"], maxHr };
    if (resting != null) set.restingHr = resting;
    if (method) set.method = method;
    return [set];
  });
}

/** Age from the Garmin profile settings (userData.birthDate), for the 220-age fallback. */
export function mapProfileAge(res: unknown, now = new Date()): number | undefined {
  const r = res as any;
  const birth = r?.userData?.birthDate ?? r?.birthDate;
  if (typeof birth !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(birth)) return undefined;
  const [y, m, d] = birth.slice(0, 10).split("-").map(Number) as [number, number, number];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age >= 10 && age <= 100 ? age : undefined;
}

/** The Garmin display name (cosmetic), as run_bro's connect() read it. */
export function mapDisplayName(res: unknown): string {
  const r = res as any;
  const n = r?.displayName ?? r?.userName ?? r?.fullName ?? "";
  return typeof n === "string" ? n : "";
}
