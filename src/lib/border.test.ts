import { describe, expect, it } from "vitest";
import type { LngLat } from "./geo.ts";
import { inSingapore, pullInside, rideable, routeLeavesSingapore, routeOffLimits } from "./border.ts";

// Test points as [lat, lon] for readability, flipped to [lon, lat].
const at = (lat: number, lon: number): LngLat => [lon, lat];

describe("inSingapore", () => {
  it.each([
    ["Johor Bahru city", at(1.4655, 103.7578)],
    ["the Causeway's north end", at(1.46, 103.768)],
    ["Gelang Patah, by the Second Link", at(1.443, 103.61)],
    ["JB Sentral", at(1.46349, 103.76498)],
    ["Batam, Indonesia", at(1.13, 104.05)],
  ])("puts %s outside", (_, p) => expect(inSingapore(p)).toBe(false));
  it.each([
    ["Woodlands", at(1.436, 103.786)],
    ["Kranji", at(1.425, 103.762)],
    ["Tuas", at(1.32, 103.64)],
    ["Changi", at(1.35, 103.989)],
    ["Sentosa", at(1.249, 103.83)],
    ["Pulau Ubin", at(1.404, 103.96)],
    ["Senoko, Singapore's northernmost estate", at(1.46757, 103.80368)],
    ["Bishan", at(1.3508, 103.8485)],
  ])("puts %s inside", (_, p) => expect(inSingapore(p)).toBe(true));
});

describe("routeLeavesSingapore", () => {
  it("flags a ride over the Causeway but not one along the north coast", () => {
    expect(routeLeavesSingapore([at(1.436, 103.786), at(1.4495, 103.7685), at(1.4655, 103.7578)])).toBe(true);
    expect(routeLeavesSingapore([at(1.425, 103.762), at(1.436, 103.786), at(1.4676, 103.8037)])).toBe(false);
  });
});

describe("rideable", () => {
  it("rules out restricted Jurong Island but not the mainland across the channel", () => {
    expect(inSingapore(at(1.265, 103.69))).toBe(true);
    expect(rideable(at(1.265, 103.69))).toBe(false); // Jurong Island
    expect(rideable(at(1.3, 103.72))).toBe(true); // Jurong Pier Road
    expect(rideable(at(1.27, 103.63))).toBe(true); // Tuas South
    expect(rideable(at(1.4655, 103.7578))).toBe(false); // Johor Bahru
  });
  it("flags routes onto Jurong Island", () => {
    expect(routeOffLimits([at(1.3, 103.72), at(1.285, 103.712)])).toBe(true);
    expect(routeOffLimits([at(1.3, 103.72), at(1.3508, 103.8485)])).toBe(false);
  });
});

describe("pullInside", () => {
  const bishan = at(1.3508, 103.8485);
  it("leaves points in Singapore alone", () => {
    const p = at(1.436, 103.786);
    expect(pullInside(p, bishan)).toBe(p);
  });
  it("moves a point in Johor back towards the start, just inside the border", () => {
    const q = pullInside(at(1.5, 103.75), bishan);
    expect(inSingapore(q)).toBe(true);
    expect(q[1]).toBeLessThan(1.455);
    expect(q[1]).toBeGreaterThan(1.42); // not dragged all the way home
  });
  it("pulls a point off Jurong Island", () => {
    expect(rideable(pullInside(at(1.27, 103.7), at(1.3508, 103.8485)))).toBe(true);
  });
  it("gives up and returns the anchor when the anchor is outside too", () => {
    const jb = at(1.4655, 103.7578);
    expect(pullInside(at(1.5, 103.75), jb)).toBe(jb);
  });
});
