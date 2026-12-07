// Live session module: port of live.js plus its app.js wiring (the initLive bridge at 1758-1792,
// loadIncidents at 995-1005). Owns slot live.box (#liveBox) and registers the "live" service.
// The session logic is in controller.ts; this component supplies the app bridge (store, planner,
// conditions and coach services, the map) and renders the panel.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChangeEvent } from "react";
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource, Marker } from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { LngLat } from "../../lib/index.ts";
import { InSlot } from "../../app/slots.tsx";
import {
  appRefs, finishPlace, getAppState, getService, registerService, selectedRoute, setAppState, useAppState,
} from "../../app/store.ts";
import type { LiveData, LiveService } from "../../app/types.ts";
import { CFG } from "../../config.ts";
import { LiveHeartRateSlot } from "../training/LiveHeartRate.tsx";
import { LiveController } from "./controller.ts";
import type { LiveDeps, Obstacle } from "./controller.ts";
import { loadIncidents } from "./incidents.ts";
import { OBSTACLE_KINDS, aheadText, finishName, hazardEmoji, hintText, metaText } from "./view.ts";

declare global {
  interface Window {
    /** Demo mode only (?demo): a console handle for presenting and testing. */
    liveDemo?: { obstacleAtKm(km: number, kind?: string): string; status(): ReturnType<LiveService["status"]> };
  }
}

type FC = {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: Record<string, never>; geometry: { type: "LineString"; coordinates: LngLat[] } }[];
};
const empty = (): FC => ({ type: "FeatureCollection", features: [] });
function proposalData(coords: LngLat[] | null): FC {
  if (!coords) return empty();
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] };
}

function planner() {
  const p = getService("planner");
  if (!p) throw new Error("The route planner isn't ready.");
  return p;
}

/** The original's `app` bridge, built from the store and the other modules' services. */
function makeController(markers: { rider: Marker | null; obstacles: Marker[] }, demo: boolean): LiveController {
  let controller: LiveController | null = null;
  const deps: LiveDeps = {
    demo,
    geolocation: typeof navigator !== "undefined" && navigator.geolocation ? navigator.geolocation : null,
    getRoute: () => selectedRoute(getAppState()),
    replaceRoute: (next) => planner().replaceRoute(next),
    finishPoint: () => finishPlace(getAppState())?.p ?? null,
    finishName: () => { const s = getAppState(); return finishName(s.start, s.end); },
    profileFor: (mode) => planner().profileFor(mode),
    directions: (coords, profile) => planner().directions(coords, profile),
    analyse: (r, mode) => planner().analyse(r, mode),
    snapToPaths: (p, maxDist) => {
      const pl = getService("planner");
      if (pl) return pl.snapToPaths(p, maxDist);
      const q = appRefs.vertexGrid && L.nearestPoint(appRefs.vertexGrid, p, maxDist);
      return q ? [q[0], q[1]] : p;
    },
    areaName: (p) => getService("conditions")?.nearestArea(p) ?? null,
    liveData: (): LiveData => {
      const c = getService("conditions");
      if (c) return c.liveData();
      const live = getAppState().live;
      return {
        lightning: live.lightning,
        rain: live.rain,
        floodTexts: live.flood ? L.floodTexts(live.flood.item && live.flood.item.readings) : [],
      };
    },
    nearestStop: (p, maxDist) => getService("conditions")?.nearestStop(p, maxDist) ?? null,
    pickOnMap: (kind, cb) => getService("planner")?.setPick(kind, cb),
    incidents: () => getAppState().incidents || [],
    onSessionChange(on) {
      setAppState({ incidents: [], liveActive: on });
      if (on) {
        void loadIncidents(CFG.COACH_URL).then((x) => {
          setAppState({ incidents: x });
          if (controller && controller.isActive() && x.length) void controller.evaluate();
        });
      }
    },
    // New hazards ahead go to the coach once each (only while riding and if the coach is connected).
    onNewHazards(fresh, status) {
      if (controller && controller.isActive()) getService("coach")?.liveAlert(fresh, status);
    },
    drawProposal(coords) {
      const src = appRefs.map?.getSource("proposal") as GeoJSONSource | undefined;
      if (src) src.setData(proposalData(coords));
    },
    setRider(p) {
      const map = appRefs.map;
      if (!p || !map) { if (markers.rider) markers.rider.remove(); markers.rider = null; return; }
      if (!markers.rider) {
        const el = document.createElement("div");
        el.className = "rider-dot";
        el.title = "You";
        markers.rider = new mapboxgl.Marker({ element: el }).setLngLat(p).addTo(map);
      } else markers.rider.setLngLat(p);
    },
    setObstacles(obstacles: readonly Obstacle[], onRemove) {
      markers.obstacles.splice(0).forEach((m) => m.remove());
      const map = appRefs.map;
      if (!map) return;
      for (const o of obstacles) {
        const el = document.createElement("div");
        el.className = "obstacle-chip";
        el.title = `${o.label} (tap to remove)`;
        el.textContent = OBSTACLE_KINDS[o.kind].emoji;
        el.addEventListener("click", (e) => { e.stopPropagation(); onRemove(o.id); });
        markers.obstacles.push(new mapboxgl.Marker({ element: el }).setLngLat(o.p).addTo(map));
      }
    },
    flyTo(p, zoom) { appRefs.map?.flyTo({ center: p, zoom }); },
  };
  controller = new LiveController(deps);
  return controller;
}

