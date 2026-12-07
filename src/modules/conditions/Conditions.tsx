// Conditions module: port of app.js Getting home, Bail-out points, Weather and Live now (see
// ARCHITECTURE.md for the line ranges). Owns slots conditions.banner, conditions.bailouts,
// conditions.home and conditions.weather, draws the wx chips, bail-out chips, home pin and route
// home on the map, and registers the "conditions" service. Mounted once by AppShell.
import { useEffect, useMemo, useRef, useState } from "react";
import * as L from "../../lib/index.ts";
import type { Coord, LngLat } from "../../lib/index.ts";
import { InSlot } from "../../app/slots.tsx";
import {
  appRefs, getAppState, registerService, selectedRoute, setAppState, useAppState,
} from "../../app/store.ts";
import type { ConditionsService, WeatherOutlook } from "../../app/types.ts";
import {
  cachedOutlook, errMsg, fourDayOutlook, loadBusStops, loadLive, loadWeather, wxFetch,
} from "./data.ts";
import {
  bannerText, buildLive, livePoints, nearestArea, routeAreas, routeBailOuts, stopInfo, wetRegions, wx24Record,
} from "./derive.ts";
import { restoreHome, setHome } from "./home.ts";
import { useBailMarkers, useWxMarkers } from "./mapLayers.ts";
import { WeatherCard } from "./WeatherCard.tsx";
import { HomeCard } from "./HomeCard.tsx";
import { BailBox } from "./BailBox.tsx";

/** The coach's get_weather_outlook tool (app.js coachApi.weatherOutlook). */
async function weatherOutlook(): Promise<WeatherOutlook> {
  const out: Omit<WeatherOutlook, "note"> = {};
  try { out.four_day = await fourDayOutlook(); } catch (err) { out.four_day_error = errMsg(err); }
  const s = getAppState();
  const rec = wx24Record(s.wx24);
  if (rec) {
    out.next_24h = {
      general: rec.general.forecast.text,
      temp_c: `${rec.general.temperature.low}-${rec.general.temperature.high}`,
      periods: rec.periods.map((p) => ({
        period: p.timePeriod.text,
        by_region: Object.fromEntries(Object.entries(p.regions).map(([k, v]) => [k, v.text])),
      })),
    };
  }
  const live = s.liveSummary;
  if (live) {
    out.live_now = {
      checked_near: live.where,
      lightning_strikes_within_10km: live.strikes ? live.strikes.total : null,
      wettest_gauge_nearby: live.rain && live.rain.wettest ? `${live.rain.wettest.name}: ${L.rainLevel(live.rain.wettest.value)}` : null,
    };
  }
  return { ...out, note: "No forecast exists beyond the 4-day outlook." };
}

const service: ConditionsService = {
  wxFetch,
  fourDayOutlook,
  cachedOutlook,
  weatherOutlook,
  nearestArea: (p: Coord) => nearestArea(getAppState().wx2, p),
  liveData() {
    const { lightning, rain, flood } = getAppState().live;
    return { lightning, rain, floodTexts: flood ? L.floodTexts(flood.item && flood.item.readings) : [] };
  },
  nearestStop(p: Coord, maxDist: number) {
    const q = appRefs.stopGrid && L.nearestPoint(appRefs.stopGrid, p, maxDist);
    return q ? { p: [q[0], q[1]] as LngLat, code: q[2], name: stopInfo(getAppState().busStops, q[2]).name } : null;
  },
  stopInfo: (code: string) => stopInfo(getAppState().busStops, code),
  setHome,
};

export function Conditions() {
  const mode = useAppState((s) => s.mode);
  const start = useAppState((s) => s.start);
  const route = useAppState(selectedRoute);
  const live = useAppState((s) => s.live);
  const wx2 = useAppState((s) => s.wx2);
  const wx24 = useAppState((s) => s.wx24);
  const layers = useAppState((s) => s.layers);
  const mapReady = useAppState((s) => s.mapReady);
  const busStops = useAppState((s) => s.busStops);
  const bailOuts = useAppState((s) => s.bailOuts);
  const liveSummary = useAppState((s) => s.liveSummary);

  // ----- Service -----
  useEffect(() => registerService("conditions", service), []);

  // ----- Boot and timers (app.js 1752-1754, 1819-1825) -----
  const [wxErrors, setWxErrors] = useState<string[]>([]);
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return; // StrictMode runs effects twice in development
    booted.current = true;
    loadWeather().then(setWxErrors, (err: unknown) => setWxErrors([errMsg(err)]));
    restoreHome();
    void loadBusStops();
    loadLive().catch(() => {});
  }, []);
  useEffect(() => {
    const wx = window.setInterval(() => { loadWeather().then(setWxErrors, () => {}); }, 10 * 60 * 1000);
    // Live readings every 2 minutes, paused while the tab is in the background.
    const lv = window.setInterval(() => { if (!document.hidden) loadLive().catch(() => {}); }, 2 * 60 * 1000);
    return () => { clearInterval(wx); clearInterval(lv); };
  }, []);
  // The original showed load errors until the next renderWeather() (route selected, mode switched).
  const firstWxRender = useRef(true);
  useEffect(() => {
    if (firstWxRender.current) { firstWxRender.current = false; return; }
    setWxErrors([]);
  }, [route, mode]);

  // ----- Live now -----
  const startP = start ? start.p : null;
  const liveView = useMemo(() => {
    const { pts, where } = livePoints(route, mode, startP);
    return buildLive(live, pts, where);
  }, [live, route, mode, startP]);
  useEffect(() => {
    // As the original: with no readings at all, the last summary is kept.
    if (liveView) setAppState({ liveSummary: liveView.summary });
  }, [liveView]);

  // ----- Forecast along the route and the banner -----
  const areas = useMemo(() => routeAreas(route, wx2), [route, wx2]);
  const wetRegs = useMemo(() => wetRegions(route, wx24), [route, wx24]);
  const banner = bannerText(route, areas.wet, wetRegs, liveView ? liveView.summary : liveSummary);

  // ----- Bail-outs (computed once per route, once the bus stops are in) -----
  useEffect(() => {
    const next = route ? routeBailOuts(route, appRefs.stopGrid) : [];
    setAppState((s) => (s.bailOuts.length === 0 && next.length === 0 ? {} : { bailOuts: next }));
  }, [route, busStops]);

  // ----- Map -----
  useWxMarkers(wx2, layers.wx, mapReady);
  useBailMarkers(bailOuts, layers.bail && !!route, mapReady);

  return (
    <>
      <InSlot name="conditions.banner">
        <div className="banner" id="wetBanner" hidden={!banner}>{banner}</div>
      </InSlot>
      <InSlot name="conditions.bailouts"><BailBox bails={route ? bailOuts : []} /></InSlot>
      <InSlot name="conditions.home"><HomeCard /></InSlot>
      <InSlot name="conditions.weather">
        <WeatherCard live={liveView} liveErrors={live.errors} areas={areas} errors={wxErrors} />
      </InSlot>
    </>
  );
}
