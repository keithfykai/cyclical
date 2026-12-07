// A compact, coordinate-free Garmin summary for the AI coach's context: last 14 days' load by
// sport, the acute:chronic ratio, readiness, HRV / resting HR / sleep trends, VO2 max and recent
// key sessions. Pure; the training module registers it with the coach.
import type { DailyWellness, GarminSport, Readiness } from "../../app/types.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { DAY_MS, activityLoads, garminVo2, loadRatio, localIso, sportOf } from "./analytics.ts";

function avg(xs: (number | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Last 7 days' average vs the 7 before it, e.g. "52 ms (prev 48)". */
function trend(days: DailyWellness[], key: "hrv" | "restingHeartRate" | "sleepSeconds", fmt: (n: number) => string): string | null {
  const last = days.slice(-7);
  const prev = days.slice(-14, -7);
  const a = avg(last.map((d) => d[key]));
  const b = avg(prev.map((d) => d[key]));
  if (a == null) return null;
  return b == null ? fmt(a) : `${fmt(a)} (prev wk ${fmt(b)})`;
}

export interface CoachSummaryData {
  window_days: 14;
  by_sport: Partial<Record<GarminSport, { sessions: number; km: number; minutes: number }>>;
  load: { acute_7d: number; chronic_weekly_28d: number; ratio: number | null; basis: "garmin" | "minutes" } | null;
  readiness: { level: string; score: number | null } | null;
  hrv_ms: string | null;
  resting_hr: string | null;
  sleep: string | null;
  vo2max: { run?: number; cycling?: number };
  key_sessions: string[];
  text: string;
}

export function buildCoachSummary(input: {
  activities: TrainingActivity[];
  wellness: DailyWellness[];
  readiness: Readiness | null;
  now?: number;
}): CoachSummaryData | null {
  const { activities, wellness, readiness, now = Date.now() } = input;
  if (!activities.length && !wellness.length) return null;
  const recent = activities.filter((a) => a.startTime > now - 14 * DAY_MS && a.startTime <= now).sort((a, b) => a.startTime - b.startTime);

  const by_sport: CoachSummaryData["by_sport"] = {};
  for (const a of recent) {
    const s = sportOf(a.type);
    const b = by_sport[s] ?? { sessions: 0, km: 0, minutes: 0 };
    b.sessions++;
    b.km = Math.round((b.km + a.distance) * 10) / 10;
    b.minutes = Math.round(b.minutes + a.duration / 60);
    by_sport[s] = b;
  }
  const lr = loadRatio(activities, now);
  const load = lr.ratio == null && !lr.acute ? null : { acute_7d: lr.acute, chronic_weekly_28d: lr.chronic, ratio: lr.ratio, basis: lr.basis };

  // Key sessions: the three biggest by load (or duration) in the window.
  const { loads } = activityLoads(recent);
  const key = recent
    .map((a, i) => ({ a, l: loads[i] as number }))
    .sort((x, y) => y.l - x.l)
    .slice(0, 3)
    .sort((x, y) => x.a.startTime - y.a.startTime)
    .map(({ a }) => {
      const bits = [localIso(a.startTime), sportOf(a.type), a.distance ? `${a.distance.toFixed(1)} km` : null, `${Math.round(a.duration / 60)} min`];
      if (a.avgHeartRate) bits.push(`avg HR ${a.avgHeartRate}`);
      if (a.trainingLoad) bits.push(`load ${a.trainingLoad}`);
      if (a.aerobicTrainingEffect) bits.push(`TE ${a.aerobicTrainingEffect.toFixed(1)}`);
      return bits.filter(Boolean).join(", ");
    });

  const days = wellness.slice(-14);
  const hrv_ms = trend(days, "hrv", (n) => `${Math.round(n)} ms`);
  const resting_hr = trend(days, "restingHeartRate", (n) => `${Math.round(n)} bpm`);
  const sleep = trend(days, "sleepSeconds", (n) => `${(n / 3600).toFixed(1)} h`);
  const vRun = garminVo2(activities, wellness, "run");
  const vRide = garminVo2(activities, wellness, "ride");
  const vo2max: CoachSummaryData["vo2max"] = {};
  if (vRun) vo2max.run = vRun.latest;
  if (vRide) vo2max.cycling = vRide.latest;

  const lines: string[] = ["Garmin (last 14 days):"];
  const sports = Object.entries(by_sport).map(([s, b]) => `${s} ${b.sessions}× ${b.km} km ${b.minutes} min`);
  lines.push(sports.length ? `Volume: ${sports.join("; ")}.` : "Volume: no activities.");
  if (load) lines.push(`Load: 7-day ${load.acute_7d} vs 28-day weekly avg ${load.chronic_weekly_28d}${load.ratio != null ? `, ratio ${load.ratio}` : ""} (${load.basis === "garmin" ? "Garmin training load" : "minutes"}).`);
  if (readiness && readiness.level !== "unknown") lines.push(`Readiness today: ${readiness.level} (${readiness.score}/100).`);
  const trends = [hrv_ms && `HRV ${hrv_ms}`, resting_hr && `resting HR ${resting_hr}`, sleep && `sleep ${sleep}`].filter(Boolean);
  if (trends.length) lines.push(`7-day averages: ${trends.join("; ")}.`);
  const v = [vo2max.run != null && `run ${vo2max.run}`, vo2max.cycling != null && `cycling ${vo2max.cycling}`].filter(Boolean);
  if (v.length) lines.push(`VO2 max: ${v.join(", ")}.`);
  if (key.length) lines.push(`Key sessions: ${key.join(" | ")}.`);

  return {
    window_days: 14,
    by_sport,
    load,
    readiness: readiness && readiness.level !== "unknown" ? { level: readiness.level, score: readiness.score } : null,
    hrv_ms,
    resting_hr,
    sleep,
    vo2max,
    key_sessions: key,
    text: lines.join("\n"),
  };
}
