import { describe, expect, it } from "vitest";
import {
  countryFlag, countryName, daysToGo, daysToGoLabel, msToSgMidnight, raceCacheFresh, raceCourseFields, raceFields, raceInFilter, raceInWindow, raceKind,
  raceRegion, racesForList, raceWhere, sgDay, updatedLabel,
} from "./races.ts";

const race = (r: Partial<Parameters<typeof raceFields>[0]>) => ({ name: "R", date: "2027-01-10", ...r });

describe("race picker", () => {
  it("filters races by sport", () => {
    const tri = race({ sport: "triathlon" });
    const du = race({ sport: "duathlon" });
    const run = race({ sport: "run" });
    const other = race({ sport: "other" });
    const old = race({}); // older lists had no sport: triathlon
    expect([tri, du, run, other, old].filter((r) => raceInFilter(r, "all"))).toHaveLength(5);
    expect([tri, du, run, other, old].filter((r) => raceInFilter(r, "triathlon"))).toEqual([tri, du, old]);
    expect([tri, du, run, other, old].filter((r) => raceInFilter(r, "run"))).toEqual([run]);
    expect(raceInFilter(race({ sport: "ride" }), "ride")).toBe(true);
    expect(raceInFilter(race({ sport: "swim" }), "ride")).toBe(false);
  });
  it("fills the race type and distance from a picked race", () => {
    expect(raceFields(race({ sport: "triathlon", race_type: "70.3" }))).toEqual({ race_type: "70.3", race_distance_km: "" });
    expect(raceFields(race({ sport: "triathlon", race_type: "olympic", distance_km: 51.5 }))).toEqual({ race_type: "olympic", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", race_type: "marathon" }))).toEqual({ race_type: "marathon", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", race_type: "ultra", distance_km: 100 }))).toEqual({ race_type: "ultra", race_distance_km: 100 });
    expect(raceFields(race({ sport: "run", distance_km: 21.1 }))).toEqual({ race_type: "half_marathon", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", race_type: "marathon", distance_km: 42.195 }))).toEqual({ race_type: "marathon", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", race_type: "10k", distance_km: 10.5 }))).toEqual({ race_type: "10k", race_distance_km: 10.5 });
    expect(raceFields(race({ sport: "ride", race_type: "ride", distance_km: null }))).toEqual({ race_type: "ride", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", distance_km: 56 }))).toEqual({ race_type: "ultra", race_distance_km: 56 });
    expect(raceFields(race({ sport: "run", distance_km: 15 }))).toEqual({ race_type: "", race_distance_km: "" });
    expect(raceFields(race({ sport: "run" }))).toEqual({ race_type: "", race_distance_km: "" });
    expect(raceFields(race({ sport: "ride", distance_km: 160 }))).toEqual({ race_type: "ride", race_distance_km: 160 });
    expect(raceFields(race({ sport: "swim" }))).toEqual({ race_type: "swim", race_distance_km: "" });
    expect(raceFields(race({ sport: "duathlon" }))).toEqual({ race_type: "", race_distance_km: "" });
    expect(raceFields(race({ sport: "run", race_type: "trail", distance_km: 9999 }))).toEqual({ race_type: "", race_distance_km: "" });
  });
});

describe("raceCourseFields", () => {
  it("fills course notes and bike climbing from the race list", () => {
    expect(raceCourseFields({ name: "IRONMAN Japan", date: "2027-09-12", country: "JP", course_notes: " Hilly bike ", bike_elevation_m: 2100.4 })).toEqual({ race_course: "Hilly bike", race_bike_elevation_m: 2100 });
    expect(raceCourseFields({ name: "X", date: "2027-01-01" })).toEqual({ race_course: "", race_bike_elevation_m: "" });
    expect(raceCourseFields({ name: "X", date: "2027-01-01", bike_elevation_m: 9000 })).toEqual({ race_course: "", race_bike_elevation_m: "" });
  });
});

