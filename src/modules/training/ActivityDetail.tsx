// Splits and GPS track for one Garmin activity, from its original FIT file (stored in IndexedDB by
// garminSync's enrichment). Opened from the Training card's "Recent activities" list.
import { useEffect, useState } from "react";
import { getActivityDetails } from "../../services/garmin/activityDetails.ts";
import type { ActivityDetails, TrainingActivity } from "../../services/garmin/types.ts";
import { formatDuration, formatPace, sportOf } from "./analytics.ts";
import { useTrackLayer } from "./trackLayer.ts";
import { openView } from "../../app/views.ts";

export function ActivityDetail({ activity, onClose }: { activity: TrainingActivity; onClose: () => void }) {
  const [details, setDetails] = useState<ActivityDetails | null | undefined>(undefined);
  const [showTrack, setShowTrack] = useState(true);

  useEffect(() => {
    let live = true;
    setDetails(undefined);
    getActivityDetails(activity.id).then((d) => { if (live) setDetails(d); });
    return () => { live = false; };
  }, [activity.id]);

  const points = showTrack && details?.routePoints.length ? details.routePoints : null;
  useTrackLayer(points, points ? activity.id : null);

  const ride = sportOf(activity.type) === "ride";
  const splits = details?.splits ?? [];
  const best = splits.length ? Math.min(...splits.filter((s) => s.distance >= 0.99).map((s) => s.pace)) : Infinity;

  return (
    <div className="tr-section tr-detail">
      <div className="sub-head">
        <h3>{activity.name}</h3>
        <button type="button" className="link-btn" onClick={onClose}>Close</button>
      </div>
      {details === undefined ? (
        <p className="hint">Loading…</p>
      ) : details === null ? (
        <p className="hint">
          No splits or GPS track for this activity yet. They're downloaded for outdoor runs and rides from the last 90
          days on each sync (up to 20 at a time).
        </p>
      ) : (
        <>
          {details.routePoints.length > 1 ? (
            <div className="tr-check">
              <button type="button" className="secondary small-btn" onClick={() => { setShowTrack(true); openView("routes"); }}>Show on the map</button>
              {showTrack ? <button type="button" className="link-btn" onClick={() => setShowTrack(false)}>Hide the track</button> : null}
            </div>
          ) : (
            <p className="hint">No GPS in this file (indoor, or GPS was off).</p>
          )}
          {splits.length > 0 && (
            <table className="tr-table tr-splits">
              <thead>
                <tr><th scope="col">km</th><th scope="col" className="num">{ride ? "Speed" : "Pace"}</th><th scope="col" className="num">HR</th><th scope="col" className="num">Elev</th></tr>
              </thead>
              <tbody>
                {splits.map((s) => (
                  <tr key={s.splitNumber} className={s.pace === best ? "best" : undefined}>
                    <th scope="row">{s.distance >= 0.99 ? s.splitNumber : `${s.splitNumber} (${s.distance.toFixed(2)})`}</th>
                    <td className="num">{ride ? `${(3600 / s.pace).toFixed(1)} km/h` : `${formatPace(s.pace)}/km`}</td>
                    <td className="num">{s.avgHeartRate ?? ""}</td>
                    <td className="num">{s.elevation != null ? `${s.elevation > 0 ? "+" : ""}${s.elevation} m` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="hint">
            {formatDuration(activity.duration)} total
            {Number.isFinite(best) ? ` · fastest km ${ride ? `${(3600 / best).toFixed(1)} km/h` : `${formatPace(best)}/km`}` : ""}
            . From the original Garmin file.
          </p>
        </>
      )}
    </div>
  );
}
