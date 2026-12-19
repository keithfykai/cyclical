// The race in detail (opened from the Dashboard's race ring): the predicted finish against the goal,
// other distances, and links. The prediction maths is training/analytics.ts.
import { useMemo } from "react";
import { getService, useAppState } from "../../app/store.ts";
import { openView } from "../../app/views.ts";
import * as L from "../../lib/index.ts";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { DAY_MS, bestBaseEffort, formatPace, predictRace, predictRuns, raceTarget } from "../training/analytics.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useTrainingData } from "../training/hooks.ts";
import { gapText, goalSeconds, likelyFinish, raceTime } from "./assessment.ts";
import { sgDate } from "./calendar.ts";
import "./progress.css";

const day = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-SG", { timeZone: "UTC", ...o });

function openProfile() {
  getCoachEngine().setOpen(true);
  getCoachEngine().setOpen(false); openView("profile");
}

export function Race() {
  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const { activities } = useTrainingData();
  const profile = coachProfileAndPlan().profile;
  const today = sgDate(Date.now());
  const key = JSON.stringify([profile?.race_name, profile?.race_type, profile?.race_distance_km, profile?.race_date, profile?.race_bike_elevation_m, profile?.goal]);
  const p = useMemo(() => {
    const now = Date.now();
    const target = raceTarget(profile);
    const likely = likelyFinish(target, activities, now);
    const base = bestBaseEffort(activities, now);
    return {
      target, likely, goal: goalSeconds(profile?.goal, target),
      before: likelyFinish(target, activities, now - 28 * DAY_MS),
      range: target?.legs ? predictRace(target, activities, now).tri?.total ?? null : null,
      runs: base ? predictRuns(base) : [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers the profile fields used
  }, [activities, key, today]);
  const { target, likely, goal, before, range } = p;
  const phase = L.trainingPhase(target?.date, today);
  const gap = likely && goal ? likely - goal : null;
  const faster = likely && before ? before - likely : 0;
  const over = phase?.phase === "done";

  return (
    <div className="pg-race">
      {target ? (
        <div className="pg-race-head">
          <b>{target.name}</b>
          <span className="hint">{[target.name !== target.typeLabel && target.typeLabel !== "Race" ? target.typeLabel : "", target.date ? day(target.date, { day: "numeric", month: "short", year: "numeric" }) : "", phase ? (over ? "race done" : phase.days === 0 ? "today!" : phase.days < 14 ? `${phase.days} day${phase.days === 1 ? "" : "s"} to go` : `${phase.weeks} weeks to go`) : ""].filter(Boolean).join(" · ")}</span>
        </div>
      ) : null}
      {target && likely && !over ? (
        <>
          <div className="pg-figs">
            <div><span>Predicted finish</span><b>{range && Math.round(range.best / 60) !== Math.round(range.likely / 60) ? `${raceTime(range.best)} – ${raceTime(range.likely)}` : raceTime(likely)}</b></div>
            {goal ? <div><span>Your goal</span><b>{raceTime(goal)}</b></div> : null}
            {target.sport === "run" && target.km ? <div><span>Pace</span><b>{formatPace(likely / target.km)}/km</b></div> : null}
          </div>
          <p className="pg-line">
            {gap !== null ? <b className={gap <= 0 ? "t-good" : gap / (goal as number) <= 0.05 ? "t-ok" : "t-warn"}>{gap <= 0 ? "On course for your goal." : `About ${gapText(gap)} to find.`}</b> : null}
            {Math.abs(faster) >= 30 ? ` ${gapText(Math.abs(faster))} ${faster > 0 ? "faster" : "slower"} than a month ago.` : ""}
            {gap === null && profile?.goal ? " Add a time to your goal, such as “sub 2 hours”, to compare." : ""}
          </p>
        </>
      ) : target && !over ? (
        <p className="pg-line">{!connected ? "Connect Garmin to see your predicted finish time." : target.legs || target.km ? "Not enough recent training in this sport to predict a time yet." : "Set the race type in My profile to get a prediction."}</p>
      ) : !target ? (
        <p className="pg-line">{p.runs.length ? "Predicted times from your recent runs:" : "No race set."}</p>
      ) : null}
      {p.runs.length && (!target || target.sport === "run") ? (
        <ul className="pg-runs">{p.runs.filter((r) => !target?.km || Math.abs(r.km - target.km) > 0.5).map((r) => <li key={r.key}><span>{r.label}</span><b>{raceTime(r.seconds)}</b></li>)}</ul>
      ) : null}
      <div className="pg-links">
        {!target || over ? <button type="button" className="link-btn" onClick={openProfile}>{over ? "Pick your next race" : "Pick a race"}</button> : null}
        {target && !connected ? <button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Connect Garmin</button> : null}
        {p.runs.length || likely ? <button type="button" className="link-btn" onClick={() => openView("training")}>How it’s worked out</button> : null}
      </div>
    </div>
  );
}

