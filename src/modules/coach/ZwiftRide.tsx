// An indoor ride on Zwift: a similar workout from Zwift's library, the ride's exact steps, and a
// .zwo file of them to import. Used on plan cards and the Today card. Logic: lib/zwift.ts.
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/index.ts";

function download(s: PlanSession): void {
  const f = L.zwoFile(s);
  if (!f) return;
  const url = URL.createObjectURL(new Blob([f.xml], { type: "application/xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = f.filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ZwiftRide({ session, ftp }: { session: PlanSession; ftp?: number }) {
  const ride = L.rideSteps(session);
  if (!ride) return null;
  const match = L.matchZwift(session);
  return (
    <div className="zw">
      <b className="zw-head">Ride it on Zwift</b>
      {match ? (
        <p>
          Similar workout: <b>{match.workout.name}</b> ({match.workout.minutes} min), {match.workout.about}.
          {match.extra ? ` Then ride easily for about ${match.extra} min.` : ""} Find it by name under Workouts in Zwift.
        </p>
      ) : <p>No close match in our list of Zwift workouts, so use the file for this one.</p>}
      <div className="zw-acts"><button type="button" className="secondary small-btn" onClick={() => download(session)}>Download Zwift file</button></div>
      <details>
        <summary>Steps and how to import</summary>
        <ol className="zw-steps">{ride.steps.map((s, i) => <li key={i}>{L.stepText(s, ftp)}</li>)}</ol>
        <p>{ride.exact ? "These are your coach’s exact steps, in % of your FTP." : "Your plan doesn’t have exact steps for this ride, so these are made from its effort and length."} Check that your FTP is right in Zwift.</p>
        <p>On a Mac or PC, put the file in <b>Documents › Zwift › Workouts</b>, inside the folder named with your Zwift ID number, then restart Zwift. It’s under Workouts › Custom, and shows up on your other devices after they restart Zwift.</p>
      </details>
    </div>
  );
}
