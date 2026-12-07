// Mapbox place search, reverse geocoding and pin markers, shared by the planner (start, finish) and
// conditions (home). Ported from app.js lines ~185-191 and ~255-274. Owned by the scaffold.
import type { LngLat } from "../lib/index.ts";
import { CFG } from "../config.ts";
import { SG_CENTRE } from "../app/constants.ts";

export interface PlaceHit {
  name: string;
  detail: string;
  p: LngLat;
}

/** Search Box forward search: finds landmarks (parks, MRT stations, Marina Barrage) as well as addresses. */
export async function geocode(q: string): Promise<PlaceHit[]> {
  const url = `https://api.mapbox.com/search/searchbox/v1/forward?q=${encodeURIComponent(q)}&country=sg&limit=5&proximity=${SG_CENTRE.join(",")}&access_token=${CFG.MAPBOX_TOKEN}`;
  const r = await fetch(url);
  if (!r.ok) return [];
  const j = (await r.json()) as { features?: { properties: { name: string; full_address?: string; place_formatted?: string }; geometry: { coordinates: LngLat } }[] };
  return (j.features || []).map((f) => ({
    name: f.properties.name,
    detail: f.properties.full_address || f.properties.place_formatted || "",
    p: f.geometry.coordinates,
  }));
}

/** The name of the place at p (Geocoding v6), or null. */
export async function reverseGeocode(p: LngLat): Promise<string | null> {
  try {
    const r = await fetch(`https://api.mapbox.com/search/geocode/v6/reverse?longitude=${p[0]}&latitude=${p[1]}&limit=1&access_token=${CFG.MAPBOX_TOKEN}`);
    const j = (await r.json()) as { features?: { properties: { name: string } }[] };
    const f = j.features && j.features[0];
    return f ? f.properties.name : null;
  } catch { return null; }
}

/** Text for a point with no name yet: "lat, lng" to 5 places, as the original showed. */
export const coordLabel = (p: LngLat): string => `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;

export type PinKind = "start" | "end" | "home";
/** The S / F / H pin element for a mapboxgl.Marker. */
export function markerEl(kind: PinKind): HTMLDivElement {
  const el = document.createElement("div");
  el.className = `pin pin-${kind}`;
  el.textContent = { start: "S", end: "F", home: "H" }[kind];
  el.style.cssText = "width:28px;height:28px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);cursor:grab";
  return el;
}
