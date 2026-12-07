// Read the coach's athlete profile and plan (race picker, training approach, age, max HR, today's
// session). Through the coach service when it's mounted, else from its saved localStorage state.
import { getService } from "../../app/store.ts";
import type { CoachState } from "../../app/types.ts";
import type { Plan, Profile } from "../../lib/coach.ts";
import { readJson, STORAGE_KEYS } from "../../shared/storage.ts";

export function coachProfileAndPlan(): { profile: Profile | null; plan: Plan | null } {
  let s: Partial<CoachState> | null = null;
  try { s = getService("coach")?.getState() ?? null; } catch { s = null; }
  if (!s) s = readJson<Partial<CoachState>>(STORAGE_KEYS.coach);
  return { profile: s?.profile ?? null, plan: s?.plan ?? null };
}

/** Today as YYYY-MM-DD in Singapore (the coach's time zone). */
export function todaySg(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}
