// @ts-nocheck -- a verbatim port of the original JavaScript tests, which deliberately pass loose
// inputs (plain arrays, nulls, partial objects) and read nullable results without guards. Only the
// imports changed. The library itself is fully type-checked in strict mode.
// Ported from tests/lib.test.js (node:test) to vitest. Every test and assertion is kept; node's
// strict assert is used so the assertion semantics are unchanged.
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  haversine, resample, buildSegmentIndex, coverage, flagRuns, retraceFraction,
  loopShape, arcShape, polyLength, solveScale, rescale, decodeTerrainRGB, lonLatToTile,
  smooth, elevationGain, scoreRoute, regionFor, areasAlong, isWet, toGPX, offsetPoint,
  buildPointGrid, nearestPoint, trimSpurs, lineLength, weatherEmoji, parsePace, formatPace,
  nearestStops, nextBuses, taxisNear, taxiLevel, walkMinutes,
  rainLevel, rainNear, strikesNear, floodTexts, bailOuts,
  normalizeProfile, normalizePlan, sessionActions, coachText, raceSport, raceDistanceKm, RACE_TYPES,
  authErrorMessage, userDocData, chatDocData, parseChatDoc,
  trainingPhase, planProgress, coachContext,
  mergePlanSessions, setSessionDone, stripImages, METHODOLOGIES, unionFlags,
  trackProgress, samplesAhead, hazardsAhead, detourCandidates, minDistToLine, clearanceFrom, spliceDetour, liveStatusForModel,
} from "./index.ts";

const S = [103.8198, 1.3521];

test("haversine: 0.01 deg of latitude is about 1.1 km", () => {
  const d = haversine([103.8, 1.35], [103.8, 1.36]);
  assert.ok(Math.abs(d - 1112) < 5, d);
});

test("resample keeps both ends and spaces points evenly", () => {
  const line = [S, offsetPoint(S, 90, 1000)];
  const s = resample(line, 100);
  assert.equal(s.length, 11);
  assert.ok(Math.abs(s.at(-1).d - 1000) < 2);
  assert.ok(Math.abs(haversine(s[3].p, s[4].p) - 100) < 1);
});

test("coverage: points on a path count, points 40 m away do not", () => {
  const path = [S, offsetPoint(S, 90, 500)];
  const idx = buildSegmentIndex([path]);
  const onPath = resample(path, 50);
  assert.equal(coverage(idx, onPath).fraction, 1);
  const parallel = resample([offsetPoint(S, 0, 40), offsetPoint(offsetPoint(S, 0, 40), 90, 500)], 50);
  assert.equal(coverage(idx, parallel).fraction, 0);
  const near = resample([offsetPoint(S, 0, 10), offsetPoint(offsetPoint(S, 0, 10), 90, 500)], 50);
  assert.equal(coverage(idx, near, 15).fraction, 1);
});

test("flagRuns splits a route where it leaves the path", () => {
  const samples = resample([S, offsetPoint(S, 90, 400)], 50);
  const flags = samples.map((_, i) => i < 4);
  const runs = flagRuns(samples, flags);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].properties.on, true);
  assert.equal(runs[1].properties.on, false);
});

test("retraceFraction finds out-and-back spurs but not clean loops", () => {
  const out = offsetPoint(S, 90, 1000);
  const spur = resample([S, out, S], 25);
  assert.ok(retraceFraction(spur) > 0.8);
  const loop = resample([S, ...loopShape(S, 500, 0, 30), S], 25);
  assert.ok(retraceFraction(loop) < 0.1);
});

test("loop shape: waypoints sit on a circle through the start", () => {
  const r = 1000;
  const wps = loopShape(S, r, 45, 4);
  const centre = offsetPoint(S, 45, r);
  for (const w of wps) assert.ok(Math.abs(haversine(w, centre) - r) < 5);
});

test("solveScale hits the target straight-line length for loops and arcs", () => {
  const target = 30000;
  const r = solveScale((x) => polyLength(S, loopShape(S, x, 0, 4), S), target, 1.3);
  assert.ok(Math.abs(polyLength(S, loopShape(S, r, 0, 4), S) * 1.3 - target) < 10);
  const E = offsetPoint(S, 90, 8000);
  const b = solveScale((x) => polyLength(S, arcShape(S, E, x, 3), E), target, 1.3);
  assert.ok(Math.abs(polyLength(S, arcShape(S, E, b, 3), E) * 1.3 - target) < 10);
});

test("rescale moves the scale towards the target and stays bounded", () => {
  assert.ok(rescale(1000, 30000, 36000) < 1000);
  assert.ok(rescale(1000, 30000, 24000) > 1000);
  assert.equal(rescale(1000, 30000, 1), 2000);
  assert.equal(rescale(1000, 30000, 0), 1000);
});

