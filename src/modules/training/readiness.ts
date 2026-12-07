// Port of run_bro src/utils/readiness.ts (unchanged algorithm and copy). Colours are run_bro's.
import type { DailyWellness, Readiness } from "../../app/types.ts";

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/**
 * Rule-based readiness from the latest day vs. the athlete's own recent baseline. Deliberately
 * simple and explainable; not Garmin's Training Readiness (which the Personal API does not expose).
 */
export function readinessFromWellness(days: DailyWellness[]): Readiness {
  if (!days.length) return unknown();
  const today = days[days.length - 1] as DailyWellness;
  const prior = days.slice(-15, -1);

  const parts: number[] = [];

  const hrvBase = mean(prior.map((d) => d.hrv).filter((v): v is number => v != null));
  if (today.hrv != null && hrvBase) parts.push(clamp(50 + ((today.hrv - hrvBase) / hrvBase) * 250));

  const rhrBase = mean(prior.map((d) => d.restingHeartRate).filter((v): v is number => v != null));
  if (today.restingHeartRate != null && rhrBase) parts.push(clamp(50 - (today.restingHeartRate - rhrBase) * 8));

  if (today.sleepScore != null) parts.push(clamp(today.sleepScore));
  else if (today.sleepSeconds != null) parts.push(clamp((today.sleepSeconds / 3600 / 8) * 85));

  if (today.bodyBatteryHigh != null) parts.push(clamp(today.bodyBatteryHigh));

  if (!parts.length) return unknown();
  const score = Math.round(mean(parts) as number);

  if (score >= 70) return { level: "ready", score, label: `Ready · ${score}`, color: "#59f2e4", advice: "Recovery markers are at or above your baseline. A good day for intervals, a tempo, or a long effort." };
  if (score >= 45) return { level: "moderate", score, label: `Moderate · ${score}`, color: "#ffae57", advice: "Mostly recovered. Keep it aerobic — steady Zone 2, or shorten planned hard work." };
  return { level: "recover", score, label: `Recover · ${score}`, color: "#ffb4ab", advice: "HRV, sleep or resting HR are off your baseline. Take an easy day or rest." };
}

function clamp(n: number) { return Math.max(0, Math.min(100, n)); }
function unknown(): Readiness {
  return { level: "unknown", score: null, label: "No data", color: "#859491", advice: "Wear your watch overnight and sync to see recovery." };
}

/** Most recent day that has the given metric (run_bro garminStore.latest). */
export function latestMetric<K extends keyof DailyWellness>(days: DailyWellness[], key: K): DailyWellness[K] | undefined {
  for (let i = days.length - 1; i >= 0; i--) {
    const v = (days[i] as DailyWellness)[key];
    if (v != null) return v;
  }
  return undefined;
}
