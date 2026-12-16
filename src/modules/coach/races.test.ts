import { describe, expect, it } from "vitest";
import { raceCourseFields, raceFields, raceInFilter } from "./races.ts";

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
