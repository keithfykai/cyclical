// The season plan on My profile (phases timeline, this week's target, next milestones), and the
// short card the chat shows when the coach saves one.
import * as L from "../../lib/index.ts";
import type { Season, SeasonMilestone } from "../../lib/index.ts";
import type { CoachEngine } from "./coachEngine.ts";
import { todaySG } from "./appContext.ts";
import { shortDay } from "./labels.ts";
import { SEASON_PHASE_LABEL, blockHours, seasonTimeline } from "./season.ts";
import "./season.css";

const MILESTONE_ICON: Record<string, string> = {
  long_ride: "🚴", long_run: "🏃", long_swim: "🏊", brick: "🚴🏃", rehearsal: "🎽", test: "⏱️", open_water: "🌊", race: "🏁", other: "📌",
};

function Milestones({ list }: { list: SeasonMilestone[] }) {
  if (!list.length) return null;
  return (
    <ul className="season-ms">
      {list.map((m, i) => (
        <li key={`${m.date}-${i}`}>
          <span className="season-ms-date">{shortDay(m.date)}</span> {MILESTONE_ICON[m.kind] || "📌"} {m.title}
          {m.target ? <small> · {m.target}</small> : null}
        </li>
      ))}
    </ul>
  );
}

function Timeline({ season, today }: { season: Season; today: string }) {
  const { segments, todayPct } = seasonTimeline(season, today);
  return (
    <div className="season-line" role="img" aria-label={`Season phases: ${segments.map((s) => SEASON_PHASE_LABEL[s.phase]).join(", ")}`}>
      {segments.map((s, i) => (
        <i key={i} className={`season-seg ph-${s.phase}`} style={{ width: `${s.pct}%` }} title={`${SEASON_PHASE_LABEL[s.phase]}: ${shortDay(s.start)} – ${shortDay(s.end)}`} />
      ))}
      {todayPct !== null ? <b className="season-now" style={{ left: `${todayPct}%` }} aria-hidden="true" /> : null}
    </div>
  );
}

export function SeasonCard({ engine }: { engine: CoachEngine }) {
  const season = engine.season;
  const today = todaySG();
  if (!season) {
    const race = engine.s.profile && engine.s.profile.race_date;
    return (
      <section className="pf-section">
        <div className="pf-head"><h3>Season plan</h3></div>
        <p className="pf-empty">{race ? "No season plan yet. The coach can map out every week to race day." : "Set your race and date below, then ask the coach to map out your season."}</p>
        {race ? <button type="button" className="secondary pf-ask" onClick={() => engine.ask("Plan my whole season to race day")}>Ask the coach for a season plan</button> : null}
      </section>
    );
  }
  const wk = L.seasonWeek(season, today);
  const upcoming = season.milestones.filter((m) => m.date >= today).slice(0, 4);
  return (
    <section className="pf-section season-card">
      <div className="pf-head">
        <h3>Season plan</h3>
        <span>{wk ? `Week ${wk.week} of ${wk.of}` : season.phases[0].start > today ? `Starts ${shortDay(season.phases[0].start)}` : "Season over"}</span>
        <button
          type="button" className="link-btn pf-clear"
          onClick={() => { if (window.confirm(`Clear "${season.title}"? Your weekly plans stay.`)) engine.clearSeason(); }}
        >
          Clear
        </button>
      </div>
      <Timeline season={season} today={today} />
      {wk ? (
        <div className={`season-week ph-${wk.phase}`}>
          <strong>This week: {SEASON_PHASE_LABEL[wk.phase]}{wk.recovery ? " · recovery week" : ""}</strong>
          <span>{[wk.hours !== undefined ? `About ${wk.hours} h of training` : "", wk.note || wk.focus || ""].filter(Boolean).join(" · ")}</span>
        </div>
      ) : null}
      <ol className="season-phases">
        {season.phases.map((p, i) => (
          <li key={i} className={`ph-${p.phase}${p.start <= today && today <= p.end ? " is-now" : ""}`}>
            <b>{SEASON_PHASE_LABEL[p.phase]}</b>
            <span>{shortDay(p.start)} – {shortDay(p.end)}</span>
            <span>{blockHours(season, p.start, p.end, p.weekly_hours)}</span>
            {p.focus ? <small>{p.focus}</small> : null}
          </li>
        ))}
      </ol>
      {upcoming.length ? <><p className="season-sub">Coming up</p><Milestones list={upcoming} /></> : null}
    </section>
  );
}

/** The chat's note when the coach saves a season plan. */
export function SeasonSavedCard({ season, onSee }: { season: Season; onSee: () => void }) {
  const today = todaySG();
  return (
    <div className="plan-card season-saved">
      <div className="plan-head"><strong>📅 {season.title}</strong><span>{season.phases.length} phases · {shortDay(season.phases[0].start)} to {shortDay(season.phases[season.phases.length - 1].end)}</span></div>
      <Timeline season={season} today={today} />
      <button type="button" className="secondary small-btn" onClick={onSee}>See my season</button>
    </div>
  );
}