test("terrain-rgb decoding and tile maths", () => {
  assert.equal(decodeTerrainRGB(1, 134, 160), 0);
  assert.ok(Math.abs(decodeTerrainRGB(1, 135, 160) - 25.6) < 1e-9);
  const [x, y] = lonLatToTile(103.8198, 1.3521, 14);
  assert.equal(Math.floor(x), 12916);
  assert.equal(Math.floor(y), 8130);
});

test("elevation gain ignores noise below the threshold", () => {
  const noisy = Array.from({ length: 200 }, (_, i) => 10 + (i % 2 ? 1 : -1));
  assert.equal(elevationGain(smooth(noisy, 5), 3).gain, 0);
  const hill = [0, 10, 20, 30, 20, 10, 0, 15, 30];
  const g = elevationGain(hill, 3);
  assert.equal(g.gain, 60);
  assert.equal(g.loss, 30);
});

test("scoreRoute prefers the right distance, then cycling paths", () => {
  const want = { distance: 30000, gain: 0, pathWeight: 0.6 };
  const good = scoreRoute({ distance: 30500, gain: 50, coverage: 0.5 }, want);
  const long = scoreRoute({ distance: 40000, gain: 50, coverage: 0.9 }, want);
  const roads = scoreRoute({ distance: 30500, gain: 50, coverage: 0.1 }, want);
  assert.ok(good < long);
  assert.ok(good < roads);
});

test("weather helpers", () => {
  assert.equal(regionFor([103.7, 1.34]), "west");
  assert.equal(regionFor([103.95, 1.35]), "east");
  assert.ok(isWet("Thundery Showers"));
  assert.ok(!isWet("Partly Cloudy (Day)"));
  const areas = [
    { name: "A", label_location: { longitude: S[0], latitude: S[1] } },
    { name: "B", label_location: { longitude: offsetPoint(S, 90, 5000)[0], latitude: S[1] } },
  ];
  const samples = resample([S, offsetPoint(S, 90, 5000)], 100);
  assert.deepEqual(areasAlong(samples, areas), ["A", "B"]);
});

test("nearestPoint snaps within range only", () => {
  const pg = buildPointGrid([offsetPoint(S, 0, 150), offsetPoint(S, 0, 900)]);
  assert.ok(haversine(nearestPoint(pg, S, 400), offsetPoint(S, 0, 150)) < 1);
  assert.equal(nearestPoint(pg, offsetPoint(S, 180, 2000), 400), null);
});

test("GPX output is well formed and escaped", () => {
  const gpx = toGPX("A & B <loop>", resample([S, offsetPoint(S, 90, 100)], 50), [1, 2, 3]);
  assert.match(gpx, /<name>A &amp; B &lt;loop&gt;<\/name>/);
  assert.equal((gpx.match(/<trkpt/g) || []).length, 3);
  assert.match(gpx, /<ele>3\.0<\/ele>/);
});

test("trimSpurs removes a U-turn spur but keeps the loop and its ends", () => {
  const A = offsetPoint(S, 90, 1000);          // ride east 1 km
  const tip = offsetPoint(A, 0, 300);          // detour 300 m north and straight back
  const B = offsetPoint(A, 90, 1000);          // continue east
  const withSpur = [S, A, tip, A, B];
  const trimmed = trimSpurs(withSpur);
  const len = lineLength(trimmed);
  assert.ok(Math.abs(len - 2000) < 30, `length ${len}`);
  assert.ok(haversine(trimmed[0], S) < 1 && haversine(trimmed.at(-1), B) < 1);
  const loop = resample([S, ...loopShape(S, 800, 0, 40), S], 20).map((s) => s.p);
  assert.ok(Math.abs(lineLength(trimSpurs(loop)) - lineLength(loop)) < 30);
});

test("arcShape orders waypoints from the start side to the finish side", () => {
  const E = offsetPoint(S, 90, 10000);
  const wps = arcShape(S, E, 3000, 3, 1);
  for (let i = 1; i < wps.length; i++) {
    assert.ok(haversine(wps[i], E) < haversine(wps[i - 1], E), `waypoint ${i} should be nearer the finish`);
  }
  assert.ok(haversine(wps[0], S) < haversine(wps[0], E));
});

