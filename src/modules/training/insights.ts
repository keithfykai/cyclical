// Rule-based coaching insights: port of run_bro src/stores/insightsStore.ts generateInsights()
// (same rules, thresholds and copy), as a pure function. run_bro is a running app, so the rules run
// over runs only — mixing ride, swim and run pace or km would make them meaningless. No Firestore
// persistence (run_bro saved them per user).
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { DAY_MS, isRun, startOfDay } from "./analytics.ts";

export type InsightSeverity = "positive" | "warning" | "info" | "neutral";
export interface Insight {
  type: string;
  severity: InsightSeverity;
  title: string;
  body: string;
  metric?: string;
  metricLabel?: string;
  actionLabel?: string;
}

function avg(nums: number[]): number {
  if (!nums.length) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function secPerKmToString(sPerKm: number): string {
  const m = Math.floor(sPerKm / 60);
  const s = Math.round(sPerKm % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function make(type: string, severity: InsightSeverity, title: string, body: string, metric?: string, metricLabel?: string, actionLabel?: string): Insight {
  const i: Insight = { type, severity, title, body };
  if (metric) i.metric = metric;
  if (metricLabel) i.metricLabel = metricLabel;
  if (actionLabel) i.actionLabel = actionLabel;
  return i;
}

/** Consecutive days, ending today, with at least one run (run_bro currentStreak). */
export function currentStreak(runs: TrainingActivity[], now = Date.now()): number {
  const days = new Set(runs.map((a) => startOfDay(a.startTime)));
  let streak = 0;
  for (let d = startOfDay(now); days.has(d); d = startOfDay(d - DAY_MS / 2)) streak++;
  return streak;
}

export function generateInsights(all: TrainingActivity[], now = Date.now()): Insight[] {
  const generated: Insight[] = [];
  // Newest first, as run_bro's store kept them.
  const activities = all.filter(isRun).sort((a, b) => b.startTime - a.startTime);
  if (!activities.length) return [];

  const weekAgo = now - 7 * DAY_MS;
  const twoWeeksAgo = now - 14 * DAY_MS;
  const thisWeek = activities.filter((a) => a.startTime >= weekAgo);
  const lastWeek = activities.filter((a) => a.startTime >= twoWeeksAgo && a.startTime < weekAgo);

  // 1. Pace improving
  const thisWeekPace = avg(thisWeek.map((a) => a.avgPace).filter(Boolean));
  const lastWeekPace = avg(lastWeek.map((a) => a.avgPace).filter(Boolean));
  if (thisWeekPace && lastWeekPace && thisWeekPace < lastWeekPace * 0.97) {
    generated.push(make("pace_improving", "positive", "Pace Improving",
      `Your average pace this week is ${secPerKmToString(thisWeekPace)}/km — faster than last week's ${secPerKmToString(lastWeekPace)}/km. Keep building on this momentum.`,
      secPerKmToString(thisWeekPace), "avg pace this week"));
  }

  // 2. Mileage spike warning
  const thisWeekKm = thisWeek.reduce((s, a) => s + a.distance, 0);
  const lastWeekKm = lastWeek.reduce((s, a) => s + a.distance, 0);
  if (lastWeekKm > 0 && thisWeekKm > lastWeekKm * 1.25) {
    generated.push(make("mileage_spike", "warning", "Mileage Spike",
      `You've increased your weekly volume by ${Math.round(((thisWeekKm - lastWeekKm) / lastWeekKm) * 100)}% compared to last week. Monitor for signs of fatigue.`,
      `${thisWeekKm.toFixed(1)} km`, "this week"));
  }

  // 3. Recovery recommended
  const last3Days = activities.filter((a) => a.startTime >= now - 3 * DAY_MS);
  const avgHR = avg(last3Days.map((a) => a.avgHeartRate ?? 0).filter(Boolean));
  if (last3Days.length >= 3 && avgHR > 165) {
    generated.push(make("recovery_needed", "warning", "Recovery Recommended",
      `Your heart rate has averaged ${Math.round(avgHR)} bpm over 3 consecutive days. Consider an easy day or rest to let your body adapt.`,
      `${Math.round(avgHR)} bpm`, "avg HR 3-day"));
  }

  // 4. Training consistency
  const streak = currentStreak(activities, now);
  if (streak >= 5) {
    generated.push(make("consistency_good", "positive", "Training Consistency",
      `You've run ${streak} consecutive days. Your aerobic base is building steadily.`,
      `${streak} days`, "streak"));
  }

  // 5. Low consistency
  if (thisWeek.length === 0) {
    generated.push(make("consistency_low", "info", "Get Back on Track",
      "You haven't logged any runs this week. Even a short easy run helps maintain your aerobic base.",
      undefined, undefined, "Log a Run"));
  }

  // 6. HR improving at same pace
  const withHR = activities.filter((a) => a.avgHeartRate && a.avgPace > 0);
  const recentWithHR = withHR.slice(0, 10);
  const olderWithHR = withHR.slice(10, 20);
  if (recentWithHR.length >= 5 && olderWithHR.length >= 5) {
    const recentHR = avg(recentWithHR.map((a) => a.avgHeartRate as number));
    const olderHR = avg(olderWithHR.map((a) => a.avgHeartRate as number));
    const recentPace = avg(recentWithHR.map((a) => a.avgPace));
    const olderPace = avg(olderWithHR.map((a) => a.avgPace));
    if (recentHR < olderHR * 0.97 && Math.abs(recentPace - olderPace) < 15) {
      generated.push(make("hr_improving", "positive", "Aerobic Efficiency",
        "You're running at a similar pace with a lower heart rate — a clear sign your aerobic fitness is improving.",
        `${Math.round(olderHR - recentHR)} bpm`, "HR reduction"));
    }
  }

  // 7. Longest run this month
  const monthStart = new Date(now);
  monthStart.setDate(1);
  const monthActivities = activities.filter((a) => a.startTime >= monthStart.getTime());
  if (monthActivities.length > 0) {
    const longest = Math.max(...monthActivities.map((a) => a.distance));
    const allTimeLongest = Math.max(...activities.map((a) => a.distance));
    if (longest >= allTimeLongest && longest > 10) {
      generated.push(make("milestone", "positive", "Longest Run This Month",
        `${longest.toFixed(1)} km — your longest run this month! Great endurance work.`,
        `${longest.toFixed(1)} km`, "longest this month"));
    }
  }

  return generated;
}