export function LiveSession() {
  const [{ controller, markers, demo }] = useState(() => {
    const markers = { rider: null as Marker | null, obstacles: [] as Marker[] };
    const demo = typeof location !== "undefined" && new URLSearchParams(location.search).has("demo");
    return { controller: makeController(markers, demo), markers, demo };
  });
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const route = useAppState(selectedRoute);
  const mapReady = useAppState((s) => s.mapReady);
  const mapStyleVersion = useAppState((s) => s.mapStyleVersion);

  // The "live" service (the original's live object, used by the coach, planner and conditions).
  useEffect(() => {
    const api: LiveService = {
      status: () => controller.status(),
      propose: (hazardId, strategy, note) => controller.proposeWithNote(hazardId, strategy, note),
      note: (text) => controller.note(text),
      isActive: () => controller.isActive(),
      // Called after each live-weather refresh (app.js loadLive, lines 985-988): during a session the
      // LTA incidents are reloaded first, then the route ahead is re-checked.
      evaluate: () => {
        if (!controller.isActive()) { void controller.evaluate(); return; }
        void loadIncidents(CFG.COACH_URL).then((x) => {
          setAppState({ incidents: x });
          void controller.evaluate();
        });
      },
      routeChanged: () => controller.routeChanged(),
    };
    const off = registerService("live", api);
    if (demo) window.liveDemo = { obstacleAtKm: (km, kind) => controller.obstacleAtKm(km, kind), status: () => controller.status() };
    return () => {
      off();
      controller.dispose();
      markers.rider?.remove(); markers.rider = null;
      markers.obstacles.splice(0).forEach((m) => m.remove());
      if (demo) delete window.liveDemo;
    };
  }, [controller, markers, demo]);

  // The dashed proposal line: added after every style load (theme switches call setStyle).
  useEffect(() => {
    const map = appRefs.map;
    if (!mapReady || !map) return;
    if (!map.getSource("proposal")) {
      map.addSource("proposal", { type: "geojson", data: proposalData(controller.getView().proposal?.coords ?? null) });
      map.addLayer({
        id: "proposal", type: "line", source: "proposal",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#16a34a", "line-width": 5, "line-opacity": 0.9, "line-dasharray": [1.2, 1.2] },
      });
    }
    controller.redrawMap();
  }, [controller, mapReady, mapStyleVersion]);

  const onReport = (e: ChangeEvent<HTMLSelectElement>) => {
    const kind = e.target.value;
    if (kind) controller.reportHere(kind);
  };

  const p = view.proposal;
  return (
    <InSlot name="live.box">
      <div id="liveBox" className="live-box" hidden={!route}>
        <div className="sub-head">
          <h3>Live session</h3>
          <span id="liveMeta" className="meta">{metaText(view.active, view.meta.doneM, view.meta.remainingM, view.simulated)}</span>
        </div>
        <p className="hint" id="liveHint">{hintText(view.hint, view.active, view.onRoute)}</p>
        <div className="live-actions">
          <button type="button" className="primary" id="liveStart" hidden={view.active} onClick={() => controller.start()}>Start session</button>
          <button type="button" className="secondary" id="liveSim" hidden={view.active || !demo} onClick={() => controller.start({ simulate: true })}>Simulate (demo)</button>
          <button type="button" className="secondary" id="liveStop" hidden={!view.active} onClick={() => controller.stop("Session ended.")}>End session</button>
          <label className="sr-only" htmlFor="liveReport">Report an obstacle</label>
          <select id="liveReport" className="live-report" value="" onChange={onReport}>
            <option value="">Report obstacle…</option>
            <option value="closed">⛔ Road or path closed</option>
            <option value="flooded">🌊 Flooded</option>
            <option value="works">🚧 Construction</option>
            <option value="other">⚠️ Other obstacle</option>
          </select>
        </div>
        <div id="liveAlert" aria-live="polite">
          {view.hazards.length > 0 && (
            <ul className="hazards">
              {view.hazards.map((h, i) => (
                <li key={`${h.id}:${i}`} className={`hz ${h.severity}`}>
                  <span>{hazardEmoji(h)}</span>
                  <span>{h.label}</span>
                  <span className="dist">{aheadText(h.aheadM)}</span>
                </li>
              ))}
            </ul>
          )}
          {view.busyText && <p className="hint">{view.busyText}</p>}
          {p && (
            <div className={`proposal ${p.kind}`}>
              <p>{p.summary}</p>
              {p.note && <p className="hint">{p.note}</p>}
              <div className="row">
                <button type="button" className="primary" data-act="accept" onClick={() => controller.accept()}>{p.route ? "Accept new route" : "Show me the way"}</button>
                <button type="button" className="secondary" data-act="keep" onClick={() => controller.keep()}>{p.route ? "Keep my route" : "Dismiss"}</button>
              </div>
            </div>
          )}
        </div>
        <LiveHeartRateSlot />
      </div>
    </InSlot>
  );
}
