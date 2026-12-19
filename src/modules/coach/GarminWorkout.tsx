// A planned ride or run as a Garmin workout file (.fit) to copy onto a watch or Edge. The full box
// (Today card) shows the steps and how to copy it; plan cards get just the button. Steps:
// lib/garminWorkout.ts; the file: services/garmin/workoutFit.ts (Garmin's FIT SDK, loaded on tap).
import { useState } from "react";
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/index.ts";

async function download(s: PlanSession): Promise<void> {
  const w = L.garminWorkout(s);
  if (!w) return;
  const { workoutFit } = await import("../../services/garmin/workoutFit.ts");
  const bytes = workoutFit(w);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.ant.fit" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = L.garminFilename(w);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DownloadButton({ session, label }: { session: PlanSession; label: string }) {
  const [state, setState] = useState<"" | "busy" | "failed">("");
  return (
    <>
      <button
        type="button" className="secondary small-btn" disabled={state === "busy"}
        onClick={() => { setState("busy"); download(session).then(() => setState(""), () => setState("failed")); }}
      >{label}</button>
      {state === "failed" ? <span className="gw-error" role="alert">Couldn’t make the file. Try again.</span> : null}
    </>
  );
}

export function GarminWorkout({ session, compact }: { session: PlanSession; compact?: boolean }) {
  const w = L.garminWorkout(session);
  if (!w || session.done) return null;
  if (compact) return <DownloadButton session={session} label="⌚ Garmin file" />;
  return (
    <div className="zw gw">
      <b className="zw-head">⌚ Do it on your Garmin</b>
      <p>
        A workout file your watch or Edge follows step by step, {w.steps.some((x) => x.kind === "step" && x.target.type === "power") ? "with power targets in % of your FTP" : "with heart-rate zone targets from your own zones"}.
        {w.leg === "ride" ? " It has the ride leg; run the rest by feel." : ""}
      </p>
      <div className="zw-acts"><DownloadButton session={session} label="Download for Garmin" /></div>
      <details>
        <summary>Steps and how to put it on your device</summary>
        <ol className="zw-steps">{L.garminStepText(w.steps).map((t, i) => <li key={i}>{t}</li>)}</ol>
        <p>{w.exact ? "These are your coach’s exact steps." : "Your plan doesn’t have exact steps for this session, so these are made from its effort and length."}</p>
        <p>Plug your Garmin into a computer with its cable. Copy the file into the <b>GARMIN › NewFiles</b> folder on it (on a Mac, use Garmin Express or the free Android File Transfer app if it doesn’t show up), then unplug it. On the watch it’s under <b>Training › Workouts</b> (or <b>Workouts</b> in the activity’s menu).</p>
        <p>Phones can’t copy files onto a Garmin, and Garmin only lets approved partner apps send workouts over the air.</p>
      </details>
    </div>
  );
}
