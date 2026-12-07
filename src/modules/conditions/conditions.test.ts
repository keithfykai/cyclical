// Tests for the conditions module's pure helpers and the data.gov.sg queue spacing.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import type { LiveObservations, LiveSummary, Route, Wx24Forecast, Wx2Forecast } from "../../app/types.ts";
import {
  bailHint, bannerText, buildLive, homeHint, homeLegText, kmText, livePoints, nearestArea, nowForecast, pickStops,
  routeAreas, routeBailOuts, shortForecast, stopInfo, transitLink, wetRegions,
} from "./derive.ts";
import { newest } from "./data.ts";

/** A straight route east from (103.80, 1.30), samples every 25 m. */
function makeRoute(km: number, mode: "ride" | "run" = "ride"): Route {
  const coords: LngLat[] = [[103.8, 1.3], [103.8 + km / 111.32, 1.3]];
  const samples = L.resample(coords, 25);
  return {
    coords, distance: km * 1000, mode, sheltered: false, samples, elev: [], flags: [], coverage: 0,
    pathCov: null, roadCov: null, gain: 0, loss: 0, retrace: 0,
  };
}

const wx2: Wx2Forecast = {
  area_metadata: [
    { name: "Queenstown", label_location: { latitude: 1.3, longitude: 103.8 } },
    { name: "Bedok", label_location: { latitude: 1.3, longitude: 103.93 } },
  ],
  items: [{ valid_period: { start: "", end: "", text: "3 to 5 PM" }, forecasts: [
    { area: "Queenstown", forecast: "Thundery Showers" }, { area: "Bedok", forecast: "Partly Cloudy (Day)" },
  ] }],
};

describe("formatting", () => {
  it("kmText rounds metres and shows km", () => {
    expect(kmText(234)).toBe("230 m");
    expect(kmText(1234)).toBe("1.2 km");
  });
  it("shortForecast drops (Day)/(Night)", () => {
    expect(shortForecast("Partly Cloudy (Night)")).toBe("Partly Cloudy");
  });
  it("transitLink is a Google Maps transit URL, lat first", () => {
    expect(transitLink([103.8, 1.3], [103.9, 1.35])).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=1.300000,103.800000&destination=1.350000,103.900000&travelmode=transit");
  });
});

describe("forecasts", () => {
  it("nearestArea picks the closest label", () => {
    expect(nearestArea(wx2, [103.92, 1.3])).toBe("Bedok");
    expect(nearestArea(null, [103.92, 1.3])).toBe(null);
  });
  it("nowForecast uses the area nearest the start", () => {
    const n = nowForecast(wx2, null, [103.8, 1.3], [103.82, 1.35]);
    expect(n?.what).toBe("Thundery Showers");
    expect(n?.detail).toBe("Near your start (Queenstown), next 2 hours");
    expect(nowForecast(null, null, null, [103.82, 1.35])).toBe(null);
  });
  it("routeAreas lists areas along the route and the wet ones", () => {
    const a = routeAreas(makeRoute(15), wx2);
    expect(a.names).toEqual(["Queenstown", "Bedok"]);
    expect(a.wet).toEqual(["Queenstown"]);
    expect(routeAreas(null, wx2)).toEqual({ names: [], wet: [] });
  });
  it("wetRegions uses the current 24-hour period", () => {
    const wx24 = {
      records: [{
        general: { forecast: { text: "Showers" }, temperature: { low: 25, high: 33 } },
        periods: [
          { timePeriod: { text: "Morning", end: "2026-01-01T12:00:00+08:00" }, regions: { central: { text: "Fair" }, west: { text: "Fair" } } },
          { timePeriod: { text: "Afternoon", end: "2026-01-01T18:00:00+08:00" }, regions: { central: { text: "Thundery Showers" }, west: { text: "Fair" } } },
        ],
      }],
    } as Wx24Forecast;
    const r = makeRoute(2); // starts near Queenstown: central or west region
    const region = L.regionFor(r.samples[0].p);
    const wet = wetRegions(r, wx24, new Date("2026-01-01T13:00:00+08:00"));
    expect(wet).toEqual(region === "central" ? ["central"] : []);
    expect(wetRegions(r, wx24, new Date("2026-01-01T09:00:00+08:00"))).toEqual([]);
  });
});

