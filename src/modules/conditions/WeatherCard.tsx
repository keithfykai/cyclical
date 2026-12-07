// The Weather card (app.html h-wx; app.js renderNow, renderLive, renderWeather, lines ~1006-1160):
// now near the start, Live now (lightning, rain gauges, flood alerts), the 2-hour forecast along
// the route (or the island's wet areas) and the 24-hour table for the route's regions.
import type { ReactNode } from "react";
import * as L from "../../lib/index.ts";
import { selectedRoute, useAppState } from "../../app/store.ts";
import { SG_CENTRE } from "../../app/constants.ts";
import { Card } from "../../shared/Card.tsx";
import { forecast2h, nowForecast, routeRegions, shortForecast, wx24Record } from "./derive.ts";
import type { LiveView } from "./derive.ts";

export interface WeatherCardProps {
  live: LiveView | null;
  liveErrors: string[];
  areas: { names: string[]; wet: string[] };
  errors: string[];
}

function LiveNow({ live, errors }: { live: LiveView | null; errors: string[] }) {
  if (!live) {
    return errors.length ? <p className="status error">Live readings unavailable: {errors.join("; ")}</p> : null;
  }
  return (
    <div className="weather-block">
      <h3>Live now{live.stamp}</h3>
      {live.lightning && (
        <p className="banner">⚡ Lightning nearby. Stay off the bike, out of the pool and off open ground until 30 minutes after the last strike.</p>
      )}
      <ul className="wx-list">
        {live.rows.map((r, i) => (
          <li key={i} title={r.title || undefined}>
            <span className="emo" aria-hidden="true">{r.emo}</span><span>{r.label}</span>
            <span className={`fc ${r.wet ? "wet" : ""}`}>{r.text}</span>
          </li>
        ))}
      </ul>
      {errors.length > 0 && <p className="status error">Some live readings unavailable: {errors.join("; ")}</p>}
    </div>
  );
}

export function WeatherCard({ live, liveErrors, areas, errors }: WeatherCardProps) {
  const wx2 = useAppState((s) => s.wx2);
  const wx24 = useAppState((s) => s.wx24);
  const start = useAppState((s) => s.start);
  const route = useAppState(selectedRoute);

  const now = nowForecast(wx2, wx24, start ? start.p : null, SG_CENTRE);
  const { item, map: fc } = forecast2h(wx2);
  const rec = wx24Record(wx24);

  // Along the route, next 2 hours; or the island's wet areas when there's no route.
  let along: ReactNode = null;
  if (item) {
    if (route) {
      along = (
        <div className="weather-block"><h3>Along your route, next 2 hours</h3><ul className="wx-list">
          {areas.names.map((n) => {
            const t = fc.get(n) || "";
            return (
              <li key={n}><span className="emo" aria-hidden="true">{L.weatherEmoji(t)}</span><span>{n}</span>
                <span className={`fc ${L.isWet(t) ? "wet" : ""}`}>{shortForecast(t) || "No forecast"}</span></li>
            );
          })}
        </ul></div>
      );
    } else {
      const wet = [...fc.entries()].filter(([, t]) => L.isWet(t)).map(([a]) => a);
      along = (
        <p className="hint">
          {wet.length
            ? `🌧️ Wet weather in the next 2 hours around ${wet.slice(0, 6).join(", ")}${wet.length > 6 ? ` and ${wet.length - 6} more areas` : ""}.`
            : "☀️ No rain in the 2-hour forecast for any area."}
          {" "}Build a route to see the forecast along it.
        </p>
      );
    }
  }

  let day: ReactNode = null;
  if (rec) {
    const g = rec.general;
    const regions = routeRegions(route);
    day = (
      <div className="weather-block">
        <h3>Next 24 hours{route ? ", your route's regions" : ""}</h3>
        <p className="wx-general">
          <span>{L.weatherEmoji(g.forecast.text)} {g.forecast.text}</span>
          <span>🌡️ <b>{g.temperature.low}–{g.temperature.high}°C</b></span>
          <span>💧 <b>{g.relativeHumidity?.low}–{g.relativeHumidity?.high}%</b></span>
          <span>💨 <b>{g.wind?.direction} {g.wind?.speed.low}–{g.wind?.speed.high} km/h</b></span>
        </p>
        <div className="table-scroll"><table>
          <thead><tr><th>Period</th>{regions.map((r) => <th key={r}>{r[0].toUpperCase() + r.slice(1)}</th>)}</tr></thead>
          <tbody>
            {rec.periods.map((p, i) => (
              <tr key={i}><th>{p.timePeriod.text}</th>
                {regions.map((r) => {
                  const t = p.regions[r] ? p.regions[r].text : "";
                  return <td key={r} className={L.isWet(t) ? "wet" : ""}><span className="emo" aria-hidden="true">{L.weatherEmoji(t)}</span>{shortForecast(t)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    );
  }

  return (
    <Card
      collapseKey="h-wx" headingId="h-wx" title="Weather"
      step={now ? now.emoji : "⛅"} stepIcon stepId="wxHeadIcon"
      meta={(item && item.valid_period && item.valid_period.text) || ""} metaId="wxUpdated"
    >
      <div id="wxNow" className="wx-now">
        {now && (<>
          <span className="big" aria-hidden="true">{now.emoji}</span>
          <span className="what">{now.what}</span>
          <span className="detail">{now.detail}</span>
        </>)}
      </div>
      <div id="wxLive"><LiveNow live={live} errors={liveErrors} /></div>
      <div id="wxAlong">{along}</div>
      <div id="wx24">
        {day}
        {errors.length > 0 && <p className="status error">Weather unavailable: {errors.join("; ")}</p>}
      </div>
      <p className="source">From <a href="https://data.gov.sg" target="_blank" rel="noopener">data.gov.sg</a>: forecasts (NEA) refresh every 10 minutes, and live rain gauges, lightning (MSS) and flood alerts (PUB) every 2 minutes.</p>
    </Card>
  );
}
