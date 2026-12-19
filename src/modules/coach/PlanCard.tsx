// Plan cards in the coach chat and on My profile (coach.js planCard and planUpdateCard).
import * as L from "../../lib/index.ts";
import type { Plan, PlanChange } from "../../lib/index.ts";
import { useService } from "../../app/store.ts";
import type { CoachEngine, PlanSource } from "./coachEngine.ts";
import { SPORT_EMOJI, TIME_LABEL, shortDay } from "./labels.ts";
import { GarminWorkout } from "./GarminWorkout.tsx";
import { ZwiftRide } from "./ZwiftRide.tsx";
import "./season.css"; // .plan-issues

/**
 * Changes to the plan. A proposal (status "proposed") waits for Accept or Reject; older cards
 * without a status were applied straight away.
 */
export function PlanUpdateCard({ v, onSeePlan, onAccept, onReject, busy }: {
  v: { reason: string; changes: PlanChange[]; status?: "proposed" | "accepted" | "rejected" };
  onSeePlan: () => void; onAccept?: () => void; onReject?: () => void; busy?: boolean;
}) {
  const status = v.status ?? "accepted";
  const head = status === "proposed" ? "📝 Suggested changes" : status === "rejected" ? "Kept your plan" : "✓ Plan updated";
  return (
    <div className={`plan-card plan-update is-${status}`}>
      <div className="plan-head"><strong>{head}</strong>{v.reason ? <span>{v.reason}</span> : null}</div>
      <ul className="pu-list">
        {(v.changes || []).map((c, i) => (
          <li key={i}>
            <span className="pd-date">{shortDay(c.date)}</span>{" "}
            {c.from ? <><s>{c.from}</s> → </> : null}<b>{c.to}</b>
          </li>
        ))}
      </ul>
      {status === "proposed" ? (
        <>
          <p className="pu-note">Nothing changes until you accept.</p>
          <div className="pu-acts">
            <button type="button" className="primary small-btn" disabled={busy} onClick={onAccept}>Accept</button>
            <button type="button" className="secondary small-btn" disabled={busy} onClick={onReject}>Reject</button>
          </div>
        </>
      ) : status === "accepted" ? (
        <button type="button" className="secondary small-btn" data-goto="profile" onClick={onSeePlan}>See my plan</button>
      ) : null}
    </div>
  );
}

/**
 * `source` is the chat view index the plan came from, or "current" for the saved plan, which also
 * gets Done checkboxes.
 */
export function PlanCard({ engine, plan, source }: { engine: CoachEngine; plan: Plan; source: PlanSource }) {
  const conditions = useService("conditions");
  const outlook = conditions ? conditions.cachedOutlook() : null;
  const current = source === "current";
  return (
    <div className="plan-card">
      <div className="plan-head"><strong>{plan.title}</strong>{plan.focus ? <span>{plan.focus}</span> : null}</div>
      {Array.isArray(plan.issues) && plan.issues.length ? (
        <ul className="plan-issues" aria-label="Plan check notes">
          {plan.issues.map((t, k) => <li key={k}>⚠️ {t}</li>)}
        </ul>
      ) : null}
      <ol className="plan-days">
        {plan.sessions.map((x, j) => {
          const wx = outlook && outlook.find((o) => o.date === x.date);
          const facts = [
            x.distance_km && `${x.distance_km} km`,
            x.ride_km && `ride ${x.ride_km} km`,
            x.run_km && `run ${x.run_km} km`,
            x.swim_m && `${x.swim_m} m`,
            x.elevation_m && `↑${x.elevation_m} m`,
            x.duration_min && L.formatDuration(x.duration_min / 60),
            x.intensity && x.intensity.replace("_", " "),
          ].filter(Boolean).join(" · ");
          const actions = L.sessionActions(x, !!engine.s.profile?.indoor_trainer);
          const where = L.settingLabel(x);
          return (
            <li className={`plan-day sport-${x.sport}${x.done ? " is-done" : ""}`} key={`${x.date}-${j}`}>
              <div className="pd-top">
                <span className="pd-date">{shortDay(x.date)}{x.time_of_day && x.sport !== "rest" ? ` · ${TIME_LABEL[x.time_of_day]}` : ""}</span>
                {where ? <span className="pd-where">🏠 {where}</span> : null}
                {wx && L.sessionSetting(x) !== "indoor" ? <span className="pd-wx" title={wx.summary}>{L.weatherEmoji(wx.summary)}</span> : null}
                {current && x.sport !== "rest" ? (
                  <label className="pd-done">
                    <input type="checkbox" data-done={j} checked={!!x.done} onChange={(e) => engine.setDone(j, e.target.checked)} /> Done
                  </label>
                ) : null}
              </div>
              <div className="pd-title">{SPORT_EMOJI[x.sport] || ""} {x.title}</div>
              {facts ? <div className="pd-facts">{facts}</div> : null}
              {x.details ? <div className="pd-details">{x.details}</div> : null}
              {x.indoor_ride && !x.done ? <ZwiftRide session={x} ftp={engine.s.profile?.ftp_w} /> : null}
              {actions.length || (!x.done && L.garminWorkout(x)) ? (
                <div className="pd-actions">
                  {actions.map((a, k) => (
                    <button type="button" className="secondary small-btn" key={k} onClick={() => engine.planAction(source, j, k)}>{a.label}</button>
                  ))}
                  <GarminWorkout session={x} compact />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="plan-foot">Weather icons come from NEA's 4-day outlook, where it covers the day.</p>
    </div>
  );
}

/** The other stored weeks under the current plan: recent weeks (planned vs done) and upcoming ones. */
export function WeekList({ engine, current }: { engine: CoachEngine; current: Plan }) {
  const first = L.weekRange(current)[0];
  const others = engine.weeks.filter((w) => L.weekRange(w)[0] !== first);
  if (!others.length) return null;
  const past = others.filter((w) => L.weekRange(w)[0] < first).slice(-6).reverse();
  const next = others.filter((w) => L.weekRange(w)[0] > first);
  return (
    <div className="week-list">
      {next.length ? <p className="season-sub">Coming up</p> : null}
      {next.map((w) => {
        const start = L.weekRange(w)[0];
        return (
          <details key={start} className="week-item">
            <summary><span className="season-ms-date">{shortDay(start)}</span> {w.title} <small>· {L.formatDuration(L.weekHours(w))}</small></summary>
            <PlanCard engine={engine} plan={w} source={`week:${start}`} />
          </details>
        );
      })}
      {past.length ? <p className="season-sub">Recent weeks</p> : null}
      {past.length ? (
        <ul className="season-ms">
          {past.map((w) => {
            const x = L.weekSummary(w);
            return <li key={x.week_start}><span className="season-ms-date">{shortDay(x.week_start)}</span> {x.done} of {x.sessions} done <small>· {x.done_h} of {x.planned_h} h</small></li>;
          })}
        </ul>
      ) : null}
    </div>
  );
}
