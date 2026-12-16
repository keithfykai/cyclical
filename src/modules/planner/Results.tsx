// Inside the shell's #results card: the top-3 route list (app.js renderRouteList, 1467-1496) and the
// elevation profile with Download GPX (drawProfile and #gpx, 1553-1602).
import { useEffect, useRef } from "react";
import * as L from "../../lib/index.ts";
import type { Route } from "../../app/types.ts";
import { MODES } from "../../app/constants.ts";
import { selectedRoute, useAppState } from "../../app/store.ts";
import { InSlot } from "../../app/slots.tsx";
import { selectRoute } from "./actions.ts";
import { css } from "./mapView.ts";
import { lapLabel } from "./longRide.ts";
import { useLocal } from "./plannerStore.ts";

function RouteItem({ r, i, selected, speed, pace }: { r: Route; i: number; selected: boolean; speed: number; pace: number }) {
  const km = r.distance / 1000;
  const isRun = r.mode === "run";
  const pct = Math.round(r.coverage * 100);
  const time = isRun ? L.formatDuration((km * pace) / 60) : L.formatDuration(km / speed);
  const showBar = !isRun || r.sheltered;
  const laps = lapLabel(r);
  return (
    <li>
      <button type="button" className="route" aria-pressed={selected ? "true" : "false"} onClick={() => selectRoute(i)}>
        <span className="rank">{String.fromCharCode(65 + i)}</span>
        <span className="main">{laps ? `${laps} · ${km.toFixed(1)} km · ↑${Math.round(r.gain)} m` : `${km.toFixed(1)} km · ↑${Math.round(r.gain)} m`}</span>
        <span className="sub stats">
          <span>{laps ? `${time} in total` : time}</span>
          {isRun ? (
            <>
              <span>{`at ${L.formatPace(pace)} /km`}</span>
              {r.sheltered && <span>{`${pct}% sheltered`}</span>}
            </>
          ) : (
            <>
              <span>{`${Math.round((r.pathCov ?? r.coverage) * 100)}% on cycling paths`}</span>
              {r.roadCov != null && <span>{`${Math.round(r.roadCov * 100)}% on main roads`}</span>}
            </>
          )}
          {r.climb && <span>{`via ${r.climb}`}</span>}
          {r.retrace > 0.15 && <span>{`${Math.round(r.retrace * 100)}% covered twice`}</span>}
        </span>
        {showBar && (
          <span className={`cov-bar${r.sheltered ? " shelter" : ""}`} aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
        )}
      </button>
    </li>
  );
}

export function RouteList() {
  const routes = useAppState((s) => s.routes);
  const selected = useAppState((s) => s.selected);
  const speedKmh = useAppState((s) => s.prefs.speedKmh);
  const paceText = useAppState((s) => s.prefs.paceText);
  const speed = Math.max(5, speedKmh || 22);
  const pace = L.parsePace(paceText) || 6;
  const note = useLocal((s) => s.resultNote);
  return (
    <>
      <ol className="routes" id="routeList">
        {routes.map((r, i) => <RouteItem key={i} r={r} i={i} selected={i === selected} speed={speed} pace={pace} />)}
      </ol>
      {note && <p className="hint" id="resultNote">{note}</p>}
    </>
  );
}

function drawProfile(cv: HTMLCanvasElement, r: Route | null): void {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 340, h = 120;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!r) return;
  const elev = r.elev.map((v) => (Number.isFinite(v) ? v : 0));
  const lo = Math.min(...elev), hi = Math.max(...elev);
  const top = Math.max(hi, lo + 20);
  const padL = 34, padB = 18, padT = 6;
  const X = (d: number) => padL + (d / r.distance) * (w - padL - 4);
  const Y = (v: number) => padT + (1 - (v - lo) / (top - lo)) * (h - padT - padB);
  g.strokeStyle = css("--line"); g.lineWidth = 1;
  g.fillStyle = css("--muted"); g.font = `11px ${css("--font-data")}`;
  g.textAlign = "right"; g.textBaseline = "middle";
  for (const v of [lo, (lo + top) / 2, top]) {
    g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(w - 4, Y(v)); g.stroke();
    g.fillText(`${Math.round(v)}`, padL - 4, Y(v));
  }
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  const km = r.distance / 1000, step = km > 60 ? 20 : km > 25 ? 10 : km > 10 ? 5 : 2;
  for (let k = 0; k <= km; k += step) g.fillText(`${k}`, X(k * 1000), h - 4);
  g.beginPath();
  g.moveTo(X(0), Y(lo));
  r.samples.forEach((s, i) => g.lineTo(X(s.d), Y(elev[i])));
  g.lineTo(X(r.distance), Y(lo));
  g.closePath();
  g.globalAlpha = 0.25; g.fillStyle = css("--brand"); g.fill(); g.globalAlpha = 1;
  g.beginPath();
  r.samples.forEach((s, i) => (i ? g.lineTo(X(s.d), Y(elev[i])) : g.moveTo(X(s.d), Y(elev[i]))));
  g.strokeStyle = css("--brand"); g.lineWidth = 2; g.stroke();
}

function profileMeta(r: Route): string {
  const elev = r.elev.map((v) => (Number.isFinite(v) ? v : 0));
  const lo = Math.min(...elev), hi = Math.max(...elev);
  return `↑${Math.round(r.gain)} m ↓${Math.round(r.loss)} m · ${Math.round(lo)}–${Math.round(hi)} m`;
}

// A lap option's GPX repeats the loop once per lap (repeatLaps), so a bike computer follows the
// whole ride and shows the full distance; the track name says how many laps it holds.
function downloadGpx(r: Route): void {
  const laps = lapLabel(r);
  const name = `Cyclical ${(r.distance / 1000).toFixed(1)} km ${MODES[r.mode].verb}${laps ? ` (${laps})` : ""}`;
  const blob = new Blob([L.toGPX(name, r.samples, r.elev)], { type: "application/gpx+xml" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `cyclical-${r.mode}-${(r.distance / 1000).toFixed(0)}km.gpx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function Elevation() {
  const route = useAppState(selectedRoute);
  const theme = useAppState((s) => s.theme);
  const cv = useRef<HTMLCanvasElement>(null);
  // The original kept the last route's meta text when there was none (the card is hidden then).
  const lastMeta = useRef("");
  if (route) lastMeta.current = profileMeta(route);

  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    drawProfile(el, route);
    const onResize = () => drawProfile(el, route);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [route, theme]);

  return (
    <>
      <div className="sub-head"><h3>Elevation</h3><span id="profileMeta" className="meta">{lastMeta.current}</span></div>
      <canvas id="profile" ref={cv} height="120" aria-label="Elevation profile of the selected route" />
      <button type="button" className="secondary" id="gpx" onClick={() => { if (route) downloadGpx(route); }}>Download GPX</button>
    </>
  );
}

export function ResultsSlots() {
  return (
    <>
      <InSlot name="planner.routes"><RouteList /></InSlot>
      <InSlot name="planner.elevation"><Elevation /></InSlot>
    </>
  );
}
