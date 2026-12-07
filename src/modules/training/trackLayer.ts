// Draws one Garmin activity's GPS track on the shared map (a purple line under the planner's route
// layers' labels). The planner's setStyle on theme switches drops custom sources, so the hook
// re-adds the layer whenever mapStyleVersion changes.
import { useEffect } from "react";
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource } from "mapbox-gl";
import { appRefs, useAppState } from "../../app/store.ts";
import type { RoutePoint } from "../../services/garmin/types.ts";

const SRC = "garmin-track";
const LAYER = "garmin-track-line";
const COLOR = "#7c4dff";
type TrackData = Parameters<GeoJSONSource["setData"]>[0];
let latest: TrackData = { type: "FeatureCollection", features: [] };
let pending = false;

export function trackCoords(points: RoutePoint[]): [number, number][] {
  return points.map((p) => [p.longitude, p.latitude]);
}

/** Show `points` on the map (or clear it when null); fits the view when `fit` changes to a new track. */
export function useTrackLayer(points: RoutePoint[] | null, fitKey: string | null): void {
  const mapReady = useAppState((s) => s.mapReady);
  const styleVersion = useAppState((s) => s.mapStyleVersion);

  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady) return;
    const data: TrackData = {
      type: "FeatureCollection",
      features: points && points.length > 1
        ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: trackCoords(points) } }]
        : [],
    };
    // Always draw the newest track: a draw deferred while the map was busy must not land after
    // (and overwrite) a newer one.
    latest = data;
    const apply = () => {
      const m = appRefs.map;
      if (!m) return;
      const src = m.getSource(SRC) as GeoJSONSource | undefined;
      if (src) src.setData(latest);
      else {
        m.addSource(SRC, { type: "geojson", data: latest });
        m.addLayer({
          id: LAYER, type: "line", source: SRC,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": COLOR, "line-width": 4, "line-opacity": 0.85 },
        });
      }
    };
    if (map.isStyleLoaded()) apply();
    else if (!pending) {
      pending = true;
      map.once("idle", () => { pending = false; apply(); });
    }
  }, [points, mapReady, styleVersion]);

  // Empty the track when the view that drew it goes away.
  useEffect(() => () => {
    latest = { type: "FeatureCollection", features: [] };
    const src = appRefs.map?.getSource(SRC) as GeoJSONSource | undefined;
    src?.setData(latest);
  }, []);

  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady || !fitKey || !points || points.length < 2) return;
    const b = new mapboxgl.LngLatBounds();
    for (const c of trackCoords(points)) b.extend(c);
    map.fitBounds(b, { padding: 60, maxZoom: 15, duration: 600 });
    // Only when a different track is chosen, not on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, mapReady]);
}
