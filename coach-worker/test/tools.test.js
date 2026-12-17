import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS, TOOL_NAMES, RACE_TYPES } from "../src/tools.js";

const profile = TOOLS.find((t) => t.function.name === "save_athlete_profile").function.parameters.properties;

test("the profile tool takes every race type in the contract", () => {
  assert.deepEqual(profile.race_type.enum, ["sprint", "olympic", "70.3", "ironman", "5k", "10k", "half_marathon", "marathon", "ultra", "ride", "swim", "none"]);
  assert.equal(RACE_TYPES, profile.race_type.enum);
});

test("race_distance_km is a bounded number", () => {
  assert.equal(profile.race_distance_km.type, "number");
  assert.equal(profile.race_distance_km.minimum, 0.4);
  assert.equal(profile.race_distance_km.maximum, 400);
  assert.match(profile.race_distance_km.description, /ultra, cycling and swim events/);
});

test("experience keeps first_triathlon, meaning first race of this kind", () => {
  assert.deepEqual(profile.experience.enum, ["first_triathlon", "some_races", "experienced"]);
  assert.match(profile.experience.description, /first_triathlon: first race of this kind/);
});

test("tool names are unchanged", () => {
  assert.deepEqual([...TOOL_NAMES].sort(), ["find_facilities", "get_app_context", "get_athlete_profile", "get_live_route_status", "get_weather_outlook", "propose_reroute", "save_athlete_profile", "save_season_plan", "save_week_plan", "set_session_done", "update_plan_sessions"]);
});

test("save_season_plan takes phases, week targets and milestones", () => {
  const t = TOOLS.find((x) => x.function.name === "save_season_plan").function.parameters;
  assert.deepEqual(t.required, ["title", "phases"]);
  assert.deepEqual(t.properties.phases.items.properties.phase.enum, ["base", "build", "peak", "taper", "race_week"]);
  assert.ok(t.properties.weeks.items.properties.recovery);
  assert.ok(t.properties.milestones.items.properties.kind.enum.includes("test"));
  assert.ok(TOOL_NAMES.has("save_season_plan"));
});

test("the profile tool takes course facts and bike climbing", () => {
  assert.equal(profile.race_course.type, "string");
  assert.equal(profile.race_bike_elevation_m.maximum, 5000);
});

test("rides go up to 200 km", () => {
  const s = TOOLS.find((x) => x.function.name === "save_week_plan").function.parameters.properties.sessions.items.properties;
  assert.match(s.distance_km.description, /200 km/);
});

test("the system prompt spells out weekdays in Singapore time", async () => {
  const { buildSystemPrompt } = await import("../src/prompt.js");
  const text = buildSystemPrompt(new Date("2026-12-17T17:00:00Z")); // already Friday the 18th in Singapore
  assert.match(text, /2026-12-18 Fri, 2026-12-19 Sat, 2026-12-20 Sun/);
  assert.doesNotMatch(text, /2026-12-17 Thu/);
});

test("rides and runs can be indoors, with a preference for each", () => {
  assert.deepEqual(profile.ride_setting.enum, ["outdoor", "indoor", ""]);
  assert.deepEqual(profile.run_setting.enum, ["outdoor", "indoor", ""]);
  const s = TOOLS.find((x) => x.function.name === "update_plan_sessions").function.parameters.properties.sessions.items.properties;
  assert.equal(s.indoor_ride.type, "boolean");
  assert.equal(s.indoor_run.type, "boolean");
});
