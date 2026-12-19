// Training page, top: the plan in digestible pieces. This week (the main column) is a compact day
// list where each day opens for its details and buttons; the season, milestones and other weeks sit
// beside it; plan-check notes and the clear-plan button are folded away until wanted.
import { useState } from "react";
import { useService } from "../../app/store.ts";
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/index.ts";
import type { CoachEngine } from "./coachEngine.ts";
import { todaySG } from "./appContext.ts";
import { SPORT_EMOJI, TIME_LABEL, shortDay } from "./labels.ts";
import { ClearPlan } from "./ClearPlan.tsx";
import { GarminWorkout } from "./GarminWorkout.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { Milestones, Timeline } from "./SeasonCard.tsx";
import { SEASON_PHASE_LABEL, blockHours } from "./season.ts";
import { ZwiftRide } from "./ZwiftRide.tsx";
import { sendPlanToIntervals, useIntervals } from "../training/intervalsSync.ts";

const amount = (x: PlanSession) => [
  x.sport === "brick" ? [x.ride_km && `${x.ride_km} km ride`, x.run_km && `${x.run_km} km run`].filter(Boolean).join(" + ") : x.distance_km ? `${x.distance_km} km` : x.swim_m ? `${x.swim_m} m` : "",
  x.duration_min ? L.formatDuration(x.duration_min / 60) : "",
].filter(Boolean).join(" · ");

/** "Mon 14": the week's dates are in its header. */
const dayShort = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return `${t.toLocaleDateString("en-SG", { weekday: "short", timeZone: "UTC" })} ${t.getUTCDate()}`;
};

/** The whole top of the Training page. */
export function TrainingPlan({ engine }: { engine: CoachEngine }) {
  const plan = engine.currentPlan;
  const season = engine.season;
  const p = engine.s.profile || {};
  if (!plan || !plan.sessions.length) {
    return (
      <section className="card tp-empty">
        <h3>Your training plan</h3>
        <p>{p.race_date && !season ? "The coach maps out the weeks to your race, then plans your first week day by day." : "The coach plans your week day by day, around your race, your time and the weather."}</p>
        <button type="button" className="primary" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>Plan my training</button>
      </section>
    );
  }
  return (
    <div className="tp">
      <WeekPanel engine={engine} />
      <div className="tp-side">
        {season ? <SeasonPanel engine={engine} /> : null}
        <NextPanel engine={engine} />
      </div>
    </div>
  );
}

function WeekPanel({ engine }: { engine: CoachEngine }) {
  const plan = engine.currentPlan as L.Plan;
  const today = todaySG();
  const pr = L.planProgress(plan);
  const work = plan.sessions.filter((x) => x.sport !== "rest");
  const doneH = Math.round(work.filter((x) => x.done).reduce((t, x) => t + L.sessionMinutes(x), 0) / 6) / 10;
  const allH = Math.round(work.reduce((t, x) => t + L.sessionMinutes(x), 0) / 6) / 10;
  const issues = Array.isArray(plan.issues) ? plan.issues : [];
  const [first, last] = L.weekRange(plan);
  return (
    <section className="card tp-week" aria-labelledby="tp-week-h">
      <div className="tp-head">
        <div>
          <p className="tp-eyebrow">This week · {shortDay(first)} – {shortDay(last)}</p>
          <h3 id="tp-week-h">{plan.title}</h3>
          {plan.focus ? <p className="tp-focus">{plan.focus}</p> : null}
        </div>
        <div className="tp-progress" aria-label={`${pr.done} of ${pr.total} sessions done`}>
          <b>{pr.done}<span>/{pr.total}</span></b>
          <small>sessions done</small>
        </div>
      </div>
      <div className="tp-hours"><div className="pg-bar"><i style={{ width: `${allH ? Math.min(100, (doneH / allH) * 100) : 0}%` }} /></div><span>{doneH} of {allH} h</span></div>
      {issues.length ? (
        <details className="tp-notes">
          <summary>⚠️ {issues.length} note{issues.length === 1 ? "" : "s"} from the plan check</summary>
          <ul>{issues.map((t, k) => <li key={k}>{t}</li>)}</ul>
          <p className="hint">Ask the coach to fix them, or keep the week as it is.</p>
        </details>
      ) : null}
      <ol className="tp-days">
        {plan.sessions.map((x, j) => <DayRow key={`${x.date}-${j}`} engine={engine} x={x} j={j} today={today} />)}
      </ol>
      <div className="tp-acts">
        <button type="button" className="primary small-btn" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>Plan my next week</button>
        <SendToIntervals sessions={L.allPlanSessions(plan)} />
        <details className="tp-more">
          <summary>More</summary>
          <div className="tp-more-body"><ClearPlan engine={engine} title={plan.title} /></div>
        </details>
      </div>
    </section>
  );
}

