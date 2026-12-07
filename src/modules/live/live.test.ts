import { describe, expect, test, vi } from "vitest";
import * as L from "../../lib/index.ts";
import type { Coord, LngLat } from "../../lib/index.ts";
import type { RawRoute, Route } from "../../app/types.ts";
import { LiveController } from "./controller.ts";
import type { LiveDeps } from "./controller.ts";
import { loadIncidents } from "./incidents.ts";
import { aheadText, finishName, hazardEmoji, hintText, metaText, proposalKind, severityRank } from "./view.ts";

const S: LngLat = [103.85, 1.3];

/** A straight 5 km route due north, sampled every 25 m like analyse(). */
function straightRoute(km = 5): Route {
  const coords = [S, L.offsetPoint(S, 0, km * 1000)];
  const samples = L.resample(coords, 25);
  return {
    coords: samples.map((x) => x.p), distance: samples[samples.length - 1].d, mode: "ride", sheltered: false,
    samples, elev: samples.map(() => 0), flags: samples.map(() => true), coverage: 1,
    pathCov: 1, roadCov: null, gain: 0, loss: 0, retrace: 0, label: "Loop", climb: null,
  };
}

function fakeDeps(route: Route | null, over: Partial<LiveDeps> = {}): LiveDeps {
  return {
    demo: false,
    geolocation: null,
    getRoute: () => route,
    replaceRoute: vi.fn(),
    finishPoint: () => (route ? route.samples[route.samples.length - 1].p : null),
    finishName: () => "your finish",
    profileFor: () => "cycling",
    directions: vi.fn(async (coords: readonly Coord[]): Promise<RawRoute> => {
      const c = coords.map((x) => [x[0], x[1]] as LngLat);
      return { coords: c, distance: L.lineLength(c) };
    }),
    analyse: vi.fn(async (r: RawRoute): Promise<Route> => {
      const samples = L.resample(r.coords, 25);
      return { ...straightRoute(), ...r, samples, distance: samples[samples.length - 1].d };
    }),
    snapToPaths: (p) => p,
    areaName: () => null,
    liveData: () => ({ lightning: null, rain: null, floodTexts: [] }),
    nearestStop: () => null,
    pickOnMap: vi.fn(),
    incidents: () => [],
    onSessionChange: vi.fn(),
    onNewHazards: vi.fn(),
    drawProposal: vi.fn(),
    setRider: vi.fn(),
    setObstacles: vi.fn(),
    flyTo: vi.fn(),
    ...over,
  };
}

describe("live view helpers", () => {
  test("auto strategy follows severity", () => {
    const h = (severity: "stop" | "avoid" | "caution") => ({ id: "x", kind: "obstacle" as const, severity, aheadM: 0, p: S, label: "x" });
    expect(proposalKind(h("stop"))).toBe("shelter");
    expect(proposalKind(h("avoid"))).toBe("detour");
    expect(proposalKind(h("caution"))).toBe("shorten");
    expect(proposalKind(null)).toBe("shorten");
    expect(proposalKind(h("stop"), "detour")).toBe("detour");
    expect(severityRank(null)).toBe(9);
  });
  test("panel text matches the original copy", () => {
    expect(aheadText(null)).toBe("");
    expect(aheadText(20)).toBe("here");
    expect(aheadText(1234)).toBe("1.2 km");
    expect(metaText(true, 1500, 3500, true)).toBe("1.5 km done · 3.5 km to go · demo");
    expect(metaText(false, 0, 0, false)).toBe("");
    expect(hintText("", false, true)).toMatch(/^Start when you set off/);
    expect(hintText("", true, false)).toBe("You're off the route. Progress resumes when you rejoin it.");
    expect(hintText("Kept your route.", true, true)).toBe("Kept your route.");
    expect(finishName(null, { label: "" })).toBe("your finish");
    expect(finishName({ label: "Home" }, null)).toBe("Home");
    expect(hazardEmoji({ id: "o", kind: "obstacle", severity: "avoid", aheadM: 0, p: S, label: "Construction" })).toBe("🚧");
    expect(hazardEmoji({ id: "o", kind: "obstacle", severity: "avoid", aheadM: 0, p: S, label: "Something" })).toBe("⛔");
  });
});

