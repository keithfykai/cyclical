// The Worker's crons (wrangler.toml [triggers]) and the jobs each runs. Kept out of index.js:
// a Worker's main module should only export its handlers.
export const MIDNIGHT_CRON = "0 16 * * *"; // 16:00 UTC = 00:00 in Singapore
export const MORNING_CRON = "30 21 * * *"; // 21:30 UTC = 05:30 in Singapore

/**
 * Which jobs a cron runs. races: "always" rebuilds the list, "if-stale" only when it wasn't built
 * today (a backup for a failed midnight run). An unknown cron (e.g. a manual test run) runs both.
 */
export function cronJobs(cron) {
  if (cron === MIDNIGHT_CRON) return { daily: false, races: "always" };
  if (cron === MORNING_CRON) return { daily: true, races: "if-stale" };
  return { daily: true, races: "always" };
}
