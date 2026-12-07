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
  /** "1" | "0": run mode prefers sheltered walkways (app.js SHELTER_PREF). */
  preferShelter: "preferShelter",
  /** "1" | "0": the sheltered walkway map layer (app.js SHELTER_LAYER_PREF). */
  showShelterLayer: "showShelterLayer",
  /** JSON { paths: boolean, roads: boolean } (app.js RIDE_PREFS). */
  ridePrefs: "ridePrefs",
} as const;

/** Collapsed side-panel cards: `collapse:${card.id || aria-labelledby}` = "1" | "0" (app.js makeCollapsible). */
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