describe("live controller", () => {
  test("an obstacle on the route gets a detour proposal, and accepting replaces the route", async () => {
    const route = straightRoute();
    const deps = fakeDeps(route);
    const c = new LiveController(deps);
    // Obstacle 2 km along the route, before setting off: the whole route is checked.
    const r = c.obstacleAtKm(2, "works");
    expect(r).toBe("Obstacle at km 2.0");
    await vi.waitFor(() => expect(c.getView().proposal).not.toBeNull());
    const v = c.getView();
    expect(v.hazards[0].label).toBe("Construction");
    expect(v.proposal!.kind).toBe("detour");
    expect(v.proposal!.summary).toMatch(/^Construction 2\.0 km ahead\. This detour goes round it on the (left|right) and adds/);
    expect(deps.drawProposal).toHaveBeenLastCalledWith(v.proposal!.coords);
    c.accept();
    expect(deps.replaceRoute).toHaveBeenCalledTimes(1);
    expect(c.getView().hint).toBe("Route updated. Follow the new line.");
  });

  test("keep my route clears the proposal; status is coordinate-free", async () => {
    const c = new LiveController(fakeDeps(straightRoute()));
    c.obstacleAtKm(3, "closed");
    await vi.waitFor(() => expect(c.getView().proposal).not.toBeNull());
    c.keep();
    expect(c.getView().proposal).toBeNull();
    expect(c.getView().hint).toBe("Kept your route.");
    expect(c.status()).toEqual({ active: false, note: "No live session. The athlete starts one with Start session on a built route." });
  });

  test("a session tracks progress from fixes and reports to the coach", async () => {
    const route = straightRoute();
    const deps = fakeDeps(route, { geolocation: null });
    const c = new LiveController(deps);
    c.start();
    expect(c.isActive()).toBe(true);
    expect(deps.onSessionChange).toHaveBeenCalledWith(true);
    expect(c.getView().hint).toBe("Your browser can't share its location. Hazards are checked from your start.");
    c.onFix(L.offsetPoint(S, 0, 1000));
    expect(c.getView().meta.doneM).toBe(1000);
    c.onFix(L.offsetPoint(S, 0, 1500), 500); // too inaccurate: ignored
    expect(c.getView().meta.doneM).toBe(1000);
    // Reporting while riding pins it 50 m ahead.
    c.reportHere("flooded");
    await vi.waitFor(() => expect(deps.onNewHazards).toHaveBeenCalled());
    const st = c.status();
    expect(st.active && st.hazards_ahead[0]).toMatchObject({ kind: "obstacle", what: "Flooded", ahead_km: 0.1 });
    c.stop("Session ended.");
    expect(c.isActive()).toBe(false);
    expect(c.getView().hint).toBe("Session ended.");
    expect(deps.onSessionChange).toHaveBeenLastCalledWith(false);
  });

  test("shelter needs a bus stop; propose for an unknown hazard throws", async () => {
    const c = new LiveController(fakeDeps(straightRoute()));
    await expect(c.propose("nope")).rejects.toThrow("No hazard nope on the route ahead.");
    await expect(c.propose("none", "shelter")).rejects.toThrow(/^No bus stop within 2 km/);
    const summary = await c.propose("none", "auto"); // no hazard: shorten
    expect(summary).toMatch(/^Head straight to your finish: /);
  });

  test("coach notes go under the proposal or into the hint", () => {
    const c = new LiveController(fakeDeps(straightRoute()));
    c.note("Easy does it.");
    expect(c.getView().hint).toBe("Coach: Easy does it.");
  });
});

describe("loadIncidents", () => {
  test("only with a /chat coach URL, and filters malformed entries", async () => {
    expect(await loadIncidents("")).toEqual([]);
    const f = vi.fn(async () => new Response(JSON.stringify({ incidents: [{ id: "a", p: [1, 2], label: "Accident" }, { id: 3, p: [1, 2] }, null] })));
    const got = await loadIncidents("https://x.example/chat", f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledWith("https://x.example/incidents");
    expect(got).toEqual([{ id: "a", p: [1, 2], label: "Accident" }]);
  });
});
