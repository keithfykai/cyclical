// A planned session as a Garmin workout: the steps a watch or Edge follows, with targets the device
// already knows how to read. Rides use % of FTP (from the coach's steps, as for Zwift), so the
// device turns them into watts with your own FTP. Runs, and outdoor rides without exact steps, use
// heart-rate zones 1-5, so the device uses your own zones. Pure: the file itself is written by
// services/garmin/workoutFit.ts with Garmin's FIT SDK.
//
// Garmin's Personal API is read-only, and sending workouts straight to Garmin Connect needs
// Garmin's partner-only Training API, so this makes a .fit file you copy onto the device.
import type { PlanSession } from "./coach.ts";
import { rideSteps, type RideStep } from "./zwift.ts";

export type GarminTarget =
  | { type: "power"; low: number; high: number } // % of FTP
  | { type: "hr"; zone: 1 | 2 | 3 | 4 | 5 }
  | { type: "open" };

export type GarminIntensity = "warmup" | "active" | "recovery" | "cooldown";

/** One step. A step with `repeat` goes back to step `from` (0-based) until it's been done `repeat` times. */
export type GarminStep =
  | { kind: "step"; name: string; seconds?: number; meters?: number; target: GarminTarget; intensity: GarminIntensity }
  | { kind: "repeat"; from: number; repeat: number };

export interface GarminWorkout {
  name: string;
  sport: "cycling" | "running";
  subSport: "generic" | "indoorCycling" | "treadmill";
  steps: GarminStep[];
  /** Exact: from the coach's own steps. Otherwise made from the session's effort and length. */
  exact: boolean;
  /** For a brick, only its ride leg goes in the file. */
  leg?: "ride";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Garmin devices show short names: the title, cut to fit, and the date. */
export function garminName(s: PlanSession): string {
  const [, m, d] = s.date.split("-").map(Number);
  const title = s.title.normalize("NFKD").replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 22).trim();
  return `${title || "Workout"} ${d} ${MONTHS[m - 1]}`;
}

const secs = (min: number) => Math.round(min * 60);
const band = (p: number) => ({ type: "power" as const, low: Math.max(1, p - 3), high: p + 3 });

/** The coach's ride steps (in % of FTP) as Garmin steps. Garmin has no ramps, so a ramp becomes its range. */
export function powerSteps(steps: readonly RideStep[]): GarminStep[] {
  const out: GarminStep[] = [];
  steps.forEach((x, i) => {
    const rpm = x.cadence ? ` · ${x.cadence} rpm` : "";
    if (x.power_to !== undefined) {
      const first = i === 0, last = i === steps.length - 1 && steps.length > 1;
      out.push({
        kind: "step", name: `${first ? "Warm up" : last ? "Cool down" : "Ramp"}${rpm}`, seconds: secs(x.minutes),
        target: { type: "power", low: Math.min(x.power, x.power_to), high: Math.max(x.power, x.power_to) },
        intensity: first ? "warmup" : last ? "cooldown" : "active",
      });
      return;
    }
    const from = out.length;
    out.push({ kind: "step", name: `${x.power >= 76 ? "Work" : "Steady"}${rpm}`, seconds: secs(x.minutes), target: band(x.power), intensity: "active" });
    if (x.repeat && x.repeat > 1) {
      if (x.rest_minutes) out.push({ kind: "step", name: "Easy", seconds: secs(x.rest_minutes), target: band(x.rest_power ?? 55), intensity: "recovery" });
      out.push({ kind: "repeat", from, repeat: x.repeat });
    }
  });
  return out;
}

/** Minutes, from the session's time or, failing that, its distance at an easy pace. */
function minutesOf(s: PlanSession, sport: "cycling" | "running"): number {
  if (s.duration_min) return s.duration_min;
  const km = sport === "running" ? s.run_km ?? s.distance_km : s.ride_km ?? s.distance_km;
  return km ? Math.round(km * (sport === "running" ? 6 : 60 / 28)) : 0;
}

