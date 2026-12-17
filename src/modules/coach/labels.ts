// Copy and labels from coach.js (lines 6-50), plus the running, cycling and swim race types.
import type { Experience, Methodology, PlanSport, RaceType, SwimLevel, TimeOfDay, TrainingPhaseName } from "../../lib/index.ts";

export const MAX_ROUNDS = 10; // a season and a week, with room for plan checks
export const KEEP_MESSAGES = 60;
export const KEEP_VIEW = 80;
export const SPORT_EMOJI: Record<PlanSport, string> = { ride: "🚴", run: "🏃", swim: "🏊", brick: "🚴🏃", strength: "🏋️", rest: "😴" };
export const TIME_LABEL: Record<TimeOfDay, string> = { early_morning: "Early morning", morning: "Morning", evening: "Evening", any: "Any time" };
export const TOOL_LABEL: Record<string, string> = {
  get_app_context: "Checking the app…",
  get_athlete_profile: "Reading your profile…",
  save_athlete_profile: "Saving your profile…",
  get_weather_outlook: "Checking the 4-day forecast…",
  find_facilities: "Finding facilities…",
  save_week_plan: "Writing your plan…",
  save_season_plan: "Mapping out your season…",
  update_plan_sessions: "Updating your plan…",
  set_session_done: "Ticking it off…",
  get_live_route_status: "Checking the route ahead…",
  propose_reroute: "Working out a new route…",
};
export const MAX_PHOTOS = 3;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const THUMB = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
export const RACE_LABEL: Record<RaceType, string> = {
  sprint: "Sprint triathlon", olympic: "Olympic triathlon", "70.3": "IRONMAN 70.3 (half)", ironman: "IRONMAN (full)",
  "5k": "5K", "10k": "10K", half_marathon: "Half marathon", marathon: "Marathon", ultra: "Ultra",
  ride: "Cycling event", swim: "Open-water swim",
  none: "No race booked",
};
/** The race type select's groups, in order. */
export const RACE_GROUPS: { label: string; types: RaceType[] }[] = [
  { label: "Triathlon", types: ["sprint", "olympic", "70.3", "ironman"] },
  { label: "Running", types: ["5k", "10k", "half_marathon", "marathon", "ultra"] },
  { label: "Cycling", types: ["ride"] },
  { label: "Swimming", types: ["swim"] },
  { label: "None", types: ["none"] },
];
export const PHASE_LABEL: Record<TrainingPhaseName, string> = { base: "Base phase", build: "Build phase", peak: "Peak phase", taper: "Taper", race_week: "Race week!", done: "Race done" };
export const EXPERIENCE_LABEL: Record<Experience, string> = { first_triathlon: "First race of this kind", some_races: "A few races done", experienced: "Experienced" };
export const SWIM_LABEL: Record<SwimLevel, string> = { beginner: "Beginner", intermediate: "Intermediate", strong: "Strong" };
export const METHOD_LABEL: Record<Methodology, string> = {
  polarised: "Polarised (80/20)",
  classic: "Classic periodisation",
  maf: "Low heart rate (MAF)",
  time_crunched: "Time-crunched",
  norwegian: "Norwegian threshold",
};
export const METHOD_ABOUT: Record<"" | Methodology, string> = {
  "": "The coach uses classic periodisation unless you pick an approach.",
  polarised: "About 80% easy and 20% genuinely hard intervals, with little in between. Based on Stephen Seiler’s research.",
  classic: "Base, build, peak and taper phases, three weeks up and one easier. As in Joe Friel’s Triathlete’s Training Bible.",
  maf: "Most training under a heart-rate cap of 180 minus your age, building a big aerobic base. After Phil Maffetone. Add your age below.",
  time_crunched: "For about 6–8 hours a week: fewer, harder sessions with sweet-spot and threshold work. After Chris Carmichael.",
  norwegian: "Lots of easy volume plus 2–3 controlled sessions just under threshold. Inspired by Olav Aleksander Bu’s coaching, scaled for age-groupers.",
};
export const CHIPS = [
  "Plan my training week",
  "Tomorrow looks wet. Adjust my plan",
  "I'm tired today",
  "I missed yesterday's session",
];

/** Whole sentences that fit in max characters (or the first max characters with an ellipsis). */
export function firstSentences(text: string, max: number): string {
  const t = String(text).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 40 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1).trimEnd()}…`;
}

/** "Mon, 8 Dec" style date in Singapore for a YYYY-MM-DD. */
export const sgDate = (d: string, opts: Intl.DateTimeFormatOptions): string =>
  new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", ...opts });
export const shortDay = (d: string): string => sgDate(d, { weekday: "short", day: "numeric", month: "short" });
export const raceDay = (d: string): string => sgDate(d, { day: "numeric", month: "short", year: "numeric" });
