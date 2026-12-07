// What conditions draws on the planner's map: the 2-hour forecast chips (app.js renderWxMarkers,
// lines ~131-145), the draggable home pin, the route home in the planner's `homeleg` source, and
// the 🚏 bail-out chips with their live-arrival popups (~880-935). HTML markers survive the
// planner's setStyle on theme switches; the homeleg source does not, so it is refilled after
// every style load (mapStyleVersion).
import { useEffect } from "react";
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource, Marker } from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { BailOut, LngLat } from "../../lib/index.ts";
import { appRefs, getAppState } from "../../app/store.ts";
import type { Wx2Forecast } from "../../app/types.ts";
import { escapeHtml } from "../../shared/html.ts";
import { markerEl } from "../../shared/places.ts";
import { fetchArrivals, errMsg } from "./data.ts";
import { forecast2h, stopInfo } from "./derive.ts";
import { setHome } from "./home.ts";

/** Weather chips are HTML markers so the emoji render in colour (map fonts cannot draw emoji). */
export function useWxMarkers(wx2: Wx2Forecast | null, show: boolean, mapReady: boolean): void {
  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady || !wx2 || !show) return;
    const { map: fc } = forecast2h(wx2);
    const markers: Marker[] = [];
    for (const a of wx2.area_metadata || []) {
      const text = fc.get(a.name) || "";
      const el = document.createElement("div");
      el.className = `wx-chip${L.isWet(text) ? " wet" : ""}`;
      el.title = `${a.name}: ${text}`;
      el.innerHTML = `<span class="e">${L.weatherEmoji(text)}</span><span class="nm">${escapeHtml(a.name)}</span>`;
      markers.push(new mapboxgl.Marker({ element: el }).setLngLat([a.label_location.longitude, a.label_location.latitude]).addTo(map));
    }
    return () => markers.forEach((m) => m.remove());
  }, [wx2, show, mapReady]);
}

/** The H pin: draggable; dropping it sets home there (and looks up its name). */
export function useHomeMarker(home: LngLat | null, mapReady: boolean): void {
  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady || !home) return;
    const m = new mapboxgl.Marker({ element: markerEl("home"), draggable: true }).setLngLat(home).addTo(map);
    m.on("dragend", () => { const ll = m.getLngLat(); setHome([ll.lng, ll.lat]); });
    return () => { m.remove(); };
  }, [home, mapReady]);
}

/** Fill the planner's homeleg source (blue dashed line) with the route home, or empty it. */
export function useHomeLegLine(coords: LngLat[] | null, mapReady: boolean, styleVersion: number): void {
  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady) return;
    const src = map.getSource("homeleg") as GeoJSONSource | undefined;
    if (!src) return; // the planner adds it in addLayers
    src.setData({
      type: "FeatureCollection",
      features: coords
        ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }]
        : [],
    });
  }, [coords, mapReady, styleVersion]);
}

/** The popup for a bail-out stop, with live arrivals (app.js bailPopup). */
export function bailPopup(b: BailOut): void {
  const map = appRefs.map;
  if (!map) return;
  const info = stopInfo(getAppState().busStops, b.code);
  const head = `<strong>🚏 ${escapeHtml(info.name)}</strong>km ${(b.d / 1000).toFixed(1)} of your route · ${Math.round(b.off)} m off it<br>` +
    `${escapeHtml(info.road)}${info.road ? " · " : ""}stop ${escapeHtml(b.code)}`;
  const popup = new mapboxgl.Popup({ offset: 14 }).setLngLat(b.p).setHTML(`${head}<p class="hint">Loading live arrivals…</p>`).addTo(map);
  fetchArrivals(b.code).then(
    (services) => {
      const rows = L.nextBuses(services, 5);
      popup.setHTML(head + (rows.length
        ? `<ul class="bail-arrivals">${rows.map((r) => `<li><b>${escapeHtml(r.no)}</b><span>${r.mins.map((m) => (m ? `${m} min` : "Arr")).join(", ")}</span></li>`).join("")}</ul>` +
          `<p class="hint">Live now, not when you get there.</p>`
        : `<p class="hint">No buses due right now.</p>`));
    },
    (err: unknown) => popup.setHTML(`${head}<p class="hint">Live arrivals unavailable: ${escapeHtml(errMsg(err))}</p>`),
  );
}

/** 🚏 chips for the bail-out stops, while the Map layers toggle is on. */
export function useBailMarkers(bails: readonly BailOut[], show: boolean, mapReady: boolean): void {
  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady || !show || !bails.length) return;
    const busStops = getAppState().busStops;
    const markers: Marker[] = [];
    for (const b of bails) {
      const el = document.createElement("div");
      el.className = "bail-chip";
      el.title = `${stopInfo(busStops, b.code).name}, km ${(b.d / 1000).toFixed(1)}`;
      el.innerHTML = `<span class="e">🚏</span><span class="km">${(b.d / 1000).toFixed(0)}</span>`;
      el.addEventListener("click", (e) => { e.stopPropagation(); bailPopup(b); });
      markers.push(new mapboxgl.Marker({ element: el }).setLngLat(b.p).addTo(map));
    }
    return () => markers.forEach((m) => m.remove());
  }, [bails, show, mapReady]);
}
