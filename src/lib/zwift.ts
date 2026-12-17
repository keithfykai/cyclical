// Indoor rides for Zwift: the ride's steps in % of FTP, a workout from Zwift's own library that
// suits it, and a .zwo file of the exact ride to import. Pure. Zwift has no open API (partners only,
// new requests paused until about spring 2027), so nothing here talks to Zwift.
import type { PlanSession } from "./coach.ts";

/** One step of an indoor ride. Power is % of FTP. */
export interface RideStep {
  minutes: number;
  power: number;
  /** Ramp from `power` to this. */
  power_to?: number;
  /** Do the step this many times, with the rest after each. */
  repeat?: number;
  rest_minutes?: number;
  rest_power?: number;
  cadence?: number;
}

export const MAX_STEPS = 40;

const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
};
const quarter = (n: number) => Math.round(n * 12) / 12; // to 5 seconds

/** Steps from the coach, checked. Undefined when there are none or any step makes no sense. */
export function normalizeSteps(raw: unknown): RideStep[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_STEPS) return undefined;
  const out: RideStep[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const minutes = num(r?.minutes, 0.25, 300), power = num(r?.power, 30, 200);
    if (minutes === undefined || power === undefined) return undefined;
    const s: RideStep = { minutes: quarter(minutes), power: Math.round(power) };
    const to = num(r.power_to, 30, 200), repeat = num(r.repeat, 1, 40), cadence = num(r.cadence, 40, 130);
    if (repeat !== undefined && Math.round(repeat) > 1) {
      s.repeat = Math.round(repeat);
      const rest = num(r.rest_minutes, 0, 60);
      if (rest) { s.rest_minutes = quarter(Math.max(0.25, rest)); s.rest_power = Math.round(num(r.rest_power, 30, 110) ?? 55); }
    } else if (to !== undefined && Math.round(to) !== s.power) s.power_to = Math.round(to);
    if (cadence !== undefined) s.cadence = Math.round(cadence);
    out.push(s);
  }
  // Models sometimes write a cool-down's ramp low to high (or a warm-up's high to low): turn it round.
  const flip = (x: RideStep) => { [x.power, x.power_to] = [x.power_to as number, x.power]; };
  const first = out[0], last = out[out.length - 1];
  if (out.length > 1 && first.power_to !== undefined && first.power_to < first.power) flip(first);
  if (out.length > 1 && last.power_to !== undefined && last.power_to > last.power) flip(last);
  const total = stepsMinutes(out);
  return total >= 5 && total <= 600 ? out : undefined;
}

export const stepsMinutes = (steps: readonly RideStep[]): number =>
  Math.round(steps.reduce((t, s) => t + (s.minutes + (s.rest_minutes || 0)) * (s.repeat || 1), 0));

/** The ride's minutes: for a brick, only its ride leg. */
function rideMinutes(s: PlanSession): number {
  if (s.sport === "brick") return s.ride_km ? Math.round((s.ride_km / 28) * 60) : s.duration_min ? Math.round(s.duration_min * 0.75) : 0;
  return s.duration_min || (s.distance_km ? Math.round((s.distance_km / 28) * 60) : 0);
}

/**
 * The steps of an indoor ride: the coach's own, or (for plans without them) a simple version made
 * from the effort and length. Null when it isn't an indoor ride or its length isn't known.
 */
export function rideSteps(s: PlanSession): { steps: RideStep[]; exact: boolean } | null {
  if ((s.sport !== "ride" && s.sport !== "brick") || !s.indoor_ride) return null;
  if (s.steps && s.steps.length) return { steps: s.steps, exact: true };
  const total = rideMinutes(s);
  if (total < 15) return null;
  const warm = total >= 40 ? 10 : 5, cool = 5, main = total - warm - cool;
  const sets = (on: number, power: number, off: number, rest: number): RideStep[] => {
    const n = Math.floor(main / (on + off));
    if (n < 2) return [{ minutes: main, power }];
    const left = main - n * (on + off);
    return [{ minutes: on, power, repeat: n, rest_minutes: off, rest_power: rest }, ...(left > 0 ? [{ minutes: left, power: 60 }] : [])];
  };
  const body = ((): RideStep[] => {
    switch (s.intensity) {
      case "recovery": return [{ minutes: main, power: 50 }];
      case "steady": return [{ minutes: main, power: 70 }];
      case "tempo": return sets(10, 84, 4, 55);
      case "race_pace": return sets(10, 82, 3, 60);
      case "intervals": return sets(4, 100, 4, 55);
      default: return [{ minutes: main, power: 63 }];
    }
  })();
  const peak = s.intensity === "recovery" ? 50 : 65;
  return { steps: [{ minutes: warm, power: 45, power_to: peak }, ...body, { minutes: cool, power: peak, power_to: 40 }], exact: false };
}

const mins = (m: number) => (m < 1 ? `${Math.round(m * 60)} sec` : `${+m.toFixed(1)} min`);
/** "10 min from 45% to 65%", "4 × 8 min at 92%, 4 min easy at 55%". With FTP, watts follow. */
export function stepText(s: RideStep, ftp?: number): string {
  const p = (n: number) => `${n}%${ftp ? ` (${Math.round((n / 100) * ftp)} W)` : ""}`;
  const t = s.power_to !== undefined ? `${mins(s.minutes)} from ${p(s.power)} to ${p(s.power_to)}` : `${s.repeat ? `${s.repeat} × ` : ""}${mins(s.minutes)} at ${p(s.power)}`;
  return `${t}${s.repeat && s.rest_minutes ? `, ${mins(s.rest_minutes)} easy at ${p(s.rest_power ?? 55)}` : ""}${s.cadence ? ` · ${s.cadence} rpm` : ""}`;
}

// ---------- A workout from Zwift's library ----------