test("weatherEmoji covers NEA forecast wording", () => {
  assert.equal(weatherEmoji("Thundery Showers"), "⛈️");
  assert.equal(weatherEmoji("Heavy Thundery Showers with Gusty Winds"), "⛈️");
  assert.equal(weatherEmoji("Showers"), "🌦️");
  assert.equal(weatherEmoji("Light Rain"), "🌦️");
  assert.equal(weatherEmoji("Heavy Rain"), "🌧️");
  assert.equal(weatherEmoji("Partly Cloudy (Day)"), "⛅");
  assert.equal(weatherEmoji("Partly Cloudy (Night)"), "☁️");
  assert.equal(weatherEmoji("Cloudy"), "☁️");
  assert.equal(weatherEmoji("Fair (Day)"), "☀️");
  assert.equal(weatherEmoji("Fair (Night)"), "🌙");
  assert.equal(weatherEmoji("Hazy"), "🌫️");
  assert.equal(weatherEmoji("Windy"), "💨");
});

test("running pace parsing and formatting", () => {
  assert.equal(parsePace("5:30"), 5.5);
  assert.equal(parsePace("6"), 6);
  assert.equal(parsePace(" 4:05 "), 4 + 5 / 60);
  assert.ok(Number.isNaN(parsePace("abc")));
  assert.ok(Number.isNaN(parsePace("0:30")));   // faster than any human
  assert.ok(Number.isNaN(parsePace("5:75")));
  assert.equal(formatPace(5.5), "5:30");
  assert.equal(formatPace(5.999), "6:00");
});

test("nearestStops: within range, nearest first, capped", () => {
  const stops = {
    A: [...offsetPoint(S, 90, 300), "Far", "Rd A"],
    B: [...offsetPoint(S, 0, 100), "Near", "Rd B"],
    C: [...offsetPoint(S, 180, 900), "Too far", "Rd C"],
    D: [...offsetPoint(S, 270, 200), "Mid", "Rd D"],
  };
  const got = nearestStops(stops, S, 500, 2);
  assert.deepEqual(got.map((s) => s.code), ["B", "D"]);
  assert.ok(Math.abs(got[0].d - 100) < 2);
  assert.equal(got[0].road, "Rd B");
  assert.deepEqual(nearestStops(stops, S, 50), []);
});

test("nextBuses: sorted by next arrival, minutes rounded, missing arrivals skipped", () => {
  const svc = (no, a, b, load = "SEA", feature = "WAB") => ({
    no, next: a === null ? null : { duration_ms: a, load, feature }, subsequent: b === null ? null : { duration_ms: b },
  });
  const rows = nextBuses([
    svc("196", 9 * 60000, 21 * 60000, "SDA"),
    svc("14", -30000, 7 * 60000, "LSD", ""),
    svc("2", null, null),
    svc("10", 9 * 60000, null),
  ]);
  assert.deepEqual(rows.map((r) => r.no), ["14", "10", "196"]);
  assert.deepEqual(rows[0].mins, [0, 7]);       // a bus already at the stop reads 0, not negative
  assert.equal(rows[0].load, "Packed");
  assert.equal(rows[0].accessible, false);
  assert.deepEqual(rows[1].mins, [9]);
  assert.equal(rows[2].load, "Standing");
});

test("taxisNear and taxiLevel", () => {
  const taxis = [offsetPoint(S, 0, 200), offsetPoint(S, 90, 800), offsetPoint(S, 180, 1500)];
  const t = taxisNear(taxis, S, 1000);
  assert.equal(t.count, 2);
  assert.ok(Math.abs(t.nearest - 200) < 2);
  assert.deepEqual(taxisNear([], S), { count: 0, nearest: null });
  assert.equal(taxiLevel(0), "None");
  assert.equal(taxiLevel(3), "Few");
  assert.equal(taxiLevel(12), "Good");
  assert.equal(taxiLevel(40), "Plenty");
});

test("walkMinutes: 80 m per minute, at least 1", () => {
  assert.equal(walkMinutes(400), 5);
  assert.equal(walkMinutes(10), 1);
});

test("rainLevel thresholds (mm per 5 min)", () => {
  assert.equal(rainLevel(0), "Dry");
  assert.equal(rainLevel(0.2), "Light");
  assert.equal(rainLevel(1), "Moderate");
  assert.equal(rainLevel(3.4), "Heavy");
});

test("rainNear: nearest station to the first point, wettest within range", () => {
  const st = (id, p) => ({ id, name: id, location: { longitude: p[0], latitude: p[1] } });
  const stations = [st("A", offsetPoint(S, 0, 500)), st("B", offsetPoint(S, 90, 2000)), st("C", offsetPoint(S, 180, 9000))];
  const values = [{ stationId: "A", value: 0 }, { stationId: "B", value: 0.6 }, { stationId: "C", value: 5 }];
  const r = rainNear(stations, values, [S], 3000);
  assert.equal(r.nearest.name, "A");
  assert.equal(r.wettest.name, "B");   // C is wetter but 9 km away
  assert.equal(r.stations, 2);
  assert.equal(r.wet, 1);
  const island = rainNear(stations, values, [], 3000);
  assert.equal(island.nearest, null);
  assert.equal(island.wettest.name, "C");
});