describe("live now", () => {
  it("livePoints: every ~1 km along the route, then the start, then island-wide", () => {
    const r = makeRoute(3.5);
    const lp = livePoints(r, "ride", null);
    expect(lp.where).toBe("your route");
    expect(lp.pts.length).toBe(5); // 0, 1, 2, 3 km and the end
    expect(livePoints(null, "swim", [103.8, 1.3]).where).toBe("your location");
    expect(livePoints(null, "run", [103.8, 1.3]).where).toBe("your start");
    expect(livePoints(null, "run", null)).toEqual({ pts: [], where: "Singapore" });
  });

  const live = (over: Partial<LiveObservations>): LiveObservations => ({ rain: null, lightning: null, flood: null, errors: [], ...over });

  it("returns null with no readings", () => {
    expect(buildLive(live({}), [], "Singapore")).toBe(null);
  });

  it("counts lightning within 10 km, with ground strikes, and warns", () => {
    const v = buildLive(live({
      lightning: { datetime: "2026-01-01T15:00:00+08:00", item: { readings: [
        { location: { latitude: "1.30", longitude: "103.81" }, type: "G" },
        { location: { latitude: 1.31, longitude: 103.8 }, type: "C" },
        { location: { latitude: 1.45, longitude: 104.0 }, type: "G" },
      ] } },
    }), [[103.8, 1.3]], "your start");
    expect(v?.lightning).toBe(true);
    expect(v?.rows[0].label).toBe("Lightning within 10 km of your start");
    expect(v?.rows[0].text).toMatch(/^2 strikes, 1 to ground, closest 1\.\d km$/);
    expect(v?.summary.strikes?.total).toBe(2);
  });

  it("shows the nearest gauge and the wettest within 3 km", () => {
    const v = buildLive(live({
      rain: {
        stations: [
          { id: "a", name: "Near", location: { latitude: 1.3, longitude: 103.8 } },
          { id: "b", name: "Wet", location: { latitude: 1.3, longitude: 103.82 } },
          { id: "c", name: "Far", location: { latitude: 1.45, longitude: 103.8 } },
        ],
        readings: [{ timestamp: "2026-01-01T15:05:00+08:00", data: [
          { stationId: "a", value: 0 }, { stationId: "b", value: 1.2 }, { stationId: "c", value: 5 },
        ] }],
      },
    }), [[103.8, 1.3]], "your start");
    expect(v?.rows.map((r) => r.label)).toEqual([
      "Rain gauge nearest your start (Near, 0.0 km)",
      "Wettest gauge within 3 km of your start (Wet)",
    ]);
    expect(v?.rows[0].text).toBe("Dry");
    expect(v?.rows[1].text).toBe(`${L.rainLevel(1.2)}, 1.2 mm in 5 min`);
    expect(v?.stamp.startsWith(" · gauges at ")).toBe(true);
  });

  it("lists island-wide flood alerts", () => {
    const v = buildLive(live({ flood: { item: { readings: [{ headline: "Flash flood at Bukit Timah" }] } } }), [], "Singapore");
    expect(v?.rows).toEqual([{ emo: "🌊", label: "Flood alerts, island-wide", text: "Flash flood at Bukit Timah", wet: true }]);
  });

  it("newest picks the latest record", () => {
    expect(newest([{ datetime: "2026-01-01T10:00:00Z" }, { datetime: "2026-01-01T11:00:00Z" }])?.datetime).toBe("2026-01-01T11:00:00Z");
    expect(newest(undefined)).toBe(null);
  });
});

describe("banner", () => {
  const route = makeRoute(5);
  it("is empty without a route or alerts", () => {
    expect(bannerText(null, ["X"], [], null)).toBe("");
    expect(bannerText(route, [], [], null)).toBe("");
  });
  it("puts lightning first and adds heavy rain on the route", () => {
    const live: LiveSummary = {
      where: "your route",
      strikes: { total: 3, ground: 1, nearest: 2000 },
      rain: { nearest: null, wettest: { name: "Clementi", p: [103.76, 1.33], value: 2 }, stations: 3, wet: 1 },
    };
    expect(bannerText(route, ["Queenstown"], ["west"], live)).toBe(
      `⚡ Weather alert: lightning within 10 km of your route right now; showers or rain in the next 2 hours around Queenstown; ` +
      `wet weather in the current 24-hour period for the west; ${L.rainLevel(2).toLowerCase()} rain falling now near Clementi.`);
  });
  it("ignores live readings taken somewhere else", () => {
    const live: LiveSummary = { where: "your start", strikes: { total: 3, ground: 1, nearest: 2000 }, rain: null };
    expect(bannerText(route, ["Queenstown"], [], live)).toBe("🌧️ Weather alert: showers or rain in the next 2 hours around Queenstown.");
  });
});

