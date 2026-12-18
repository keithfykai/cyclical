import { expect, it } from "vitest";
import { decodePolyline, encodePolyline } from "./polyline.ts";
import type { LngLat } from "./geo.ts";

it("encodes Google's reference example", () => {
  const pts: LngLat[] = [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]];
  expect(encodePolyline(pts)).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual(pts);
});
it("round-trips a Singapore route to about a metre, and rejects junk", () => {
  const pts: LngLat[] = Array.from({ length: 500 }, (_, i) => [103.9 + Math.sin(i / 40) * 0.05 + i * 1e-6, 1.3 + Math.cos(i / 40) * 0.03]);
  const back = decodePolyline(encodePolyline(pts))!;
  expect(back).toHaveLength(500);
  back.forEach(([x, y], i) => { expect(Math.abs(x - pts[i][0])).toBeLessThan(1e-5); expect(Math.abs(y - pts[i][1])).toBeLessThan(1e-5); });
  expect(encodePolyline(back)).toBe(encodePolyline(pts));
  expect(decodePolyline("")).toEqual([]);
  expect(decodePolyline("_p~iF~ps|U_")).toBeNull();
  expect(decodePolyline("\u0001\u0002")).toBeNull();
});