test("strikesNear: string or number coordinates, ground strikes counted, range applied", () => {
  const at = (p, type) => ({ location: { latitude: String(p[1]), longitude: p[0] }, type });
  const readings = [at(offsetPoint(S, 0, 3000), "G"), at(offsetPoint(S, 90, 8000), "C"), at(offsetPoint(S, 90, 20000), "G"), { location: {} }];
  const r = strikesNear(readings, [S], 10000);
  assert.equal(r.total, 2);
  assert.equal(r.ground, 1);
  assert.ok(Math.abs(r.nearest - 3000) < 5);
  assert.deepEqual(strikesNear([], [S]), { total: 0, ground: 0, nearest: null });
  assert.equal(strikesNear(readings, []).total, 3);
});

test("floodTexts falls back to a generic label", () => {
  assert.deepEqual(floodTexts([{ headline: "Flash flood at Bukit Timah Rd" }, { area: { areaDesc: "Jurong" } }, {}]),
    ["Flash flood at Bukit Timah Rd", "Jurong", "Flood alert"]);
});

test("bailOuts: one stop per interval, off-route limit, no repeats, none near the finish", () => {
  const line = [S, offsetPoint(S, 90, 10000)];
  const samples = resample(line, 25);
  const stop = (dAlong, off, code) => { const p = offsetPoint(offsetPoint(S, 90, dAlong), 0, off); return [p[0], p[1], code]; };
  const stops = [
    stop(3100, 50, "A"),   // near 3 km
    stop(2900, 250, "A2"), // also near 3 km but further off the route
    stop(6000, 600, "B"),  // too far off the route
    stop(9500, 20, "C"),   // inside the last km
  ];
  const got = bailOuts(samples, buildPointGrid(stops), { every: 3000, maxOff: 300, skipEnd: 1000 });
  assert.deepEqual(got.map((b) => b.code), ["A"]);
  assert.ok(Math.abs(got[0].d - 3100) < 30, got[0].d);
  assert.ok(Math.abs(got[0].off - 50) < 5);
  assert.deepEqual(bailOuts([], buildPointGrid(stops)), []);
});

test("normalizeProfile merges known fields and cleans values", () => {
  const p = normalizeProfile({ race_type: "70.3", weekly_hours: 8 }, {
    race_date: "2027-06-14", weekly_hours: 99, rest_day: "mon", long_days: ["sat", "Sunday", "funday"], swim_level: "pro", hack: 1,
  });
  assert.deepEqual(p, { race_type: "70.3", weekly_hours: 40, race_date: "2027-06-14", rest_day: "Monday", long_days: ["Saturday", "Sunday"] });
  assert.equal(normalizeProfile(p, { race_date: "" }).race_date, undefined);
  assert.equal(normalizeProfile({}, { race_date: "next June" }).race_date, undefined);
});

test("normalizePlan sorts, drops bad sessions and clamps to the route builder", () => {
  const { plan, warnings } = normalizePlan({
    title: "Base week", week_start: "2026-12-04",
    sessions: [
      { date: "2026-12-06", sport: "ride", title: "Long ride", distance_km: 180, elevation_m: 300 },
      { date: "2026-12-04", sport: "swim", title: "Technique", swim_m: 2000 },
      { date: "2026-12-05", sport: "yoga", title: "Stretch" },
      { date: "2026-12-07", sport: "brick", title: "Brick", ride_km: 40, run_km: 5 },
    ],
  });
  assert.deepEqual(plan.sessions.map((s) => s.date), ["2026-12-04", "2026-12-06", "2026-12-07"]);
  assert.equal(plan.sessions[1].distance_km, 150);
  assert.equal(plan.sessions[2].ride_km, 40);
  assert.equal(warnings.length, 2);
  assert.equal(normalizePlan(null).plan.sessions.length, 0);
  const rest = normalizePlan({ sessions: [{ date: "2026-12-07", sport: "rest", title: "Rest", duration_min: 0 }, { date: "2026-12-08", sport: "run", title: "Run", distance_km: 5, duration_min: 0 }] }).plan.sessions;
  assert.equal(rest[0].duration_min, undefined); // no "5 min" on a rest day
  assert.equal(rest[1].duration_min, undefined);
});

