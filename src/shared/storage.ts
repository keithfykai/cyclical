// Every localStorage key the original app used. The rebuild is served from the same origin, so
// existing users' saved data carries over: these names are FROZEN. Add new keys here (and to
// ARCHITECTURE.md) rather than inventing them inline.
export const STORAGE_KEYS = {
  /** "light" | "dark" (theme.js, shared by both pages). */
  theme: "theme",
  /** JSON { p: [lng, lat], label } (app.js HOME_KEY). */
  home: "home",
  /** JSON coach state: profile, plan, messages, view, session (coach.js STORE). */
  coach: "coach:v1",
  /** The uid whose account the coach data in this browser belongs to ("" or missing: made signed out). */
  coachOwner: "coach:owner",
  /** JSON { uid, at }: the training plan was cleared here and the account hasn't confirmed it yet. */
  planCleared: "coach:planCleared",
  /** JSON string[]: Garmin workout ids the plan was already adapted to (or the athlete dismissed). */
  workoutsHandled: "coach:workoutsHandled",
  /** JSON AdaptNotice: the last automatic plan change, for the Today card's note and Undo. */
  autoAdapted: "coach:autoAdapted",
  /** "1" | "0": run mode prefers sheltered walkways (app.js SHELTER_PREF). */
  preferShelter: "preferShelter",
  /** "1" | "0": the sheltered walkway map layer (app.js SHELTER_LAYER_PREF). */
  showShelterLayer: "showShelterLayer",
  /** JSON { paths: boolean, roads: boolean } (app.js RIDE_PREFS). */
  ridePrefs: "ridePrefs",
  // New in the rebuild (training module). Garmin data stays in this browser only: never Firestore.
  /** The Garmin Personal API key the user pasted. */
  /** Legacy (before keys moved to the account): read only to migrate an old browser key. */
  garminApiKey: "garmin:apiKey",
  /** JSON { accessToken, expiresAt }: the short-lived bearer token minted from the key. */
  garminToken: "garmin:token",
  /** JSON DailyWellness[] (last 90 days). */
  garminWellness: "garmin:wellness:v1",
  /** JSON TrainingActivity[] (summary fields only, no GPS). */
  garminActivities: "garmin:activities:v1",
  /** Unix ms of the last successful sync. */
  garminLastSync: "garmin:lastSync",
  /** Unix ms start time of the newest synced activity (incremental sync cursor). */
  garminCursor: "garmin:cursor",
  /** The Garmin display name. */
  garminAthlete: "garmin:athlete",
  /** JSON HR zone sets from Garmin. */
  garminHrZones: "garmin:hrZones:v1",
  /** JSON { age?: number } from the Garmin profile settings. */
  garminProfile: "garmin:profile:v1",
  /** The planner readiness suggestion dismissed for a day: "YYYY-MM-DD:mode:level" (Singapore date). */
  readinessHintDismissed: "readinessHint:dismissed",
} as const;

/**
 * Collapsed side-panel cards: `collapse:${card.id || aria-labelledby}` = "1" | "0" (app.js makeCollapsible).
 * The rebuild adds `collapse:trainingCard` for the Training card, and for the home page
 * `collapse:activitiesCard`, `collapse:todayCard`, `collapse:raceWeekCard`, `collapse:progressCard`, `collapse:healthCard`, `collapse:loadCard`, `collapse:calendarCard`.
 */
export const collapseKey = (key: string): string => `collapse:${key}`;

export function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode or storage full: the app works without it */ }
}
export function readJson<T>(key: string): T | null {
  try { return JSON.parse(readStorage(key) || "null") as T | null; } catch { return null; }
}
