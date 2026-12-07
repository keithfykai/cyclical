// ActiveSG pools and gyms (app.js 511-625): the swim-mode pools card, the gym button and panel on the
// map, the facility lists sorted by distance from the start, their map chips and popups.
import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { FacilityFeature, FacilityKind } from "../../app/types.ts";
import { appRefs, getAppState, useAppState } from "../../app/store.ts";
import { InSlot } from "../../app/slots.tsx";
import { Card } from "../../shared/Card.tsx";
import { escapeHtml, isPhone } from "../../shared/html.ts";
import { CROWD_URL, FACILITIES } from "./data.ts";
import { setGymPanel } from "./actions.ts";
import { setLocal, useLocal } from "./plannerStore.ts";

function facilityDirections(f: FacilityFeature): string {
  const [lng, lat] = f.geometry.coordinates;
  const start = getAppState().start;
  const origin = start ? `&origin=${start.p[1].toFixed(6)},${start.p[0].toFixed(6)}` : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}${origin}`;
}

function facilityLinksHtml(f: FacilityFeature): string {
  return `<a href="${facilityDirections(f)}" target="_blank" rel="noopener">Google Maps directions ↗</a>` +
    ` · <a href="${CROWD_URL}" target="_blank" rel="noopener">Live crowd ↗</a>`;
}

function facilityPopup(kind: FacilityKind, f: FacilityFeature): mapboxgl.Popup {
  const p = f.properties;
  const start = getAppState().start;
  const d = start ? ` · ${(L.haversine(start.p, f.geometry.coordinates) / 1000).toFixed(1)} km away` : "";
  return new mapboxgl.Popup({ offset: 18 })
    .setLngLat(f.geometry.coordinates)
    .setHTML(`<strong>${FACILITIES[kind].emoji} ${escapeHtml(p.name)}</strong>` +
      `${escapeHtml(p.address)}, Singapore ${escapeHtml(p.postal)}${d}<br>${facilityLinksHtml(f)}`);
}

/** The chips on the map while the layer toggle is on (app.js renderFacilityMarkers). */
function useFacilityMarkers(kind: FacilityKind): void {
  const geo = useAppState((s) => s.facilities[kind]);
  const on = useAppState((s) => (kind === "pool" ? s.layers.pools : s.layers.gyms));
  const mapReady = useAppState((s) => s.mapReady);
  useEffect(() => {
    const map = appRefs.map;
    if (!map || !mapReady || !geo || !on) return;
    const markers = geo.features.map((f) => {
      const el = document.createElement("div");
      el.className = `pool-chip chip-${kind}`;
      el.title = f.properties.name;
      el.textContent = FACILITIES[kind].emoji;
      el.addEventListener("click", (e) => { e.stopPropagation(); facilityPopup(kind, f).addTo(map); });
      // Gyms and pools often share a sports centre: nudge gym pins so both stay clickable.
      const offset: [number, number] = kind === "gym" ? [14, -14] : [0, 0];
      return new mapboxgl.Marker({ element: el, offset }).setLngLat(f.geometry.coordinates).addTo(map);
    });
    return () => markers.forEach((m) => m.remove());
  }, [kind, geo, on, mapReady]);
}

const DEFAULT_HINT: Record<FacilityKind, string> = {
  pool: "Set your location to sort pools by distance.",
  gym: "Set your start point to sort gyms by distance.",
};

/** The hint, list and (gyms) Show all button (app.js renderFacilityList). */
function FacilityList({ kind }: { kind: FacilityKind }) {
  const geo = useAppState((s) => s.facilities[kind]);
  const start = useAppState((s) => s.start);
  const startP = start ? start.p : null;
  const mode = useAppState((s) => s.mode);
  const error = useLocal((s) => s.facilityError[kind]);
  const showAll = useLocal((s) => s.gymShowAll);
  const F = FACILITIES[kind];
  const hintId = kind === "pool" ? "poolHint" : "gymHint";
  const listId = kind === "pool" ? "poolList" : "gymList";

  let hint = error || DEFAULT_HINT[kind];
  let rows: { f: FacilityFeature; d: number | null }[] = [];
  if (geo && !error) {
    rows = geo.features.map((f) => ({ f, d: startP ? L.haversine(startP, f.geometry.coordinates) : null }));
    if (startP) rows.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    const where = mode === "swim" ? "your location" : "your start point";
    hint = startP ? `Nearest first, by straight-line distance from ${where}.` : `Set ${where} to sort ${F.noun} by distance.`;
    const limit = kind === "gym" && !showAll ? F.limit : Infinity;
    rows = rows.slice(0, limit);
  }

  const onPick = (f: FacilityFeature) => {
    if (kind === "gym" && isPhone()) setGymPanel(false); // the panel covers the map on phones
    const map = appRefs.map;
    if (!map) return;
    map.flyTo({ center: f.geometry.coordinates, zoom: 15 });
    facilityPopup(kind, f).addTo(map);
  };

  return (
    <>
      <p className="hint" id={hintId}>{hint}</p>
      <ol className="pools" id={listId}>
        {rows.map(({ f, d }, i) => {
          const p = f.properties;
          return (
            <li className="pool" key={`${p.name}-${i}`}>
              <button type="button" onClick={() => onPick(f)}>{p.name}</button>
              <span className="dist">{d === null ? "" : `${(d / 1000).toFixed(1)} km`}</span>
              <span className="addr">{`${p.address ?? ""}, Singapore ${String(p.postal ?? "")}`}</span>
              <span className="go">
                <a href={facilityDirections(f)} target="_blank" rel="noopener">Google Maps directions ↗</a>
                {" · "}
                <a href={CROWD_URL} target="_blank" rel="noopener">Live crowd ↗</a>
              </span>
            </li>
          );
        })}
      </ol>
      {kind === "gym" && (
        <button
          type="button" className="secondary" id="gymMore"
          hidden={!geo || geo.features.length <= F.limit}
          onClick={() => setLocal({ gymShowAll: !showAll })}
        >
          {geo ? (showAll ? `Show nearest ${F.limit}` : `Show all ${geo.features.length} gyms`) : "Show all gyms"}
        </button>
      )}
    </>
  );
}

const countText = (kind: FacilityKind, n: number | undefined) => (n === undefined ? "" : `${n} ${FACILITIES[kind].noun}`);

export function PoolsCard() {
  const swim = useAppState((s) => s.mode === "swim");
  const n = useAppState((s) => s.facilities.pool?.features.length);
  useFacilityMarkers("pool");
  return (
    <Card collapseKey="poolsCard" id="poolsCard" headingId="h-pools" step="2" title="Public swimming pools" meta={countText("pool", n)} metaId="poolCount" hidden={!swim}>
      <FacilityList kind="pool" />
      <p className="hint">Public ActiveSG pools. For live crowd levels, use ActiveSG's <a href="https://activesg.gov.sg/gym-pool-crowd" target="_blank" rel="noopener">gym and pool crowd page</a>.</p>
    </Card>
  );
}

/** The dumbbell button on the map opens the gym panel and shows gym pins. */
export function Gyms() {
  const open = useAppState((s) => s.gymPanelOpen);
  const n = useAppState((s) => s.facilities.gym?.features.length);
  const btn = useRef<HTMLButtonElement>(null);
  useFacilityMarkers("gym");

  const close = () => { setGymPanel(false); btn.current?.focus(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && getAppState().gymPanelOpen) { setGymPanel(false); btn.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        ref={btn} type="button" className="map-fab" id="gymBtn" aria-expanded={open ? "true" : "false"} aria-controls="gymPanel"
        title="ActiveSG gyms" aria-label={open ? "Hide ActiveSG gyms" : "Show ActiveSG gyms"}
        onClick={() => setGymPanel(!getAppState().gymPanelOpen)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11" /></svg>
      </button>
      <Card
        collapseKey="gymPanel" collapsible={false} className="gym-panel" id="gymPanel" headingId="h-gyms"
        step="🏋️" stepIcon title="ActiveSG gyms" meta={countText("gym", n)} metaId="gymCount" hidden={!open}
        headExtra={
          <button type="button" className="icon-btn close-btn" id="gymClose" aria-label="Close gyms" onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        }
      >
        <FacilityList kind="gym" />
        <p className="hint">Live crowd levels are on ActiveSG's <a href="https://activesg.gov.sg/gym-pool-crowd" target="_blank" rel="noopener">gym and pool crowd page</a>. ActiveSG doesn't publish them as open data, so this app links there instead of showing the numbers.</p>
      </Card>
    </>
  );
}

export function FacilitySlots() {
  return (
    <>
      <InSlot name="planner.pools"><PoolsCard /></InSlot>
      <InSlot name="planner.gyms"><Gyms /></InSlot>
    </>
  );
}