test("sessionActions maps sports to app actions", () => {
  assert.deepEqual(sessionActions({ sport: "ride", distance_km: 80.4, elevation_m: 210 }), [{ action: "route", mode: "ride", km: 80, gain: 210, label: "Build this route" }]);
  assert.equal(sessionActions({ sport: "run", distance_km: 10, elevation_m: 50 })[0].gain, 0);
  assert.deepEqual(sessionActions({ sport: "brick", ride_km: 40, run_km: 5 }).map((a) => `${a.mode}:${a.km}`), ["ride:40", "run:5"]);
  assert.equal(sessionActions({ sport: "swim" })[0].action, "pools");
  assert.equal(sessionActions({ sport: "strength" })[0].action, "gyms");
  assert.deepEqual(sessionActions({ sport: "rest" }), []);
});

test("coachText escapes HTML and renders bold and bullets", () => {
  assert.equal(coachText("Hi <b>x</b>\n**Rest** today\n- one\n- two\nDone"),
    "<p>Hi &lt;b&gt;x&lt;/b&gt;</p><p><b>Rest</b> today</p><ul><li>one</li><li>two</li></ul><p>Done</p>");
});

test("authErrorMessage: friendly text, silence for a closed popup", () => {
  assert.match(authErrorMessage("auth/invalid-credential"), /don’t match/);
  assert.match(authErrorMessage("auth/weak-password"), /6 characters/);
  assert.equal(authErrorMessage("auth/popup-closed-by-user"), null);
  assert.match(authErrorMessage("auth/something-new"), /didn’t work/);
});

test("userDocData keeps only synced fields and never undefined", () => {
  const d = userDocData({ profile: { race_type: "70.3", x: undefined }, plan: undefined, home: { p: [103.9, 1.35], label: "Home" }, extra: 1 });
  assert.deepEqual(d, { profile: { race_type: "70.3" }, plan: null, home: { p: [103.9, 1.35], label: "Home" } });
  assert.deepEqual(userDocData(), { profile: {}, plan: null, home: null });
});

test("chatDocData trims old turns to fit and parseChatDoc reads it back", () => {
  const messages = [], view = [];
  for (let i = 0; i < 50; i++) {
    messages.push({ role: "user", content: "q".repeat(200) }, { role: "assistant", content: "a".repeat(200) });
    view.push({ type: "user", text: "q" }, { type: "coach", text: "a".repeat(200) });
  }
  const data = chatDocData({ messages, view, session: "s1" }, 10000);
  assert.ok(data.length <= 10000);
  const back = parseChatDoc(data);
  assert.equal(back.messages[0].role, "user");
  assert.ok(back.messages.length < messages.length && back.messages.length > 0);
  assert.equal(back.session, "s1");
  assert.deepEqual(parseChatDoc("not json"), { messages: [], view: [], session: "" });
});

test("normalizeProfile: new athlete fields, paces as m:ss, empty strings clear", () => {
  const p = normalizeProfile({}, {
    name: "  Keith ", race_name: "IRONMAN 70.3 Bintan", goal: "Sub 6 hours", experience: "some_races",
    ftp_w: 230, run_threshold_pace: "4:55", swim_css_per_100m: "1:52", max_hr: 300, indoor_trainer: true, injuries: "Left Achilles",
  });
  assert.equal(p.name, "Keith");
  assert.equal(p.run_threshold_pace, "4:55");
  assert.equal(p.swim_css_per_100m, "1:52");
  assert.equal(p.max_hr, 230);
  assert.equal(p.indoor_trainer, true);
  assert.equal(normalizeProfile(p, { run_threshold_pace: "fast" }).run_threshold_pace, "4:55"); // bad input is ignored
  const cleared = normalizeProfile(p, { injuries: "", ftp_w: "", long_days: [] });
  assert.equal(cleared.injuries, undefined);
  assert.equal(cleared.ftp_w, undefined);
  assert.equal(cleared.name, "Keith");
});

test("trainingPhase: weeks to go and phase", () => {
  assert.deepEqual(trainingPhase("2027-06-14", "2026-12-03"), { days: 193, weeks: 27, phase: "base" });
  assert.equal(trainingPhase("2027-06-14", "2027-04-01").phase, "build");
  assert.equal(trainingPhase("2027-06-14", "2027-05-10").phase, "peak");
  assert.equal(trainingPhase("2027-06-14", "2027-06-02").phase, "taper");
  assert.equal(trainingPhase("2027-06-14", "2027-06-10").phase, "race_week");
  assert.equal(trainingPhase("2027-06-14", "2027-06-20").phase, "done");
  assert.equal(trainingPhase(undefined, "2027-06-20"), null);
});