/** One session: a single line, opening for its details and buttons. */
function DayRow({ engine, x, j, today }: { engine: CoachEngine; x: PlanSession; j: number; today: string }) {
  const conditions = useService("conditions");
  const wx = conditions?.cachedOutlook()?.find((o) => o.date === x.date);
  const rest = x.sport === "rest";
  const actions = L.sessionActions(x, !!engine.s.profile?.indoor_trainer);
  const where = L.settingLabel(x);
  const isToday = x.date === today;
  const past = x.date < today;
  const state = x.done ? "done" : rest ? "rest" : past ? "missed" : isToday ? "today" : "upcoming";
  const hasMore = !rest && (!!x.details || actions.length > 0 || !!x.indoor_ride || !!L.garminWorkout(x));
  const line = (
    <>
      <span className="tp-when">{isToday ? "Today" : dayShort(x.date)}</span>
      <span className="tp-icon" aria-hidden="true">{SPORT_EMOJI[x.sport] || "•"}</span>
      <span className="tp-what">
        <b>{rest ? "Rest day" : x.title}</b>
        <small>{[amount(x), x.intensity && !rest ? x.intensity.replace("_", " ") : "", where, x.time_of_day && !rest && x.time_of_day !== "any" ? TIME_LABEL[x.time_of_day] : ""].filter(Boolean).join(" · ")}</small>
      </span>
      {wx && L.sessionSetting(x) !== "indoor" && !rest ? <span className="tp-wx" title={wx.summary}>{L.weatherEmoji(wx.summary)}</span> : <span />}
    </>
  );
  return (
    <li className={`tp-day is-${state}`}>
      {!rest ? (
        <label className="tp-check" title={x.done ? "Done" : "Mark as done"}>
          <input type="checkbox" checked={!!x.done} onChange={(e) => engine.setDone(j, e.target.checked)} aria-label={`${x.title}: done`} />
        </label>
      ) : <span className="tp-check" aria-hidden="true" />}
      {hasMore ? (
        <details className="tp-detail">
          <summary className="tp-line">{line}</summary>
          <div className="tp-body">
            {x.details ? <p>{x.details}</p> : null}
            {x.indoor_ride && !x.done ? <ZwiftRide session={x} ftp={engine.s.profile?.ftp_w} /> : null}
            {actions.length || (!x.done && L.garminWorkout(x)) ? (
              <div className="pd-actions">
                {actions.map((a, k) => <button type="button" className="secondary small-btn" key={k} onClick={() => engine.planAction("current", j, k)}>{a.label}</button>)}
                <GarminWorkout session={x} compact />
              </div>
            ) : null}
          </div>
        </details>
      ) : <div className="tp-line">{line}</div>}
    </li>
  );
}