describe("getting home", () => {
  it("homeHint", () => {
    const p = { p: [103.8, 1.3] as LngLat, label: "x" };
    expect(homeHint(null, null)).toBe("Set your start to see how to get home from your finish.");
    expect(homeHint(p, p)).toBe("Options from your finish point (F).");
    expect(homeHint(p, null)).toBe("Options from your start point (S): a loop finishes where it starts.");
  });
  it("homeLegText at speed and at pace", () => {
    const ride = homeLegText({ mode: "ride", distanceM: 11000, route: null, targetKm: 30, speedKmh: 22, paceText: "6:00" });
    expect(ride.big).toBe(`🚴 Ride home: 11.0 km, about ${L.formatDuration(0.5)} at 22 km/h`);
    expect(ride.detail).toBe("With your 30 km target, that's 41.0 km for the day. Shown as a blue dashed line.");
    const run = homeLegText({ mode: "run", distanceM: 2000, route: makeRoute(5, "run"), targetKm: 10, speedKmh: 22, paceText: "5:00" });
    expect(run.big).toBe(`🏃 Run home: 2.0 km, about ${L.formatDuration(10 / 60)} at your pace`);
    expect(run.detail).toBe("With your 5.0 km route, that's 7.0 km for the day. Shown as a blue dashed line.");
  });
  it("pickStops: 2 closest with buses, else 2 closest", () => {
    expect(pickStops([false, true, false, true])).toEqual([1, 3]);
    expect(pickStops([false, false, false])).toEqual([0, 1]);
    expect(pickStops([])).toEqual([]);
  });
});

describe("bail-outs", () => {
  it("stopInfo falls back to the code", () => {
    expect(stopInfo({ "01012": [103.85, 1.29, "Hotel Grand Pacific", "Victoria St"] }, "01012")).toEqual({ name: "Hotel Grand Pacific", road: "Victoria St" });
    expect(stopInfo(null, "999")).toEqual({ name: "Stop 999", road: "" });
  });
  it("spaces stops by mode and caches per route", () => {
    const r = makeRoute(12, "ride");
    // A stop beside the route every 500 m.
    const pts = Array.from({ length: 25 }, (_, i) => [103.8 + (i * 0.5) / 111.32, 1.3005, `s${i}`] as const);
    const grid = L.buildPointGrid(pts);
    const b = routeBailOuts(r, grid);
    expect(b.length).toBe(2); // 5 and 10 km; the last km is skipped
    expect(routeBailOuts(r, grid)).toBe(b);
    expect(routeBailOuts(makeRoute(12, "run"), grid).length).toBe(5); // 2, 4, 6, 8, 10 km
    expect(routeBailOuts(r, null)).toEqual([]);
  });
  it("bailHint copy", () => {
    expect(bailHint(0, true)).toBe("No bus stops within 300 m of this route.");
    expect(bailHint(3, true)).toMatch(/about every 2 km/);
    expect(bailHint(3, false)).toMatch(/120 × 70 × 40 cm/);
  });
});

describe("wxFetch queue", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });
  it("spaces data.gov.sg calls 1.2 s apart, even after a failure", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls.push(Date.now());
      n++;
      if (n === 1) return { ok: false, status: 429, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ code: 0, data: { n } }) };
    }));
    const { wxFetch } = await import("./data.ts");
    const a = wxFetch("rainfall").catch((e: Error) => e.message);
    const b = wxFetch<{ n: number }>("two-hr-forecast");
    const c = wxFetch<{ n: number }>("weather?api=lightning");
    await vi.runAllTimersAsync();
    expect(await a).toBe("rainfall: HTTP 429");
    expect((await b).n).toBe(2);
    expect((await c).n).toBe(3);
    expect(calls[1] - calls[0]).toBeGreaterThanOrEqual(1200);
    expect(calls[2] - calls[1]).toBeGreaterThanOrEqual(1200);
  });
});