test("planProgress and coachContext describe the plan for the coach", () => {
  const plan = { title: "Base 1", sessions: [
    { date: "2026-12-04", sport: "swim", title: "Swim", done: true },
    { date: "2026-12-05", sport: "ride", title: "Long ride", distance_km: 75 },
    { date: "2026-12-06", sport: "rest", title: "Rest" },
    { date: "2026-12-07", sport: "run", title: "Run", distance_km: 8 },
  ] };
  assert.deepEqual(planProgress(plan), { done: 1, total: 3 });
  const ctx = coachContext({ race_date: "2027-06-14", race_type: "70.3" }, plan, "2026-12-06");
  assert.equal(ctx.race_countdown.phase, "base");
  assert.deepEqual(ctx.current_plan.sessions.map((x) => x.status), ["done", "not done", "today", "upcoming"]);
  assert.equal(ctx.current_plan.sessions[1].distance_km, 75);
  assert.deepEqual(coachContext(null, null, "2026-12-06"), { today: "2026-12-06", profile: null });
  assert.equal(normalizePlan({ sessions: [{ date: "2026-12-04", sport: "swim", title: "S", done: true }] }).plan.sessions[0].done, true);
});

test("mergePlanSessions replaces only the changed days and keeps done ticks", () => {
  const plan = { title: "Base 1", focus: "f", sessions: [
    { date: "2026-12-04", sport: "swim", title: "Swim", done: true },
    { date: "2026-12-05", sport: "run", title: "Intervals", distance_km: 10 },
    { date: "2026-12-06", sport: "ride", title: "Long ride", distance_km: 80 },
  ] };
  const { plan: next, changes } = mergePlanSessions(plan, [
    { date: "2026-12-05", sport: "swim", title: "Easy swim instead", swim_m: 1500 },
    { date: "2026-12-07", sport: "rest", title: "Recover" },
  ]);
  assert.deepEqual(next.sessions.map((x) => `${x.date}:${x.sport}`), ["2026-12-04:swim", "2026-12-05:swim", "2026-12-06:ride", "2026-12-07:rest"]);
  assert.equal(next.sessions[0].done, true);
  assert.equal(next.title, "Base 1");
  assert.deepEqual(changes, [{ date: "2026-12-05", from: "Intervals", to: "Easy swim instead" }, { date: "2026-12-07", from: null, to: "Rest: Recover" }]);
  assert.equal(plan.sessions[1].title, "Intervals"); // the original isn't changed
});

test("setSessionDone ticks the session on a date", () => {
  const plan = { sessions: [{ date: "2026-12-04", sport: "run", title: "Run" }, { date: "2026-12-05", sport: "rest", title: "Rest" }] };
  assert.equal(setSessionDone(plan, "2026-12-04", true).sessions[0].done, true);
  assert.equal(setSessionDone({ sessions: [{ date: "2026-12-04", sport: "run", title: "R", done: true }] }, "2026-12-04", false).sessions[0].done, undefined);
  assert.equal(setSessionDone(plan, "2026-12-05", true), null); // rest days can't be ticked
  assert.equal(setSessionDone(plan, "2027-01-01", true), null);
});

