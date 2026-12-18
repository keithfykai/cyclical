// Google's encoded polyline format (precision 5, about 1 m): a compact string for a route's
// coordinates, so a saved route fits easily in one account document. Coordinates are [lng, lat].
import type { LngLat } from "./geo.ts";

export function encodePolyline(coords: readonly LngLat[], precision = 5): string {
  const f = 10 ** precision;
  let out = "", lastLat = 0, lastLng = 0;
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    out += String.fromCharCode(n + 63);
  };
  for (const [lng, lat] of coords) {
    const la = Math.round(lat * f), ln = Math.round(lng * f);
    put(la - lastLat); put(ln - lastLng);
    lastLat = la; lastLng = ln;
  }
  return out;
}

/** The coordinates back; null if the string isn't a valid polyline. */
export function decodePolyline(text: string, precision = 5): LngLat[] | null {
  const f = 10 ** precision, out: LngLat[] = [];
  let i = 0, lat = 0, lng = 0;
  const next = (): number | null => {
    let shift = 0, n = 0, b: number;
    do {
      if (i >= text.length) return null;
      b = text.charCodeAt(i++) - 63;
      if (b < 0 || b > 63) return null;
      n |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && shift < 35);
    return n & 1 ? ~(n >> 1) : n >> 1;
  };
  while (i < text.length) {
    const dLat = next(), dLng = next();
    if (dLat === null || dLng === null) return null;
    lat += dLat; lng += dLng;
    out.push([lng / f, lat / f]);
  }
  return out;
}
