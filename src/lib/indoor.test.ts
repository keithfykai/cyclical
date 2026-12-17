// Indoor and outdoor sessions: the two profile preferences and what they do to a plan.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as L from "./index.ts";
import { CoachEngine } from "../modules/coach/coachEngine.ts";
import { sessionAction } from "../modules/home/health.ts";
import { todaySG } from "../modules/coach/appContext.ts";
import { resetAppStore } from "../app/store.ts";

const D = "2026-12-18";
const ride = { date: D, sport: "ride" as const, title: "Ride", distance_km: 40, elevation_m: 200 };
const run = { date: D, sport: "run" as const, title: "Run", distance_km: 10 };
const brick = { date: D, sport: "brick" as const, title: "Brick", ride_km: 30, run_km: 5 };

describe("preferences", () => {
  it("are kept separately for bike and run, and can be cleared", () => {
    const p = L.normalizeProfile({}, { ride_setting: "indoor", run_setting: "outdoor" });
    expect(p).toEqual({ ride_setting: "indoor", run_setting: "outdoor" });
    expect(L.normalizeProfile(p, { ride_setting: "" })).toEqual({ run_setting: "outdoor" });
    expect(L.normalizeProfile(p, { name: "Ann", run_setting: "moon" })).toEqual({ name: "Ann", ...p });
  });

  it("fill in sessions the coach left open, without overriding its explicit choice", () => {
    const plan = (p: L.Profile, sessions: unknown[]) => L.normalizePlan({ sessions: L.withSettings(sessions, p) }).plan.sessions;
    const [a, b, c] = plan({ ride_setting: "indoor" }, [ride, run, brick]);
    expect(a).toMatchObject({ indoor_ride: true });
    expect(a).not.toHaveProperty("elevation_m"); // no climbing on a trainer
    expect(b).not.toHaveProperty("indoor_run");
    expect([c.indoor_ride, c.indoor_run]).toEqual([true, undefined]);
    expect(plan({ ride_setting: "indoor" }, [{ ...ride, indoor_ride: false }])[0]).toEqual(ride);
    expect(plan({ ride_setting: "outdoor" }, [{ ...ride, indoor_ride: true }])[0].indoor_ride).toBe(true); // a storm day
    expect(plan({}, [ride, run])).toEqual([ride, run]);
  });
});

describe("indoor sessions", () => {
  it("offer a gym instead of a route", () => {
    const labels = (s: object, trainer = false) => L.sessionActions(s, trainer).map((a) => a.label);
    expect(labels({ ...ride, indoor_ride: true })).toEqual(["Find a gym"]);
    expect(labels({ ...ride, indoor_ride: true }, true)).toEqual([]);
    expect(labels({ ...run, indoor_run: true }, true)).toEqual(["Find a gym"]);
    expect(labels({ ...brick, indoor_ride: true }, true)).toEqual(["Build run leg"]);
    expect(labels({ ...brick, indoor_run: true })).toEqual(["Build ride leg", "Find a gym"]);
    expect(labels({ ...brick, indoor_ride: true, indoor_run: true })).toEqual(["Find a gym"]);
    expect(labels(ride)).toEqual(["Build this route"]);
  });

  it("do the same on the Today card", () => {
    const none = () => null;
    expect(sessionAction({ ...ride, indoor_ride: true }, none)).toEqual({ kind: "gyms" });
    expect(sessionAction({ ...ride, indoor_ride: true }, none, true)).toBeNull();
    expect(sessionAction({ ...brick, indoor_ride: true }, none)).toMatchObject({ mode: "run", km: 5 });
    expect(sessionAction({ ...brick, indoor_run: true }, none)).toMatchObject({ mode: "ride", km: 30 });
  });

  it("are labelled, and moving one inside is a real change", () => {
    expect([ride, { ...ride, indoor_ride: true }, { ...brick, indoor_run: true }].map(L.settingLabel)).toEqual(["", "Indoor", "Run indoors"]);
    expect(L.sameTraining(ride, { ...ride, indoor_ride: true })).toBe(false);
    expect(L.coachContext(null, { sessions: [{ ...run, indoor_run: true }] }, D).current_plan?.sessions[0]).toMatchObject({ indoor_run: true });
  });
});

describe("changing the preference with a saved plan", () => {
  beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} }));
  afterEach(() => { vi.unstubAllGlobals(); resetAppStore(); });
  it("offers to update the plan, and asks the coach for both sports", () => {
    const e = new CoachEngine("https://coach.test/chat");
    e.saveProfile({ ride_setting: "indoor" });
    expect(e.settingChanged).toBe(false); // no plan to update
    e.s.plan = { title: "W", sessions: [{ ...ride, date: todaySG() }] };
    e.saveProfile({ name: "Ann" });
    expect(e.settingChanged).toBe(false);
    e.saveProfile({ ride_setting: "outdoor", run_setting: "indoor" });
    e.saveProfile({ name: "Bo" });
    expect(e.settingChanged).toBe(true);
    const ask = vi.spyOn(e, "ask").mockImplementation(() => {});
    e.applySettings();
    expect(ask.mock.calls[0][0]).toContain("my rides outdoors and my runs indoors");
    expect(e.settingChanged).toBe(false);
  });

  it("saves from the buttons at once without resetting the profile form", () => {
    const e = new CoachEngine("https://coach.test/chat");
    e.tab = "profile";
    const form = e.profileKey;
    e.setSettings({ ride_setting: "indoor" });
    e.setSettings({ run_setting: "outdoor", indoor_trainer: true });
    expect(e.s.profile).toEqual({ ride_setting: "indoor", run_setting: "outdoor", indoor_trainer: true });
    e.setSettings({ ride_setting: "" });
    expect(e.s.profile).not.toHaveProperty("ride_setting");
    expect([e.tab, e.profileKey]).toEqual(["profile", form]);
    e.saveProfile({ name: "Ann" }); // the form no longer sends them, so it must keep them
    expect(e.s.profile).toMatchObject({ name: "Ann", run_setting: "outdoor", indoor_trainer: true });
  });
});