/** Heart-rate steps made from the session's effort: easy sessions are one step, harder ones get a warm-up, sets and a cool-down. */
export function zoneSteps(s: PlanSession, sport: "cycling" | "running"): GarminStep[] | null {
  const total = minutesOf(s, sport);
  if (total < 10) return null;
  const km = sport === "running" ? (s.sport === "run" ? s.distance_km : undefined) : undefined;
  const one = (name: string, zone: 1 | 2 | 3): GarminStep[] => [
    km && !s.duration_min
      ? { kind: "step", name, meters: Math.round(km * 1000), target: { type: "hr", zone }, intensity: "active" }
      : { kind: "step", name, seconds: secs(total), target: { type: "hr", zone }, intensity: "active" },
  ];
  const sets = (on: number, off: number, zone: 3 | 4 | 5, label: string): GarminStep[] => {
    const warm = total >= 40 ? 10 : 5, cool = 5, main = total - warm - cool;
    const n = Math.floor(main / (on + off));
    const body: GarminStep[] = n >= 2
      ? [
          { kind: "step", name: label, seconds: secs(on), target: { type: "hr", zone }, intensity: "active" },
          { kind: "step", name: "Easy", seconds: secs(off), target: { type: "hr", zone: 1 }, intensity: "recovery" },
          { kind: "repeat", from: 1, repeat: n },
          ...(main - n * (on + off) >= 1 ? [{ kind: "step", name: "Easy", seconds: secs(main - n * (on + off)), target: { type: "hr", zone: 2 }, intensity: "active" } as GarminStep] : []),
        ]
      : [{ kind: "step", name: label, seconds: secs(main), target: { type: "hr", zone }, intensity: "active" }];
    return [
      { kind: "step", name: "Warm up", seconds: secs(warm), target: { type: "hr", zone: 1 }, intensity: "warmup" },
      ...body,
      { kind: "step", name: "Cool down", seconds: secs(cool), target: { type: "hr", zone: 1 }, intensity: "cooldown" },
    ];
  };
  switch (s.intensity) {
    case "recovery": return one("Recovery, zone 1", 1);
    case "steady": return one("Steady, zone 3", 3);
    case "tempo": return total >= 25 ? sets(10, 3, 3, "Tempo, zone 3") : one("Steady, zone 3", 3);
    case "race_pace": return total >= 25 ? sets(12, 2, 4, "Race pace, zone 4") : one("Steady, zone 3", 3);
    case "intervals": return total >= 20 ? sets(sport === "running" ? 3 : 4, sport === "running" ? 2 : 3, 5, "Hard, zone 5") : one("Steady, zone 3", 3);
    default: return one("Easy, zone 2", 2);
  }
}

/** The session as a Garmin workout, or null for sessions a Garmin workout can't describe (swims, strength, rest). */
export function garminWorkout(s: PlanSession): GarminWorkout | null {
  const name = garminName(s);
  if (s.sport === "ride" || s.sport === "brick") {
    const leg = s.sport === "brick" ? ("ride" as const) : undefined;
    const subSport = s.indoor_ride ? ("indoorCycling" as const) : ("generic" as const);
    // Exact steps, or an indoor ride's made-up ones, are in power; an outdoor ride without steps goes by heart rate.
    const r = s.steps?.length ? { steps: s.steps, exact: true } : s.indoor_ride ? rideSteps(s) : null;
    if (r) return { name, sport: "cycling", subSport, steps: powerSteps(r.steps), exact: r.exact, leg };
    const z = zoneSteps(s, "cycling");
    return z ? { name, sport: "cycling", subSport, steps: z, exact: false, leg } : null;
  }
  if (s.sport === "run") {
    const z = zoneSteps(s, "running");
    return z ? { name, sport: "running", subSport: s.indoor_run ? "treadmill" : "generic", steps: z, exact: false } : null;
  }
  return null;
}

/** "tempo-run-21-dec.fit" */
export const garminFilename = (w: GarminWorkout): string => `${w.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.fit`;

/** "4 min at 95-105% FTP", "Repeat the last 2 steps 6 times": the steps in words, for the card. */
export function garminStepText(steps: readonly GarminStep[]): string[] {
  return steps.map((x, i) => {
    if (x.kind === "repeat") {
      const n = i - x.from;
      return `Repeat the last ${n === 1 ? "step" : `${n} steps`} ${x.repeat} times in all`;
    }
    const len = x.meters ? `${+(x.meters / 1000).toFixed(1)} km` : x.seconds! < 60 ? `${x.seconds} sec` : `${+(x.seconds! / 60).toFixed(1)} min`;
    const t = x.target.type === "power" ? `${x.target.low}-${x.target.high}% FTP` : x.target.type === "hr" ? `heart rate zone ${x.target.zone}` : "any effort";
    return `${x.name}: ${len}, ${t}`;
  });
}
