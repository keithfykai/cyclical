import { describe, expect, it } from "vitest";
import { hrAlert, isEasyDay, mafCap, parseHeartRateMeasurement, pickZoneSet, resolveZones, zoneFor, zonesFromMax } from "./hr.ts";
import type { Plan } from "../../lib/coach.ts";

const dv = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);

describe("parseHeartRateMeasurement", () => {
  it("reads an 8-bit value", () => {
    expect(parseHeartRateMeasurement(dv([0x00, 72]))).toEqual({ bpm: 72, contact: null, rrMs: [] });
  });
  it("reads a 16-bit little-endian value", () => {
    expect(parseHeartRateMeasurement(dv([0x01, 0x2c, 0x01]))?.bpm).toBe(300);
    expect(parseHeartRateMeasurement(dv([0x01, 150, 0]))?.bpm).toBe(150);
  });
  it("reads contact, energy and RR intervals", () => {
    // flags: contact supported+detected (0x06), energy (0x08), RR (0x10); HR 8-bit 140; energy 513 kJ; RR 1024 and 512 (1/1024 s)
    const m = parseHeartRateMeasurement(dv([0x1e, 140, 0x01, 0x02, 0x00, 0x04, 0x00, 0x02]));
    expect(m).toEqual({ bpm: 140, contact: true, energyKj: 513, rrMs: [1000, 500] });
    expect(parseHeartRateMeasurement(dv([0x04, 90]))?.contact).toBe(false);
  });
  it("rejects truncated packets", () => {
    expect(parseHeartRateMeasurement(dv([0x00]))).toBeNull();
    expect(parseHeartRateMeasurement(dv([0x01, 0x10]))).toBeNull();
  });
});

describe("zones", () => {
  const garmin = [
    { sport: "DEFAULT", floors: [95, 114, 133, 152, 171] as [number, number, number, number, number], maxHr: 190 },
    { sport: "CYCLING", floors: [90, 110, 130, 150, 165] as [number, number, number, number, number], maxHr: 182 },
  ];
  it("prefers the sport's Garmin zones, then DEFAULT", () => {
    expect(pickZoneSet(garmin, "ride")?.sport).toBe("CYCLING");
    expect(pickZoneSet(garmin, "run")?.sport).toBe("DEFAULT");
    expect(pickZoneSet([], "run")).toBeNull();
  });
  it("falls back to profile max HR, then 220 − age", () => {
    expect(resolveZones({ garmin, sport: "run" })?.source).toBe("garmin");
    expect(resolveZones({ garmin: [], sport: "run", maxHr: 200, age: 40 })).toEqual({ floors: [100, 120, 140, 160, 180], maxHr: 200, source: "profile" });
    expect(resolveZones({ garmin: [], sport: "run", age: 40 })).toEqual({ floors: [90, 108, 126, 144, 162], maxHr: 180, source: "age" });
    expect(resolveZones({ garmin: [], sport: null })).toBeNull();
  });
  it("finds the zone for a heart rate", () => {
    const z = zonesFromMax(200, "profile");
    expect(zoneFor(80, z)).toBe(0);
    expect(zoneFor(100, z)).toBe(1);
    expect(zoneFor(139, z)).toBe(2);
    expect(zoneFor(140, z)).toBe(3);
    expect(zoneFor(185, z)).toBe(5);
  });
});

describe("easy days and alerts", () => {
  const plan = (intensity: string, sport: Plan["sessions"][number]["sport"] = "run"): Plan => ({
    title: "Week", sessions: [{ date: "2026-12-07", sport, title: "Session", intensity }],
  });
  it("detects easy and hard days", () => {
    expect(isEasyDay(plan("easy Z2"), "2026-12-07")).toBe(true);
    expect(isEasyDay(plan("recovery"), "2026-12-07")).toBe(true);
    expect(isEasyDay(plan("threshold intervals"), "2026-12-07")).toBe(false);
    expect(isEasyDay(plan("", "rest"), "2026-12-07")).toBe(true);
    expect(isEasyDay(plan("easy"), "2026-12-08")).toBeNull();
    expect(isEasyDay(null, "2026-12-07")).toBeNull();
  });

  const zones = zonesFromMax(190, "age"); // floors 95, 114, 133, 152, 171
  it("MAF: cap at 180 − age", () => {
    expect(mafCap(40)).toBe(140);
    expect(hrAlert({ bpm: 145, zones, methodology: "maf", age: 40, easyDay: null })?.level).toBe("warn");
    expect(hrAlert({ bpm: 145, zones, methodology: "maf", age: 40, easyDay: null })?.text).toMatch(/MAF cap of 140/);
    expect(hrAlert({ bpm: 135, zones, methodology: "maf", age: 40, easyDay: null })?.level).toBe("ok");
    expect(hrAlert({ bpm: 110, zones, methodology: "maf", age: 40, easyDay: null })).toBeNull();
    expect(hrAlert({ bpm: 110, zones, methodology: "maf", easyDay: null })?.level).toBe("info");
  });
  it("polarised: warn in zone 3+ on easy days only", () => {
    expect(hrAlert({ bpm: 140, zones, methodology: "polarised", easyDay: true })).toMatchObject({ level: "warn" });
    expect(hrAlert({ bpm: 125, zones, methodology: "polarised", easyDay: true })).toBeNull();
    expect(hrAlert({ bpm: 160, zones, methodology: "polarised", easyDay: false })).toBeNull();
    expect(hrAlert({ bpm: 160, zones, methodology: "polarised", easyDay: null })).toBeNull();
    expect(hrAlert({ bpm: 140, zones, methodology: "classic", easyDay: true })).toMatchObject({ level: "info" });
  });
  it("warns near max HR whatever the approach", () => {
    expect(hrAlert({ bpm: 186, zones, methodology: "polarised", easyDay: false })?.text).toMatch(/max heart rate/);
  });
});