test("stripImages keeps the words and notes the photos", () => {
  const out = stripImages([
    { role: "user", content: [{ type: "text", text: "My long run" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,AA" } }] },
    { role: "assistant", content: "Nice run" },
    { role: "user", content: "Thanks" },
  ]);
  assert.equal(out[0].content, "My long run\n[1 photo shared earlier; see the coach's reply about it]");
  assert.equal(out[1].content, "Nice run");
  assert.equal(out[2].content, "Thanks");
});

// ---------- Live session ----------
const eastLine = (km) => resample([S, offsetPoint(S, 90, km * 1000)], 25);

test("trackProgress: follows the rider forward and ignores bad fixes", () => {
  const s = eastLine(5);
  const a = trackProgress(s, offsetPoint(S, 90, 1000), 0);
  assert.ok(a.onRoute && Math.abs(a.d - 1000) <= 25, JSON.stringify(a));
  const off = trackProgress(s, offsetPoint(offsetPoint(S, 90, 1200), 0, 300), a.idx);
  assert.equal(off.onRoute, false);
  assert.equal(off.idx, a.idx, "progress holds while off route");
  const back = trackProgress(s, offsetPoint(S, 90, 960), a.idx);
  assert.ok(back.idx >= a.idx, "never goes backwards");
});

test("trackProgress: a loop's return leg doesn't jump progress to the start", () => {
  const out = offsetPoint(S, 90, 2000);
  const s = resample([S, out, offsetPoint(S, 0, 30)], 25); // out east and back beside the start
  const nearStart = trackProgress(s, offsetPoint(S, 90, 100), 0);
  assert.ok(nearStart.d < 200);
  const atTurn = trackProgress(s, out, trackProgress(s, offsetPoint(S, 90, 1500), nearStart.idx).idx);
  assert.ok(atTurn.d > 1900, JSON.stringify(atTurn));
});

test("hazardsAhead: lightning means stop, obstacles ahead mean avoid, behind ones are ignored", () => {
  const s = eastLine(8);
  const idx = trackProgress(s, offsetPoint(S, 90, 2000), 0, { ahead: 3000 }).idx;
  const obstacles = [
    { id: "a", p: offsetPoint(S, 90, 3500), label: "Road closed" },
    { id: "b", p: offsetPoint(S, 90, 1000), label: "Behind" },
    { id: "c", p: offsetPoint(offsetPoint(S, 90, 4000), 0, 500), label: "Off route" },
  ];
  const lightning = [{ location: { latitude: S[1] + 0.02, longitude: S[0] }, type: "G" }];
  const h = hazardsAhead({ samples: s, fromIdx: idx, obstacles, lightning });
  assert.deepEqual(h.map((x) => x.id), ["lightning", "obstacle:a"]);
  assert.equal(h[0].severity, "stop");
  assert.ok(Math.abs(h[1].aheadM - 1500) < 50, h[1].aheadM);
  assert.deepEqual(hazardsAhead({ samples: s, fromIdx: idx }), []);
});

test("hazardsAhead: heavy rain near the route ahead, light rain ignored; flood text matched by area", () => {
  const s = eastLine(6);
  const st = (id, p) => ({ id, name: id, location: { longitude: p[0], latitude: p[1] } });
  const rain = {
    stations: [st("S1", offsetPoint(S, 90, 3000)), st("S2", offsetPoint(S, 90, 4000)), st("S3", offsetPoint(S, 0, 9000))],
    values: [{ stationId: "S1", value: 2.4 }, { stationId: "S2", value: 0.4 }, { stationId: "S3", value: 9 }],
  };
  const h = hazardsAhead({ samples: s, rain, floods: ["Flash flood at Bedok North Ave 3", "Flooding in Jurong"], areaNames: ["Bedok", "Tampines"] });
  assert.deepEqual(h.map((x) => x.id), ["rain:S1", "flood:Bedok"]);
  assert.equal(h[0].severity, "caution");
});

test("detourCandidates: via points on both sides of the hazard, rejoining after it", () => {
  const s = eastLine(5);
  const hz = offsetPoint(S, 90, 2000);
  const c = detourCandidates(s, 0, hz, { offsets: [400] });
  assert.equal(c.length, 2);
  for (const x of c) {
    assert.ok(Math.abs(haversine(x.via, hz) - 400) < 5);
    assert.ok(s[x.rejoinIdx].d >= 2550 && s[x.rejoinIdx].d <= 2700, s[x.rejoinIdx].d);
  }
  assert.ok(c[0].via[1] !== c[1].via[1], "one north, one south of an eastbound route");
});

test("spliceDetour and minDistToLine", () => {
  const s = eastLine(2);
  const det = [[1, 1], [2, 2]];
  const out = spliceDetour(det, s, s.length - 2);
  assert.equal(out.length, 4);
  assert.deepEqual(out.slice(0, 2), det);
  assert.ok(minDistToLine(s.map((x) => x.p), offsetPoint(S, 0, 100)) - 100 < 2);
});

test("clearanceFrom: starting near a hazard is fine if the line moves away", () => {
  const hz = offsetPoint(S, 90, 50); // obstacle 50 m east of the rider
  const west = resample([S, offsetPoint(S, 270, 1000)], 20).map((x) => x.p); // turn back
  const east = resample([S, offsetPoint(S, 90, 1000)], 20).map((x) => x.p); // ride through it
  assert.ok(clearanceFrom(west, hz, 80) >= 80);
  assert.ok(clearanceFrom(east, hz, 80) < 10);
});

test("liveStatusForModel: names and distances only, never coordinates", () => {
  const st = liveStatusForModel({
    active: true, mode: "ride", doneM: 12345, remainingM: 20000, onRoute: true, finishName: "East Coast Park",
    hazards: [{ id: "obstacle:a", kind: "obstacle", severity: "avoid", aheadM: 1500, p: [103.9, 1.3], label: "Road closed" }],
  });
  assert.equal(st.done_km, 12.3);
  assert.equal(st.hazards_ahead[0].ahead_km, 1.5);
  assert.ok(!JSON.stringify(st).includes("103.9"), "no coordinates");
  assert.equal(liveStatusForModel({ active: false }).active, false);
});

test("normalizeProfile: training methodology and age", () => {
  const p = normalizeProfile({}, { methodology: "maf", age: 41 });
  assert.equal(p.methodology, "maf");
  assert.equal(p.age, 41);
  assert.equal(normalizeProfile(p, { methodology: "made-up" }).methodology, "maf");
  assert.equal(normalizeProfile(p, { methodology: "" }).methodology, undefined);
  assert.equal(normalizeProfile({}, { age: 7 }).age, 14);
  assert.equal(METHODOLOGIES.length, 5);
});

test("normalizeProfile: race location and a safe https race link", () => {
  const p = normalizeProfile({}, { race_location: "Singapore", race_url: "https://t100triathlon.com/singapore/" });
  assert.equal(p.race_location, "Singapore");
  assert.equal(p.race_url, "https://t100triathlon.com/singapore/");
  assert.equal(normalizeProfile({}, { race_url: "javascript:alert(1)" }).race_url, undefined);
  assert.equal(normalizeProfile({}, { race_url: "http://insecure.example" }).race_url, undefined);
  assert.equal(normalizeProfile(p, { race_url: "" }).race_url, undefined);
});

test("unionFlags combines two networks' coverage", () => {
  assert.deepEqual(unionFlags([true, false, false, true], [false, false, true, true]), { flags: [true, false, true, true], fraction: 0.75 });
  assert.deepEqual(unionFlags(null, [true, false]), { flags: [true, false], fraction: 0.5 });
  assert.deepEqual(unionFlags([false], null), { flags: [false], fraction: 0 });
  assert.deepEqual(unionFlags(null, null), { flags: [], fraction: 0 });
});

test("normalizeProfile: running, cycling and swim race types and the race distance", () => {
  for (const t of ["5k", "10k", "half_marathon", "marathon", "ultra", "ride", "swim", "sprint", "ironman", "none"]) {
    assert.equal(normalizeProfile({}, { race_type: t }).race_type, t);
  }
  assert.equal(RACE_TYPES.length, 12);
  assert.equal(normalizeProfile({}, { race_type: "trail" }).race_type, undefined);
  assert.equal(normalizeProfile({ race_type: "marathon" }, { race_type: "duathlon" }).race_type, "marathon");
  assert.equal(normalizeProfile({}, { race_type: "ultra", race_distance_km: 100 }).race_distance_km, 100);
  assert.equal(normalizeProfile({}, { race_distance_km: "160.9" }).race_distance_km, 160.9);
  assert.equal(normalizeProfile({}, { race_distance_km: 1000 }).race_distance_km, 400);
  assert.equal(normalizeProfile({}, { race_distance_km: 0.1 }).race_distance_km, 0.4);
  assert.equal(normalizeProfile({}, { race_distance_km: "far" }).race_distance_km, undefined);
  assert.equal(normalizeProfile({ race_distance_km: 80 }, { race_distance_km: "" }).race_distance_km, undefined);
  assert.equal(normalizeProfile({ race_distance_km: 80 }, { name: "Ann" }).race_distance_km, 80);
  // An old saved triathlon profile loads unchanged.
  const old = { race_type: "70.3", race_name: "IRONMAN 70.3 Bintan", experience: "first_triathlon", swim_level: "beginner" };
  assert.deepEqual(normalizeProfile(old, {}), old);
  assert.deepEqual(normalizeProfile(old, { experience: "first_triathlon" }), old);
});

test("raceSport and raceDistanceKm follow the race type", () => {
  assert.equal(raceSport("olympic"), "triathlon");
  assert.equal(raceSport("70.3"), "triathlon");
  assert.equal(raceSport("half_marathon"), "run");
  assert.equal(raceSport("ultra"), "run");
  assert.equal(raceSport("ride"), "ride");
  assert.equal(raceSport("swim"), "swim");
  assert.equal(raceSport("none"), null);
  assert.equal(raceSport(undefined), null);
  assert.equal(raceDistanceKm({ race_type: "5k" }), 5);
  assert.equal(raceDistanceKm({ race_type: "10k" }), 10);
  assert.equal(raceDistanceKm({ race_type: "half_marathon" }), 21.0975);
  assert.equal(raceDistanceKm({ race_type: "marathon" }), 42.195);
  assert.equal(raceDistanceKm({ race_type: "marathon", race_distance_km: 42.5 }), 42.5);
  assert.equal(raceDistanceKm({ race_type: "ultra" }), 50);
  assert.equal(raceDistanceKm({ race_type: "ultra", race_distance_km: 100 }), 100);
  assert.equal(raceDistanceKm({ race_type: "ride" }), null);
  assert.equal(raceDistanceKm({ race_type: "ride", race_distance_km: 160 }), 160);
  assert.equal(raceDistanceKm({ race_type: "swim", race_distance_km: 2.5 }), 2.5);
  assert.equal(raceDistanceKm({ race_type: "olympic", race_distance_km: 51.5 }), null);
  assert.equal(raceDistanceKm({ race_type: "none" }), null);
  assert.equal(raceDistanceKm(null), null);
});
