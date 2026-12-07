// Live heart rate: the Bluetooth Heart Rate Measurement parser (GATT characteristic 0x2A37),
// heart-rate zones (Garmin's, else profile max HR, else 220 − age) and the coach-approach alerts.
// Pure functions, unit-tested in hr.test.ts.
import type { Methodology, Plan, PlanSession } from "../../lib/coach.ts";
import type { GarminZoneSet } from "../../services/garmin/garminMapper.ts";

// ─── Heart Rate Measurement (Bluetooth SIG, Heart Rate Service 0x180D) ──────

export interface HrMeasurement {
  bpm: number;
  /** true/false when the sensor reports skin contact, null when it doesn't support it. */
  contact: boolean | null;
  /** Cumulative kJ, when present. */
  energyKj?: number;
  /** RR intervals in ms (from 1/1024 s units). */
  rrMs: number[];
}

/**
 * Parse a Heart Rate Measurement value. Flags (byte 0): bit 0 = 16-bit HR (else 8-bit), bit 1 =
 * contact detected, bit 2 = contact supported, bit 3 = energy expended present, bit 4 = RR present.
 */
export function parseHeartRateMeasurement(view: DataView): HrMeasurement | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint8(0);
  let i = 1;
  let bpm: number;
  if (flags & 0x01) {
    if (view.byteLength < 3) return null;
    bpm = view.getUint16(i, true);
    i += 2;
  } else {
    bpm = view.getUint8(i);
    i += 1;
  }
  const contact = flags & 0x04 ? !!(flags & 0x02) : null;
  const out: HrMeasurement = { bpm, contact, rrMs: [] };
  if (flags & 0x08) {
    if (i + 2 <= view.byteLength) out.energyKj = view.getUint16(i, true);
    i += 2;
  }
  if (flags & 0x10) {
    for (; i + 2 <= view.byteLength; i += 2) out.rrMs.push(Math.round((view.getUint16(i, true) / 1024) * 1000));
  }
  return out;
}

// ─── Zones ──────────────────────────────────────────────────────────────────

export interface HrZones {
  /** Lower bound (bpm) of zones 1-5. */
  floors: readonly [number, number, number, number, number];
  maxHr: number;
  source: "garmin" | "profile" | "age";
}

/** Garmin's zone set for the sport (CYCLING for rides, RUNNING for runs), else DEFAULT, else the first. */
export function pickZoneSet(sets: GarminZoneSet[], sport: "ride" | "run" | null): GarminZoneSet | null {
  const want = sport === "ride" ? "CYCLING" : sport === "run" ? "RUNNING" : null;
  return (want && sets.find((s) => s.sport === want)) || sets.find((s) => s.sport === "DEFAULT") || sets[0] || null;
}

/** Zones at 50/60/70/80/90 % of max HR (Garmin's default %max method). */
export function zonesFromMax(maxHr: number, source: HrZones["source"]): HrZones {
  const f = [0.5, 0.6, 0.7, 0.8, 0.9].map((p) => Math.round(maxHr * p)) as [number, number, number, number, number];
  return { floors: f, maxHr: Math.round(maxHr), source };
}

/**
 * The zones to use: Garmin's (from /biometric-service/heartRateZones/v2), else from the coach
 * profile's max HR, else 220 − age (profile age, else Garmin's birth date). Null with none of these.
 */
export function resolveZones(input: {
  garmin: GarminZoneSet[];
  sport: "ride" | "run" | null;
  maxHr?: number | undefined;
  age?: number | undefined;
}): HrZones | null {
  const set = pickZoneSet(input.garmin, input.sport);
  if (set) return { floors: set.floors, maxHr: set.maxHr, source: "garmin" };
  if (input.maxHr && input.maxHr > 100) return zonesFromMax(input.maxHr, "profile");
  if (input.age && input.age > 0) return zonesFromMax(220 - input.age, "age");
  return null;
}

/** 1-5, or 0 below zone 1. */
export function zoneFor(bpm: number, zones: HrZones): number {
  let z = 0;
  zones.floors.forEach((floor, i) => { if (bpm >= floor) z = i + 1; });
  return z;
}

// ─── Today's session and the coach's approach ───────────────────────────────

/** Today's planned session (not rest), or null. */
export function todaysSession(plan: Plan | null | undefined, today: string): PlanSession | null {
  return plan?.sessions?.find((s) => s.date === today && s.sport !== "rest") ?? null;
}

const EASY = /\b(easy|recovery|recover|z(?:one)?\s*[12]\b|aerobic|endurance|base|maf|steady|conversational|rest)/i;
const HARD = /\b(interval|tempo|threshold|vo2|race|hard|sprint|z(?:one)?\s*[345]\b|fartlek|hill repeats?)/i;

/**
 * Is today an easy day? true for a session marked easy/recovery/Z2 (or a rest day); false for a
 * hard one; null when there's no plan for today or the intensity is unclear.
 */
export function isEasyDay(plan: Plan | null | undefined, today: string): boolean | null {
  const all = plan?.sessions?.filter((s) => s.date === today) ?? [];
  if (!all.length) return null;
  if (all.every((s) => s.sport === "rest")) return true;
  const s = todaysSession(plan, today);
  const text = `${s?.intensity ?? ""} ${s?.title ?? ""}`;
  if (HARD.test(text)) return false;
  if (EASY.test(text)) return true;
  return null;
}

export interface HrAlert { level: "warn" | "info" | "ok"; text: string }

/** MAF cap (Maffetone): 180 − age. */
export const mafCap = (age: number) => 180 - age;

/**
 * The alert for the current heart rate under the coach's training approach:
 *  - MAF: warn above 180 − age; ok inside the 10-beat MAF range below it.
 *  - Polarised (and Norwegian): on easy days, warn when drifting into zone 3 or above.
 *  - Other approaches: on easy days, a gentler note in zone 3+.
 *  - Any approach: warn within 3 % of max HR.
 */
export function hrAlert(input: {
  bpm: number;
  zones: HrZones | null;
  methodology?: Methodology | undefined;
  age?: number | undefined;
  easyDay: boolean | null;
}): HrAlert | null {
  const { bpm, zones, methodology, age, easyDay } = input;
  if (!(bpm > 0)) return null;
  if (zones && bpm >= zones.maxHr * 0.97) return { level: "warn", text: `Near your max heart rate (${zones.maxHr} bpm). Ease off.` };
  if (methodology === "maf") {
    if (!age) return { level: "info", text: "Add your age in the coach profile to get your MAF heart-rate cap." };
    const cap = mafCap(age);
    if (bpm > cap) return { level: "warn", text: `Above your MAF cap of ${cap} bpm. Slow down until you're back under it.` };
    if (bpm >= cap - 10) return { level: "ok", text: `In your MAF range (${cap - 10}–${cap} bpm).` };
    return null;
  }
  const zone = zones ? zoneFor(bpm, zones) : 0;
  if (easyDay && zone >= 3) {
    if (methodology === "polarised" || methodology === "norwegian") {
      return { level: "warn", text: `Drifting into zone ${zone} on an easy day. Polarised training keeps easy days in zones 1–2: back off.` };
    }
    return { level: "info", text: `Zone ${zone} on an easy day. Ease back into zone 2 if you can.` };
  }
  return null;
}