describe("upcoming races list", () => {
  const hokkaido = race({ name: "IRONMAN Japan South Hokkaido", date: "2027-09-12", sport: "triathlon", race_type: "ironman", location: "Hokuto, Hokkaido", country: "JP" });
  const sgRun = race({ name: "Sundown Marathon", date: "2027-05-30", sport: "run", race_type: "marathon", distance_km: 42.195, location: "Singapore", country: "SG" });
  const sgOld = race({ name: "Old list race", date: "2027-01-05", sport: "triathlon", location: "Sentosa, Singapore" });
  const bintan = race({ name: "IRONMAN 70.3 Bintan", date: "2027-08-15", sport: "triathlon", race_type: "70.3", location: "Bintan, Indonesia" });
  const passed = race({ name: "Passed", date: "2026-12-15", country: "SG" });
  const far = race({ name: "Far", date: "2027-12-17", country: "AU" });
  const all = [hokkaido, sgRun, sgOld, bintan, passed, far];
  const today = "2026-12-16";

  it("tells Singapore and international races apart", () => {
    expect(raceRegion(hokkaido)).toBe("intl");
    expect(raceRegion(sgRun)).toBe("sg");
    expect(raceRegion(sgOld)).toBe("sg"); // no country: from the location
    expect(raceRegion(bintan)).toBe("intl");
    expect(raceRegion(race({ country: "sg" }))).toBe("sg");
  });

  it("filters by region, sport, search and the one-year window, nearest first", () => {
    const names = (o: Parameters<typeof racesForList>[1]) => racesForList(all, o).map((r) => r.name);
    expect(names({ region: "all", sport: "all", today })).toEqual(["Old list race", "Sundown Marathon", "IRONMAN 70.3 Bintan", "IRONMAN Japan South Hokkaido"]);
    expect(names({ region: "sg", sport: "all", today })).toEqual(["Old list race", "Sundown Marathon"]);
    expect(names({ region: "intl", sport: "triathlon", today })).toEqual(["IRONMAN 70.3 Bintan", "IRONMAN Japan South Hokkaido"]);
    expect(names({ region: "intl", sport: "run", today })).toEqual([]);
    expect(names({ region: "all", sport: "all", query: "japan", today })).toEqual(["IRONMAN Japan South Hokkaido"]);
    expect(names({ region: "all", sport: "all", query: "hokkaido ironman", today })).toEqual(["IRONMAN Japan South Hokkaido"]);
  });

  it("keeps races from today up to 365 days ahead", () => {
    expect(raceInWindow(race({ date: today }), today)).toBe(true);
    expect(raceInWindow(race({ date: "2027-12-16" }), today)).toBe(true);
    expect(raceInWindow(far, today)).toBe(false);
    expect(raceInWindow(passed, today)).toBe(false);
    expect(raceInWindow(race({ date: "soon" }), today)).toBe(false);
  });

  it("counts the days to go", () => {
    expect(daysToGo("2027-09-12", today)).toBe(270);
    expect(daysToGo("2026-12-16", today)).toBe(0);
    expect(daysToGoLabel(0)).toBe("Today");
    expect(daysToGoLabel(1)).toBe("Tomorrow");
    expect(daysToGoLabel(270)).toBe("270 days to go");
  });

  it("shows where and what", () => {
    expect(countryName("jp")).toBe("Japan");
    expect(countryName("")).toBe("");
    expect(countryFlag("JP")).toBe("\u{1F1EF}\u{1F1F5}");
    expect(countryFlag("")).toBe("");
    expect(raceWhere(hokkaido)).toBe("Hokuto, Hokkaido, Japan");
    expect(raceWhere(sgRun)).toBe("Singapore");
    expect(raceWhere(race({ country: "MY" }))).toBe("Malaysia");
    expect(raceKind(hokkaido)).toBe("IRONMAN (full)");
    expect(raceKind(sgRun)).toBe("Marathon");
    expect(raceKind(race({ sport: "ride", race_type: "ride", distance_km: 160 }))).toBe("Cycling event · 160 km");
    expect(raceKind(race({ sport: "duathlon" }))).toBe("Duathlon");
  });

  it("uses the Singapore date for the cache and midnight", () => {
    const noonSG = Date.parse("2026-12-16T04:00:00Z");
    expect(sgDay(noonSG)).toBe("2026-12-16");
    expect(sgDay(Date.parse("2026-12-16T16:00:00Z"))).toBe("2026-12-17");
    expect(msToSgMidnight(noonSG)).toBe(12 * 3_600_000);
    expect(msToSgMidnight(Date.parse("2026-12-16T16:00:00Z"))).toBe(86_400_000);
    expect(raceCacheFresh(noonSG, "2026-12-16", noonSG + 30 * 60_000)).toBe(true);
    expect(raceCacheFresh(noonSG, "2026-12-16", noonSG + 61 * 60_000)).toBe(false); // an hour passed
    const lateSG = Date.parse("2026-12-16T15:50:00Z"); // 23:50
    expect(raceCacheFresh(lateSG, "2026-12-16", lateSG + 15 * 60_000)).toBe(false); // midnight passed
    expect(raceCacheFresh(0, "", noonSG)).toBe(false);
  });

  it("labels the refresh time in Singapore", () => {
    expect(updatedLabel("2026-12-15T16:00:00.000Z")).toMatch(/^16 Dec,? 12:00\s?am SGT$/i);
    expect(updatedLabel(undefined)).toBe("");
    expect(updatedLabel("nope")).toBe("");
  });
});