function SeasonPanel({ engine }: { engine: CoachEngine }) {
  const season = engine.season as L.Season;
  const today = todaySG();
  const wk = L.seasonWeek(season, today);
  const [open, setOpen] = useState(false);
  return (
    <section className="card tp-season" aria-labelledby="tp-season-h">
      <div className="tp-side-head">
        <h3 id="tp-season-h">Season</h3>
        <span>{wk ? `Week ${wk.week} of ${wk.of}` : season.phases[0].start > today ? `Starts ${shortDay(season.phases[0].start)}` : "Season over"}</span>
      </div>
      <Timeline season={season} today={today} />
      <ul className="tp-legend" aria-hidden="true">
        {season.phases.map((p, i) => <li key={i} className={`ph-${p.phase}${p.start <= today && today <= p.end ? " is-now" : ""}`}>{SEASON_PHASE_LABEL[p.phase]}</li>)}
      </ul>
      {wk ? (
        <div className={`tp-phase ph-${wk.phase}`}>
          <b>{SEASON_PHASE_LABEL[wk.phase]} phase{wk.recovery ? " · recovery week" : ""}</b>
          {wk.hours !== undefined ? <span>About {wk.hours} h this week</span> : null}
          {wk.note || wk.focus ? <p>{wk.note || wk.focus}</p> : null}
        </div>
      ) : null}
      <button type="button" className="link-btn tp-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the phases" : "All phases"}</button>
      {open ? (
        <ol className="tp-phases">
          {season.phases.map((p, i) => (
            <li key={i} className={`ph-${p.phase}${p.start <= today && today <= p.end ? " is-now" : ""}`}>
              <div><b>{SEASON_PHASE_LABEL[p.phase]}</b><span>{blockHours(season, p.start, p.end, p.weekly_hours)}</span></div>
              <small>{shortDay(p.start)} – {shortDay(p.end)}</small>
              {p.focus ? <p>{p.focus}</p> : null}
            </li>
          ))}
          <li className="tp-phases-clear">
            <button type="button" className="link-btn" onClick={() => { if (window.confirm(`Clear "${season.title}"? Your weekly plans stay.`)) engine.clearSeason(); }}>Clear the season plan</button>
          </li>
        </ol>
      ) : null}
    </section>
  );
}

function NextPanel({ engine }: { engine: CoachEngine }) {
  const today = todaySG();
  const plan = engine.currentPlan as L.Plan;
  const first = L.weekRange(plan)[0];
  const ms = (engine.season?.milestones || []).filter((m) => m.date >= today).slice(0, 4);
  const next = engine.weeks.filter((w) => L.weekRange(w)[0] > first);
  const past = engine.weeks.filter((w) => L.weekRange(w)[0] < first).slice(-4).reverse();
  if (!ms.length && !next.length && !past.length) return null;
  return (
    <section className="card tp-next" aria-labelledby="tp-next-h">
      <div className="tp-side-head"><h3 id="tp-next-h">Coming up</h3></div>
      {ms.length ? <><p className="tp-sub">Key sessions and checks</p><Milestones list={ms} /></> : null}
      {next.length ? (
        <>
          <p className="tp-sub">Next weeks</p>
          {next.map((w) => {
            const start = L.weekRange(w)[0];
            return (
              <details key={start} className="week-item">
                <summary><span className="season-ms-date">{shortDay(start)}</span> {w.title} <small>· {L.formatDuration(L.weekHours(w))}</small></summary>
                <PlanCard engine={engine} plan={w} source={`week:${start}`} />
              </details>
            );
          })}
        </>
      ) : null}
      {past.length ? (
        <>
          <p className="tp-sub">Recent weeks</p>
          <ul className="season-ms">
            {past.map((w) => {
              const x = L.weekSummary(w);
              return <li key={x.week_start}><span className="season-ms-date">{shortDay(x.week_start)}</span> {x.done} of {x.sessions} done <small>· {x.done_h} of {x.planned_h} h</small></li>;
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** With Intervals.icu connected: send the coming rides and runs to its calendar (and on to devices). */
function SendToIntervals({ sessions }: { sessions: PlanSession[] }) {
  const iv = useIntervals();
  if (!iv.status?.connected) return null;
  return (
    <span className="pf-send">
      <button type="button" className="secondary small-btn" disabled={!!iv.busy} onClick={() => void sendPlanToIntervals(sessions, todaySG())}>
        {iv.busy === "sending" ? "Sending…" : "Send to Intervals.icu"}
      </button>
      {iv.note ? <span className="hint" role="status">{iv.note}</span> : null}
      {iv.error ? <span className="ch-error" role="alert">{iv.error}</span> : null}
    </span>
  );
}
