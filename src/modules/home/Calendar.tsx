// The training calendar on the Activities page: a Mon–Sun month (or week) of Singapore dates with
// synced Garmin activities as filled dots and the coach's planned sessions as outlined ones, a ✓ on
// planned sessions that were done (by the plan's flag or a matching Garmin activity) and a muted
// "missed" style for past ones that weren't. Tapping a day lists its sessions and activities below
// the grid. The coach's plan is read only. Date and matching logic is in calendar.ts.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAppState } from "../../app/store.ts";
import { allPlanSessions, settingLabel, type Plan, type PlanSession } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { Card } from "../../shared/Card.tsx";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { formatDuration, formatMinutes, sportOf } from "../training/analytics.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useTrainingData } from "../training/hooks.ts";
import {
  activeStreak, activitiesByDate, addDays, dayLabel, monthGrid, monthLabel, monthOf, monthTotals, rateText, requiredSports,
  sessionStatus, sessionsByDate, sgDate, shiftMonth, weekDays, weekLabel, words,
} from "./calendar.ts";
import type { SessionStatus, TotalSport } from "./calendar.ts";
import "../training/training.css"; // .tr-tabs, .tr-tile, .tr-section
import "./calendar.css";

type Mode = "month" | "week";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SPORT_LABEL: Record<string, string> = { ride: "Ride", run: "Run", swim: "Swim", strength: "Strength", brick: "Brick", rest: "Rest", other: "Other" };
const SPORT_ICON: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", strength: "🏋️", brick: "🚴🏃", rest: "😴", other: "•" };
const STATUS_TEXT: Record<SessionStatus, string> = { done: "done", missed: "missed", today: "today", upcoming: "planned", rest: "rest" };

/** The coach's plan, re-read when the coach changes, the page regains focus, or every 30 s. */
function useCoachPlan() {
  const engine = getCoachEngine();
  // Re-render on any coach change; the focus / 30 s re-reads catch in-place edits that skip the bump.
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  const [, setTick] = useState(0);
  useEffect(() => {
    const re = () => setTick((n) => n + 1);
    window.addEventListener("focus", re);
    const t = setInterval(re, 30_000);
    return () => { window.removeEventListener("focus", re); clearInterval(t); };
  }, []);
  // The coach edits the plan in place (marking done), so key on its contents, not its reference.
  let plan: Plan | null = null;
  try { plan = coachProfileAndPlan().plan; } catch { plan = null; }
  const key = plan ? JSON.stringify(plan) : "";
  return useMemo(() => (key ? (JSON.parse(key) as Plan) : null), [key]);
}