type Kind = "easy" | "steady" | "tempo" | "threshold" | "vo2";
export interface ZwiftWorkout { name: string; minutes: number; kind: Kind; about: string }

/**
 * A small list checked by hand (December 2026) against Zwift's articles on 30-60 minute and
 * time-crunched workouts, and Cyclingnews' beginner's guide for SST (Short) and 2x20. Only add
 * workouts whose name, length and effort are confirmed; leave out the all-out 5/5 ones.
 */
export const ZWIFT_LIBRARY: readonly ZwiftWorkout[] = [
  { name: "Foundation", minutes: 48, kind: "easy", about: "easy riding, nothing above zone 2" },
  { name: "Jon's Mix", minutes: 54, kind: "steady", about: "a few short efforts, then steady endurance" },
  { name: "No Nonsense", minutes: 30, kind: "tempo", about: "3 × 6 min at tempo" },
  { name: "SST (Short)", minutes: 50, kind: "tempo", about: "40 min of sweet spot, switching between 88% and 96% of FTP" },
  { name: "Interval Power Play", minutes: 31, kind: "threshold", about: "short efforts just over FTP" },
  { name: "Micro into Threshold", minutes: 57, kind: "threshold", about: "short hard efforts, then 2 × 7 min at threshold" },
  { name: "2x20min FTP Intervals", minutes: 80, kind: "threshold", about: "2 × 20 min at FTP" },
  { name: "Emily's Short Mix", minutes: 30, kind: "vo2", about: "three rounds of intervals that get harder" },
  { name: "Step By Step", minutes: 40, kind: "vo2", about: "hard efforts of about a minute with short rests" },
  { name: "Microbursts", minutes: 60, kind: "vo2", about: "3 × 10 min of 15 seconds hard, 15 seconds easy" },
];

function kindOf(s: PlanSession): Kind | null {
  if (s.intensity === "recovery") return null; // nothing in the list is easy enough
  // With the coach's steps, go by the hardest power held for at least 4 minutes in total.
  const at = (floor: number) => (s.steps || []).filter((x) => x.power_to === undefined && x.power >= floor).reduce((t, x) => t + x.minutes * (x.repeat || 1), 0) >= 4;
  if (s.steps && s.steps.length) {
    if (at(105)) return "vo2";
    if (at(96)) return "threshold";
    if (at(78)) return "tempo";
    return at(68) ? "steady" : "easy";
  }
  switch (s.intensity) {
    case "tempo": case "race_pace": return "tempo";
    case "intervals": return /vo2/i.test(`${s.title} ${s.details || ""}`) ? "vo2" : "threshold";
    case "steady": return "steady";
    default: return "easy";
  }
}

/** The closest library workout by effort and length, and easy minutes to add after it. Null without a fair match. */
export function matchZwift(s: PlanSession): { workout: ZwiftWorkout; extra: number } | null {
  const r = rideSteps(s), kind = r && kindOf(s);
  if (!r || !kind) return null;
  const total = stepsMinutes(r.steps);
  const room = kind === "easy" || kind === "steady" ? 45 : 30; // how much easy riding can make up the rest
  const fits = ZWIFT_LIBRARY.filter((w) => w.kind === kind && w.minutes <= total * 1.15 + 2 && total - w.minutes <= room)
    .sort((a, b) => Math.abs(a.minutes - total) - Math.abs(b.minutes - total));
  if (!fits.length) return null;
  const extra = total - fits[0].minutes;
  return { workout: fits[0], extra: extra >= 8 ? Math.round(extra / 5) * 5 : 0 };
}

// ---------- The .zwo file ----------

const xml = (t: string) => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Zwift wants unique titles without special characters: letters, digits and spaces, plus the date. */
export function zwoName(s: PlanSession): string {
  const [, m, d] = s.date.split("-").map(Number);
  const title = s.title.normalize("NFKD").replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return `${title || "Indoor ride"} ${d} ${MONTHS[m - 1]}`;
}

/** The ride as a Zwift workout file, or null when it isn't an indoor ride. */
export function zwoFile(s: PlanSession): { filename: string; xml: string } | null {
  const r = rideSteps(s);
  if (!r) return null;
  const f = (n: number) => (n / 100).toFixed(2), sec = (m: number) => Math.round(m * 60);
  const rows = r.steps.flatMap((x, i) => {
    const cad = x.cadence ? ` Cadence="${x.cadence}"` : "";
    if (x.power_to !== undefined) {
      // In all three, PowerLow is where the ramp starts and PowerHigh where it ends, even going down.
      const tag = i === 0 ? "Warmup" : i === r.steps.length - 1 ? "Cooldown" : "Ramp";
      return [`<${tag} Duration="${sec(x.minutes)}" PowerLow="${f(x.power)}" PowerHigh="${f(x.power_to)}"${cad}/>`];
    }
    if (x.repeat && x.rest_minutes) return [`<IntervalsT Repeat="${x.repeat}" OnDuration="${sec(x.minutes)}" OffDuration="${sec(x.rest_minutes)}" OnPower="${f(x.power)}" OffPower="${f(x.rest_power ?? 55)}"${cad}/>`];
    return Array.from({ length: x.repeat || 1 }, () => `<SteadyState Duration="${sec(x.minutes)}" Power="${f(x.power)}"${cad}/>`);
  });
  const name = zwoName(s);
  return {
    filename: `${name.toLowerCase().replace(/ /g, "-")}.zwo`,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>Cyclical</author>
  <name>${xml(name)}</name>
  <description>${xml((s.details || "From your Cyclical training plan.").slice(0, 600))}</description>
  <sportType>bike</sportType>
  <tags/>
  <workout>
${rows.map((x) => `    ${x}`).join("\n")}
  </workout>
</workout_file>
`,
  };
}
