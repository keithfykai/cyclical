// "How your training is going" on the home page: the score, what the latest workout did to it, each
// part with its reason, and what to do next. The rules are in assessment.ts; it re-scores whenever
// a workout syncs, a session is ticked or the plan changes.
import { useEffect, useMemo, useState } from "react";
import { getService, useAppState } from "../../app/store.ts";
import { allPlanSessions } from "../../lib/coach.ts";
import { Card } from "../../shared/Card.tsx";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useTrainingData } from "../training/hooks.ts";
import { assess, latestEffect, scoreHistory } from "./assessment.ts";
import type { AssessmentInput } from "./assessment.ts";
import { dayLabel, sgDate } from "./calendar.ts";
import { Sparkline } from "./Sparkline.tsx";
import { useCoachPlan } from "./useCoachPlan.ts";
import "./progress.css";

export function Progress() {
  const plan = useCoachPlan();
  const connected = useAppState((s) => s.garmin.connected);
  const wellness = useAppState((s) => s.garmin.wellness);
  const { activities } = useTrainingData();
  const collapsed = useAppState((s) => !!s.collapsed.progressCard);
  const profile = coachProfileAndPlan().profile;
  const [hour, setHour] = useState(() => Math.floor(Date.now() / 3_600_000));
  useEffect(() => { const t = setInterval(() => setHour(Math.floor(Date.now() / 3_600_000)), 60_000); return () => clearInterval(t); }, []);
  // The coach edits the plan and profile in place, so key on their contents.
  const key = JSON.stringify([plan, profile]);
  const { a, effect, history } = useMemo(() => {
    const input: AssessmentInput = { activities, sessions: allPlanSessions(plan), profile, season: plan?.season ?? null, wellness, connected, now: Date.now() };
    return { a: assess(input), effect: latestEffect(input), history: scoreHistory(input) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see `key`; `hour` rolls the date over
  }, [activities, wellness, connected, key, hour]);

  return (
    <Card collapseKey="progressCard" id="progressCard" headingId="h-progress" title="How your training is going" step="📊" stepIcon meta={collapsed && a.score !== null ? `${a.score}/100` : undefined}>
      <div className="pg-score">
        <div className={`pg-num${a.tone ? ` t-${a.tone}` : ""}`}><b>{a.score ?? "–"}</b><small>/100</small></div>
        <div className="pg-verdict"><b>{a.verdict}</b><span>{a.next}</span></div>
      </div>
      {effect ? (
        <div className="pg-latest">
          <span><span className="hint">Latest workout, {dayLabel(effect.entry.date)}</span><br />{effect.text}</span>
          {effect.change !== null ? <b className={effect.change > 0 ? "t-good" : effect.change < 0 ? "t-warn" : ""}>{effect.change > 0 ? `+${effect.change}` : effect.change < 0 ? `−${-effect.change}` : "no change"}</b> : null}
        </div>
      ) : null}
      {history.length >= 3 ? (
        <div className="pg-trend">
          <Sparkline values={history.map((h) => h.score)} width={300} height={36} label={`Score after each of your last ${history.length} workouts, from ${history[0].score} to ${history[history.length - 1].score}`} />
          <span className="hint">After each of your last {history.length} workouts, since {dayLabel(sgDate(history[0].time))}</span>
        </div>
      ) : null}
      <ul className="pg-parts">
        {a.parts.map((p) => (
          <li key={p.key}>
            <div className="pg-part-head"><b>{p.label}</b><span className={p.tone ? `t-${p.tone}` : "hint"}>{p.score ?? "Not yet"}</span></div>
            <div className="pg-bar" aria-hidden="true"><i className={p.tone ? `b-${p.tone}` : ""} style={{ width: `${p.score ?? 0}%` }} /></div>
            <p>{p.text}</p>
          </li>
        ))}
      </ul>
      {!connected ? <p className="pg-line">Connect Garmin to add training load, fitness, race progress and recovery. <button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Open profile</button></p> : null}
      <p className="hint">A guide from your plan and Garmin data, not medical advice. It updates after every workout.</p>
    </Card>
  );
}