function useToday(): string {
  const [today, setToday] = useState(() => sgDate(Date.now()));
  useEffect(() => {
    const t = setInterval(() => setToday(sgDate(Date.now())), 60_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

const distText = (sport: string, km: number) =>
  !km ? "" : sport === "swim" ? `${Math.round(km * 1000)} m` : `${km.toFixed(km >= 100 ? 0 : 1)} km`;

/** A week-view chip: short distance, or time for activities without one. */
function chipText(sport: string, a: TrainingActivity): string {
  const km = a.distance;
  if (km > 0) return sport === "swim" ? `${Math.round(km * 1000)}m` : `${km >= 10 ? Math.round(km) : km.toFixed(1)}km`;
  return formatMinutes((a.movingTime ?? a.duration ?? 0) / 60);
}

const sgTime = (t: number) => new Date(t).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Singapore" });

function sessionAmount(s: PlanSession): string {
  const parts: string[] = [];
  const mins = Number.isFinite(s.duration_min) ? Math.round(s.duration_min as number) : 0;
  if (mins > 0) parts.push(mins >= 60 ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m` : `${mins} min`);
  if (s.sport === "swim" && s.swim_m) parts.push(`${s.swim_m} m`);
  else if (s.sport === "brick" && (s.ride_km || s.run_km)) parts.push([s.ride_km ? `${s.ride_km} km ride` : "", s.run_km ? `${s.run_km} km run` : ""].filter(Boolean).join(" + "));
  else if (s.distance_km) parts.push(`${s.distance_km} km`);
  return parts.join(" · ");
}

export function TrainingCalendar({ onOpenActivity }: { onOpenActivity?: (id: string) => void } = {}) {
  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const { activities } = useTrainingData();
  const plan = useCoachPlan();
  const today = useToday();
  return <CalendarView activities={activities} plan={plan} connected={connected} today={today} onOpenActivity={onOpenActivity} />;
}

export interface CalendarViewProps {
  activities: TrainingActivity[];
  plan: Plan | null;
  connected: boolean;
  /** Today as YYYY-MM-DD in Singapore. */
  today: string;
  onOpenActivity?: (id: string) => void;
}

/** The calendar card from given data (TrainingCalendar wires it to Garmin and the coach). */
export function CalendarView({ activities, plan, connected, today, onOpenActivity }: CalendarViewProps) {
  const [mode, setMode] = useState<Mode>("month");
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState<string | null>(null);

  const byDate = useMemo(() => activitiesByDate(activities ?? []), [activities]);
  const planByDate = useMemo(() => sessionsByDate(allPlanSessions(plan)), [plan]); // every stored week, so upcoming weeks show too
  // Totals are for the shown month; in week view, the month holding most of the week (its Thursday).
  const totalsDay = mode === "month" ? anchor : addDays(weekDays(anchor)[0], 3);
  const totals = useMemo(() => monthTotals(activities ?? [], totalsDay), [activities, totalsDay]);
  const streak = useMemo(() => activeStreak(byDate, today), [byDate, today]);

  const weeks = useMemo(
    () => (mode === "month" ? monthGrid(anchor) : [weekDays(anchor).map((date) => ({ date, inMonth: true }))]),
    [mode, anchor],
  );

  const step = (dir: -1 | 1) => {
    setAnchor(mode === "month" ? shiftMonth(anchor, dir) : addDays(anchor, 7 * dir));
    setSelected(null);
  };
  const goToday = () => { setAnchor(today); setSelected(today); };
  const pick = (date: string) => {
    setSelected(selected === date ? null : date);
    if (mode === "month" && monthOf(date) !== monthOf(anchor)) setAnchor(date);
  };

  const title = mode === "month" ? monthLabel(anchor) : weekLabel(anchor);
  const status = (s: PlanSession) => sessionStatus(s, byDate.get(s.date) ?? [], today);

  return (
    <Card collapseKey="calendarCard" id="calendarCard" headingId="h-calendar" title="Calendar" step="📅" stepIcon>
      <div className="cal-bar">
        <div className="cal-nav">
          <button type="button" className="cal-arrow" onClick={() => step(-1)} aria-label={`Previous ${mode}`}>‹</button>
          <b className="cal-title" aria-live="polite">{title}</b>
          <button type="button" className="cal-arrow" onClick={() => step(1)} aria-label={`Next ${mode}`}>›</button>
        </div>
        <div className="cal-tools">
          <button type="button" className="link-btn" onClick={goToday}>Today</button>
          <div className="tr-tabs" role="group" aria-label="Calendar view">
            <button type="button" aria-pressed={mode === "month"} onClick={() => setMode("month")}>Month</button>
            <button type="button" aria-pressed={mode === "week"} onClick={() => { setMode("week"); setAnchor(selected ?? (monthOf(today) === monthOf(anchor) ? today : anchor)); }}>Week</button>
          </div>
        </div>
      </div>

      <div className={`cal-grid cal-${mode}`} role="group" aria-label={`Training calendar, ${title}`}>
        <div className="cal-row cal-head" aria-hidden="true">
          {WEEKDAYS.map((d) => <span key={d} className="cal-wd">{mode === "month" ? d.slice(0, 1) : d}</span>)}
        </div>
        {weeks.map((week) => (
          <div className="cal-row" key={week[0].date}>
            {week.map(({ date, inMonth }) => (
              <DayCell
                key={date} date={date} inMonth={inMonth} mode={mode} today={today}
                selected={selected === date}
                acts={byDate.get(date) ?? []}
                sessions={planByDate.get(date) ?? []}
                status={status}
                onPick={() => pick(date)}
              />
            ))}
          </div>
        ))}
      </div>

      <Legend />

      {selected && (
        <DayPanel
          date={selected} today={today}
          acts={byDate.get(selected) ?? []}
          sessions={planByDate.get(selected) ?? []}
          status={status}
          onOpenActivity={onOpenActivity}
          onClose={() => setSelected(null)}
        />
      )}

      <MonthStrip label={monthLabel(totalsDay)} totals={totals} streak={streak} />
      {!connected && <p className="hint cal-hint">Connect Garmin to see your activities here; the coach's plan shows either way.</p>}
      {connected && !plan && <p className="hint cal-hint">Ask the coach for a week plan to see planned sessions here.</p>}
    </Card>
  );
}

// ─── One day ────────────────────────────────────────────────────────────────

interface DayProps {
  date: string; inMonth: boolean; mode: Mode; today: string; selected: boolean;
  acts: TrainingActivity[]; sessions: PlanSession[];
  status: (s: PlanSession) => SessionStatus;
  onPick: () => void;
}

function DayCell({ date, inMonth, mode, today, selected, acts, sessions, status, onPick }: DayProps) {
  const work = sessions.filter((s) => s.sport !== "rest");
  const rest = sessions.length > 0 && work.length === 0;
  const statuses = work.map(status);
  const done = statuses.filter((x) => x === "done").length;
  const missed = statuses.filter((x) => x === "missed").length;
  const label = [
    dayLabel(date),
    date === today ? "today" : "",
    acts.length ? `${acts.length} activit${acts.length === 1 ? "y" : "ies"}` : "",
    work.length ? `${work.length} planned${done ? `, ${done} done` : ""}${missed ? `, ${missed} missed` : ""}` : "",
    rest ? "rest day" : "",
  ].filter(Boolean).join(", ");
  const cls = ["cal-day", inMonth ? "" : "out", date === today ? "today" : "", selected ? "sel" : "", date > today ? "future" : ""].filter(Boolean).join(" ");
  return (
    <button
      type="button" className={cls} onClick={onPick}
      aria-label={label} aria-pressed={selected} aria-current={date === today ? "date" : undefined}
    >
      <span className="cal-num">{Number(date.slice(8))}</span>
      {mode === "month" ? (
        <span className="cal-dots" aria-hidden="true">
          {acts.slice(0, 4).map((a) => <i key={a.id} className={`cal-dot s-${sportOf(a.type)}`} />)}
          {work.slice(0, 3).flatMap((s, i) => {
            const st = statuses[i];
            const sports = s.sport === "brick" ? requiredSports("brick") : [s.sport];
            return sports.map((k) => <i key={`${i}-${k}`} className={`cal-dot plan s-${k} st-${st}`} />);
          })}
          {done > 0 && <i className="cal-tick">✓</i>}
          {rest && <i className="cal-rest" />}
        </span>
      ) : (
        <span className="cal-chips" aria-hidden="true">
          {acts.map((a) => {
            const sport = sportOf(a.type);
            return (
              <span key={a.id} className={`cal-chip s-${sport}`}>
                {chipText(sport, a)}
              </span>
            );
          })}
          {sessions.map((s, i) => {
            const st = status(s);
            if (s.sport === "rest") return <span key={`p${i}`} className="cal-chip rest">Rest</span>;
            return (
              <span key={`p${i}`} className={`cal-chip plan s-${s.sport} st-${st}`}>
                {st === "done" ? "✓" : ""}{s.sport === "strength" ? "Gym" : SPORT_LABEL[s.sport] ?? s.sport}
              </span>
            );
          })}
        </span>
      )}
    </button>
  );
}

function Legend() {
  return (
    <p className="cal-legend" aria-hidden="true">
      <span><i className="cal-dot s-ride" />Ride</span>
      <span><i className="cal-dot s-run" />Run</span>
      <span><i className="cal-dot s-swim" />Swim</span>
      <span><i className="cal-dot s-strength" />Strength</span>
      <span><i className="cal-dot plan s-other" />Planned</span>
    </p>
  );
}

// ─── Day panel ──────────────────────────────────────────────────────────────

function DayPanel({ date, today, acts, sessions, status, onOpenActivity, onClose }: {
  date: string; today: string; acts: TrainingActivity[]; sessions: PlanSession[];
  status: (s: PlanSession) => SessionStatus;
  onOpenActivity?: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="tr-section cal-panel" role="region" aria-label={`Details for ${dayLabel(date)}`}>
      <div className="cal-panel-head">
        <h3>{dayLabel(date)}{date === today ? " · today" : ""}</h3>
        <button type="button" className="link-btn" onClick={onClose}>Close</button>
      </div>
      {!sessions.length && !acts.length && <p className="hint">Nothing planned or recorded.</p>}
      {sessions.length > 0 && (
        <ul className="cal-list">
          {sessions.map((s, i) => {
            const st = status(s);
            const amount = sessionAmount(s);
            return (
              <li key={i} className={`cal-item plan st-${st}`}>
                <span className={`cal-dot plan s-${s.sport === "brick" ? "ride" : s.sport}`} aria-hidden="true" />
                <span className="cal-item-main">
                  <b>{s.sport === "rest" ? "Rest" : s.title || SPORT_LABEL[s.sport] || "Session"}</b>
                  <span className="meta">
                    {[`Planned ${SPORT_LABEL[s.sport]?.toLowerCase() ?? s.sport}`, settingLabel(s).toLowerCase(), s.time_of_day === "any" ? "" : words(s.time_of_day), amount, words(s.intensity)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {s.sport !== "rest" && <span className={`cal-badge st-${st}`}>{st === "done" ? "✓ done" : STATUS_TEXT[st]}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {acts.length > 0 && (
        <ul className="cal-list">
          {acts.map((a) => {
            const sport = sportOf(a.type);
            const bits = [sgTime(a.startTime), distText(sport, a.distance), formatDuration(a.movingTime ?? a.duration), rateText(a)].filter(Boolean);
            const body = (
              <>
                <span className={`cal-dot s-${sport}`} aria-hidden="true" />
                <span className="cal-item-main">
                  <b>{SPORT_ICON[sport] ?? "•"} {a.name || SPORT_LABEL[sport]}</b>
                  <span className="meta">{bits.join(" · ")}</span>
                </span>
              </>
            );
            return (
              <li key={a.id}>
                {onOpenActivity ? (
                  <button type="button" className="cal-item act" onClick={() => onOpenActivity(a.id)}>{body}<span className="cal-go" aria-hidden="true">›</span></button>
                ) : (
                  <div className="cal-item act">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ─── Month totals ───────────────────────────────────────────────────────────

function MonthStrip({ label, totals, streak }: { label: string; totals: ReturnType<typeof monthTotals>; streak: number }) {
  const shown: TotalSport[] = ["ride", "run", "swim"];
  if (totals.strength.n) shown.push("strength");
  return (
    <div className="cal-totals" role="group" aria-label={`${label} totals`}>
      <div className="cal-totals-head">
        <span className="meta">{label} totals</span>
        <span className="cal-streak">🔥 {streak}-day streak</span>
      </div>
      <div className="cal-tiles">
        {shown.map((k) => {
          const t = totals[k];
          return (
            <div className="tr-tile" key={k}>
              <span className="k">{SPORT_ICON[k]} {k === "strength" ? "Gym" : SPORT_LABEL[k]}</span>
              <span className="v">{k === "strength" ? (t.n ? formatMinutes(t.s / 60) : "–") : t.n ? distText(k, t.km) || "0 km" : "–"}</span>
              <span className="s">{t.n ? (k === "strength" ? `${t.n} session${t.n === 1 ? "" : "s"}` : `${t.n}× · ${formatMinutes(t.s / 60)}`) : "none"}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
