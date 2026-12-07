// Bail-out points (app.html #bailBox; app.js renderBailOuts, lines ~859-937): bus stops spaced
// along the selected route, for cutting a session short, listed under the routes and drawn as
// 🚏 chips (Map layers toggle). Tapping one shows its live arrivals.
import type { BailOut } from "../../lib/index.ts";
import { appRefs, selectedRoute, useAppState } from "../../app/store.ts";
import { BAIL, bailHint, stopInfo } from "./derive.ts";
import { bailPopup } from "./mapLayers.ts";

export function BailBox({ bails }: { bails: BailOut[] }) {
  const route = useAppState(selectedRoute);
  const busStops = useAppState((s) => s.busStops);
  const busStopsError = useAppState((s) => s.busStopsError);
  if (!route || !BAIL[route.mode]) return <div id="bailBox" hidden />;
  const loaded = !!busStops;
  const hint = !loaded
    ? (busStopsError ? `Bus stops unavailable: ${busStopsError}` : "Loading bus stops…")
    : bailHint(bails.length, route.mode === "run");
  return (
    <div id="bailBox">
      <div className="sub-head"><h3>Bail-out points</h3><span id="bailMeta" className="meta">{loaded && bails.length ? `${bails.length} stops` : ""}</span></div>
      <p className="hint" id="bailHint">{hint}</p>
      <ol className="pools bail-list" id="bailList">
        {loaded && bails.map((b) => {
          const info = stopInfo(busStops, b.code);
          return (
            <li className="pool" key={b.code}>
              <button type="button" onClick={() => { appRefs.map?.flyTo({ center: b.p, zoom: 15 }); bailPopup(b); }}>
                km {(b.d / 1000).toFixed(1)} · {info.name}
              </button>
              <span className="dist">{Math.round(b.off)} m off</span>
              <span className="addr">{info.road}{info.road ? " · " : ""}stop {b.code}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
