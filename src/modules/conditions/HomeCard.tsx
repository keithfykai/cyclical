// The Getting home card (app.html #homeCard; app.js lines ~626-858). From the finish (the start,
// for a loop): a ride or run home as a cool-down, public transport directions, the nearest bus
// stops with live arrivals, and taxis nearby. The live feeds show the situation now, not at the
// finish time, so the card says so and refreshes every minute. Hidden in swim mode.
import { useCallback, useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import * as L from "../../lib/index.ts";
import type { BusService, LngLat, NearStop } from "../../lib/index.ts";
import { appRefs, finishPlace, getAppState, selectedRoute, setAppState, useAppState, useService } from "../../app/store.ts";
import { MODES } from "../../app/constants.ts";
import type { Mode } from "../../app/types.ts";
import { Card } from "../../shared/Card.tsx";
import { isPhone } from "../../shared/html.ts";
import { errMsg, fetchArrivals, fetchTaxis } from "./data.ts";
import { STOP_RADIUS, TAXI_RADIUS, homeHint, homeLegKey, homeLegText, kmText, pickStops, transitLink } from "./derive.ts";
import { useHomeLegLine, useHomeMarker } from "./mapLayers.ts";

type Settled<T> = { ok: true; value: T } | { ok: false; error: string };
interface LiveTransport {
  stops: NearStop[];
  arrivals: Settled<BusService[]>[];
  taxis: Settled<[number, number][]>;
  at: Date;
}

const settle = <T,>(p: Promise<T>): Promise<Settled<T>> =>
  p.then((value) => ({ ok: true as const, value }), (e: unknown) => ({ ok: false as const, error: errMsg(e) }));

// ---------- Ride or run home ----------

function HomeLeg({ f, mode }: { f: LngLat; mode: "ride" | "run" }) {
  const home = useAppState((s) => s.home);
  const leg = useAppState((s) => s.homeLeg);
  const route = useAppState(selectedRoute);
  const prefs = useAppState((s) => s.prefs);
  const targetKm = useAppState((s) => s.target.distanceKm);
  if (!home) return null;
  const M = MODES[mode];
  const transit = <a href={transitLink(f, home.p)} target="_blank" rel="noopener">Bus and MRT directions ↗</a>;
  if (L.haversine(f, home.p) < 200) {
    return <div className="home-leg"><span className="big">🏠 You finish at home.</span></div>;
  }
  const key = homeLegKey(mode, f, home.p);
  if (!leg || leg.key !== key) return <p className="hint">Working out your {M.verb} home…</p>;
  if ("error" in leg) {
    return <div className="home-leg"><span className="detail">No {M.noun} route home was found.</span><span>{transit}</span></div>;
  }
  const t = homeLegText({ mode, distanceM: leg.distance, route, targetKm, speedKmh: prefs.speedKmh, paceText: prefs.paceText });
  const show = () => {
    const map = appRefs.map;
    if (!map) return;
    const b = new mapboxgl.LngLatBounds();
    leg.coords.forEach((c) => b.extend(c));
    map.fitBounds(b, { padding: isPhone() ? 30 : 60, duration: 800 });
  };
  return (
    <div className="home-leg">
      <span className="big">{t.big}</span>
      <span className="detail">{t.detail}</span>
      <span className="detail">{transit}</span>
      <button type="button" className="secondary" id="homeShow" onClick={show}>Show on map</button>
    </div>
  );
}

/** Works out the route home whenever the activity, finish or home changes (app.js renderHomeLeg). */
function useHomeLegRouting(mode: Mode, f: LngLat | null, home: LngLat | null): void {
  const planner = useService("planner");
  const key = f && home && mode !== "swim" ? homeLegKey(mode, f, home) : null;
  useEffect(() => {
    if (!key || !f || !home || mode === "swim" || !planner) return;
    if (L.haversine(f, home) < 200) return;
    const cur = getAppState().homeLeg;
    if (cur && cur.key === key) return;
    let cancelled = false; // the finish, home or activity changed meanwhile
    planner.directions([f, home], MODES[mode].profile ?? undefined).then(
      (r) => { if (!cancelled) setAppState({ homeLeg: { key, coords: r.coords, distance: r.distance } }); },
      (err: unknown) => { if (!cancelled) setAppState({ homeLeg: { key, error: errMsg(err) } }); },
    );
    return () => { cancelled = true; };
    // f and home are captured through key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, planner]);
}

// ---------- Live buses and taxis ----------

function Buses({ data }: { data: LiveTransport | null }) {
  const busStops = useAppState((s) => s.busStops);
  const busStopsError = useAppState((s) => s.busStopsError);
  const head = <h3>Buses near your finish</h3>;
  if (!busStops) {
    return <div className="weather-block">{head}<p className="hint">{busStopsError ? `Could not load bus stops: ${busStopsError}` : "Loading bus stops…"}</p></div>;
  }
  if (!data) return null;
  if (!data.stops.length) {
    return <div className="weather-block">{head}<p className="hint">No bus stops within {STOP_RADIUS} m.</p></div>;
  }
  const when = (m: number) => (m === 0 ? "Arr" : `${m} min`);
  return (
    <div className="weather-block">{head}
      {data.stops.map((s, i) => {
        const res = data.arrivals[i];
        let body;
        if (!res.ok) body = <p className="hint">Live arrivals unavailable: {res.error}</p>;
        else {
          const rows = L.nextBuses(res.value);
          body = rows.length
            ? <ul className="bus-list">{rows.map((b) => (
                <li key={b.no}><span className="bus-no">{b.no}</span>
                  <span className="bus-when">{b.mins.map(when).join(", ")}</span>
                  <span className={`bus-load${b.load === "Packed" ? " packed" : ""}`}>{b.load}{b.accessible ? " ♿" : ""}</span></li>
              ))}</ul>
            : <p className="hint">No buses due right now. Some services, such as those into parks, run only at weekends or certain hours.</p>;
        }
        return (
          <div className="stop" key={s.code}>
            <div className="stop-head"><strong>🚏 {s.name}</strong><span className="dist">{kmText(s.d)} · {L.walkMinutes(s.d)} min walk</span></div>
            <span className="hint">{s.road}{s.road ? " · " : ""}stop {s.code}</span>{body}
          </div>
        );
      })}
    </div>
  );
}

function Taxis({ f, data }: { f: LngLat; data: LiveTransport | null }) {
  if (!data) return null;
  const head = <h3>Taxis</h3>;
  if (!data.taxis.ok) {
    return <div className="weather-block">{head}<p className="hint">Taxi availability unavailable: {data.taxis.error}</p></div>;
  }
  const t = L.taxisNear(data.taxis.value, f, TAXI_RADIUS);
  const closest = t.nearest === null ? ""
    : ` Closest about ${kmText(t.nearest)} away${t.nearest <= 1500 ? `, a ${L.walkMinutes(t.nearest)} min walk` : ""}.`;
  return (
    <div className="weather-block">{head}
      <p className="taxi-line">🚕 <b>{t.count}</b> free within 1 km: <b>{L.taxiLevel(t.count)}</b>.{closest}</p>
    </div>
  );
}

// ---------- The card ----------

export function HomeCard() {
  const mode = useAppState((s) => s.mode);
  const start = useAppState((s) => s.start);
  const end = useAppState((s) => s.end);
  const home = useAppState((s) => s.home);
  const busStops = useAppState((s) => s.busStops);
  const busStopsError = useAppState((s) => s.busStopsError);
  const mapReady = useAppState((s) => s.mapReady);
  const styleVersion = useAppState((s) => s.mapStyleVersion);
  const leg = useAppState((s) => s.homeLeg);
  const finish = useAppState(finishPlace);
  const f = finish ? finish.p : null;
  const swim = mode === "swim";

  const signedIn = useAppState((s) => !!s.user);
  const account = useService("account");

  useHomeMarker(home ? home.p : null, mapReady);
  useHomeLegRouting(mode, f, home ? home.p : null);
  const legKey = f && home && !swim ? homeLegKey(mode, f, home.p) : null;
  const lineCoords = legKey && leg && leg.key === legKey && "coords" in leg && home && f && L.haversine(f, home.p) >= 200
    ? leg.coords : null;
  useHomeLegLine(lineCoords, mapReady, styleVersion);

  // Live buses and taxis (app.js refreshLive): on finish, activity or bus-stop changes, and every minute.
  const [transport, setTransport] = useState<LiveTransport | null>(null);
  const token = useRef(0);
  const refresh = useCallback(async () => {
    const s = getAppState();
    const fin = finishPlace(s);
    const my = ++token.current;
    if (!fin || s.mode === "swim") { setTransport(null); return; }
    const fp = fin.p;
    // Check up to 4 nearby stops: the closest ones are sometimes served only at weekends.
    const near = s.busStops ? L.nearestStops(s.busStops, fp, STOP_RADIUS, 4) : [];
    const [arrivals, taxis] = await Promise.all([
      Promise.all(near.map((st) => settle(fetchArrivals(st.code)))),
      settle(fetchTaxis()),
    ]);
    if (my !== token.current) return; // a newer refresh is on its way
    const pick = pickStops(arrivals.map((a) => a.ok && L.nextBuses(a.value).length > 0));
    setTransport({ stops: pick.map((i) => near[i]), arrivals: pick.map((i) => arrivals[i]), taxis, at: new Date() });
  }, []);
  useEffect(() => { void refresh(); }, [refresh, f, mode, busStops, busStopsError]);
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = getAppState();
      if (!document.hidden && s.mode !== "swim" && !s.collapsed.homeCard) void refresh();
    }, 60 * 1000);
    return () => clearInterval(id);
  }, [refresh]);

  const showLive = !!f && !swim;
  const updated = showLive && transport
    ? `Live ${transport.at.toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}` : "";

  return (
    <Card
      collapseKey="homeCard" id="homeCard" headingId="h-home" title="Getting home"
      step="🏠" stepIcon meta={updated} metaId="homeUpdated" hidden={swim}
    >
      {/* The address is set in the profile (account dialog); this card only shows it. */}
      <div className="home-saved">
        {home ? (
          <p><span className="pin pin-home" aria-hidden="true">H</span> <b>Home:</b> {home.label}{" "}
            <button type="button" className="link-btn" onClick={() => account?.open()}>{signedIn ? "Change in profile" : "Sign in to change"}</button>
          </p>
        ) : (
          <p className="hint">
            {signedIn ? "Add your home address in your profile to see your ride or run home." : "Sign in and add your home address in your profile to see your ride or run home."}{" "}
            <button type="button" className="link-btn" onClick={() => account?.open()}>{signedIn ? "Open profile" : "Sign in"}</button>
          </p>
        )}
      </div>
      <p className="hint" id="homeHint">{homeHint(start, end)}</p>
      <div id="homeLeg">{f && !swim && <HomeLeg f={f} mode={mode as "ride" | "run"} />}</div>
      <div id="homeBus">{showLive && <Buses data={transport} />}</div>
      <div id="homeTaxi">{showLive && <Taxis f={f} data={transport} />}</div>
      <p className="hint" id="homeBikeNote" hidden={mode !== "ride" || !f}>🚲 Bikes can go on buses and trains only if they fit within 120 × 70 × 40 cm (foldables, folded). A full-size road or tri bike won't, so plan to ride home or book a larger taxi. <a href="https://www.lta.gov.sg/content/ltagov/en/getting_around/active_mobility/rules_and_public_education.html" target="_blank" rel="noopener">LTA rules ↗</a></p>
      <p className="source">Live now, not at your finish time: check again when you're done. Bus arrivals from <a href="https://arrivelah2.busrouter.sg" target="_blank" rel="noopener">arrivelah</a> (community-run, LTA data), taxis from <a href="https://data.gov.sg" target="_blank" rel="noopener">data.gov.sg</a>. They refresh every minute.</p>
    </Card>
  );
}
