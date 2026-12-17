// The home page's first card, "Today's workout": the coach plan's session (or the readiness
// suggestion, or a way to get a plan) as the main thing on the page, with its instructions, a big
// action button and a done button. Readiness and a one-glance conditions strip follow below it.
import { useEffect, useState, useSyncExternalStore } from "react";
import { getService, useAppState } from "../../app/store.ts";
import { MODES, SG_CENTRE } from "../../app/constants.ts";
import type { Readiness } from "../../app/types.ts";
import * as L from "../../lib/index.ts";
import { allPlanSessions } from "../../lib/coach.ts";
import type { PlanSession } from "../../lib/coach.ts";
import { Card } from "../../shared/Card.tsx";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { ZwiftRide } from "../coach/ZwiftRide.tsx";
import { forecast2h, nearestArea, shortForecast, wx24Record } from "../conditions/derive.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useReadinessSuggestion, useTrainingData } from "../training/hooks.ts";
import { adaptMessage, workoutText } from "../training/workoutLog.ts";
import { autoAdaptVersion, currentNotice, dismissNotice, failedWorkouts, isAdapting, settle, subscribeAutoAdapt, undoAdapt } from "../training/autoAdapt.ts";
import { addDays, dayLabel } from "./calendar.ts";
import { useCoachPlan } from "./useCoachPlan.ts";
import { bestWindow, sessionAction, sessionDone, sgDate, todaySession } from "./health.ts";
import type { GymAction, PoolAction, RouteAction } from "./health.ts";
import "./home.css";

const SPORT_ICON: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", brick: "🚴🏃", strength: "🏋️", rest: "😴" };
const TIME_LABEL: Record<string, string> = { early_morning: "Early morning", morning: "Morning", evening: "Evening", any: "" };

export function TodayHeader() {
  const readiness = useAppState((s) => s.garmin.readiness);
  const connected = useAppState((s) => s.garmin.connected);
  const plan = useCoachPlan();
  const storeMode = useAppState((s) => s.mode);
  const { activities } = useTrainingData();
  const today = sgDate();
  const session = todaySession(plan?.sessions, today, activities);
  const sessionMode = session && (session.sport === "run" ? "run" : session.sport === "ride" || session.sport === "brick" ? "ride" : null);
  // Always called (hooks order); swim and unknown readiness give null.
  const suggestion = useReadinessSuggestion(sessionMode ?? undefined);
  const collapsed = useAppState((s) => !!s.collapsed.todayCard);
  const tomorrow = (plan ? allPlanSessions(plan) : []).filter((x) => x.date === addDays(today, 1));

  return (
    <Card
      collapseKey="todayCard" id="todayCard" className="hm-hero-card" headingId="h-today" title="Today’s workout" step="☀️" stepIcon
      meta={collapsed && session ? session.title : todayMeta()} // still says what's on when collapsed
    >
      <div className="hm-today">
        <div className="hm-today-main">
          {session ? (
            <SessionBlock session={session} others={(plan?.sessions ?? []).filter((x) => x.date === today && x !== session && x.sport !== "rest")} onDone={(v) => { if (plan) getCoachEngine().setDone(plan.sessions.indexOf(session), v); }} done={sessionDone(session, activities, today)} fallback={suggestion ? { km: suggestion.distanceKm, gain: suggestion.gainM } : null} />
          ) : suggestion ? (
            <div className="hm-hero">
              <span className="hm-eyebrow">Suggested for today</span>
              <div className="hm-hero-title"><span className="hm-hero-icon" aria-hidden="true">{SPORT_ICON[storeMode === "run" ? "run" : "ride"]}</span><b>{suggestion.headline}</b></div>
              <p className="hm-hero-text">From your readiness and usual distance. {plan ? "Your plan has nothing for today." : "You have no training plan yet."}</p>
              {prefersIndoor(storeMode) ? (
                <p className="hm-hero-text">{storeMode === "run" ? "You prefer running indoors: do the same distance on a treadmill." : "You prefer riding indoors: match the effort on a trainer or gym bike."}</p>
              ) : null}
              <div className="hm-hero-acts">
                {prefersIndoor(storeMode) ? null : <ActionButton action={{ kind: "route", mode: storeMode === "run" ? "run" : "ride", km: suggestion.distanceKm, gain: suggestion.gainM }} />}
                {!plan && <PlanWeekButton secondary={!prefersIndoor(storeMode)} />}
              </div>
            </div>
          ) : (
            <div className="hm-hero">
              <span className="hm-eyebrow">{plan ? "Nothing planned today" : "No training plan yet"}</span>
              <div className="hm-hero-title"><span className="hm-hero-icon" aria-hidden="true">🗓️</span><b>{plan ? (tomorrow.length ? "Enjoy the day off" : "Time for your next week") : "Get your workout for today"}</b></div>
              <p className="hm-hero-text">{plan ? (tomorrow.length ? "Your plan picks up again tomorrow." : "Your plan has no more sessions coming up.") : "The AI Coach builds a week around your race, your time and the weather. Each day’s workout then shows here."}</p>
              {!tomorrow.length && <div className="hm-hero-acts"><PlanWeekButton /></div>}
            </div>
          )}
          {tomorrow.length ? <p className="hm-next"><span>Tomorrow</span> {tomorrow.map((x) => [SPORT_ICON[x.sport], x.sport === "rest" ? "Rest day" : x.title, mainAmount(x)].filter(Boolean).join(" ")).join(", ")}</p> : null}
        </div>
      </div>
      {connected && plan && <OwnWorkouts />}
      <ReadinessRing readiness={readiness} connected={connected} />
      <ConditionsStrip />
    </Card>
  );
}

/** The athlete's My profile setting for the activity the suggestion is for. */
function prefersIndoor(mode: string): boolean {
  const p = coachProfileAndPlan().profile;
  return (mode === "run" ? p?.run_setting : p?.ride_setting) === "indoor";
}

function todayMeta(): string {
  return new Date().toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Singapore" });
}

// ─── Readiness ring ─────────────────────────────────────────────────────────

function ReadinessRing({ readiness, connected }: { readiness: Readiness | null; connected: boolean }) {
  const score = typeof readiness?.score === "number" && Number.isFinite(readiness.score) ? Math.round(readiness.score) : null;
  const r = 30, c = 2 * Math.PI * r;
  const frac = score != null ? Math.max(0, Math.min(100, score)) / 100 : 0;
  const level = readiness && readiness.level !== "unknown" ? (readiness.label ?? "").replace(/\s*·.*$/, "") || null : null;
  return (
    <div className="hm-ready">
      <svg viewBox="0 0 72 72" className="hm-ring" role="img" aria-label={score != null ? `Readiness ${score} of 100, ${level ?? ""}` : "Readiness: no data"}>
        <title>{score != null ? `Readiness ${score} of 100` : "Readiness: no data"}</title>
        <circle cx={36} cy={36} r={r} className="hm-ring-bg" />
        {score != null && (
          <circle cx={36} cy={36} r={r} className="hm-ring-fg" style={{ stroke: readiness?.color }}
            strokeDasharray={`${(frac * c).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 36 36)" />
        )}
        <text x={36} y={41} textAnchor="middle" className="hm-ring-num">{score ?? "–"}</text>
      </svg>
      <div className="hm-ready-text">
        <b>{level ? `Readiness: ${level}` : "Readiness"}</b>
        <span className="hint">
          {readiness ? readiness.advice : connected ? "Wear your watch overnight and sync to see recovery." : "Connect Garmin in your profile to see recovery."}
        </span>
        {!connected && <button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Open profile</button>}
      </div>
    </div>
  );
}

// ─── Today's session ────────────────────────────────────────────────────────

/** "10 km", "1800 m" or "45 min": the one number that sums a session up. */
function mainAmount(x: PlanSession): string {
  if (x.sport === "rest") return "";
  if (x.sport === "brick" && (x.ride_km || x.run_km)) return [x.ride_km, x.run_km].filter(Boolean).join(" + ") + " km";
  return x.distance_km ? `${x.distance_km} km` : x.swim_m ? `${x.swim_m} m` : x.duration_min ? timeText(x.duration_min) : "";
}
/** "45 min", "1 h" or "2 h 10" */
function timeText(min: number): string {
  const m = Math.round(min), h = Math.floor(m / 60);
  return !h ? `${m} min` : m % 60 ? `${h} h ${String(m % 60).padStart(2, "0")}` : `${h} h`;
}
/** "Race pace" */
const effortText = (t: string) => { const w = t.replace(/_/g, " "); return w.charAt(0).toUpperCase() + w.slice(1); };

function SessionBlock({ session: x, others, done, onDone, fallback }: {
  session: PlanSession; others: PlanSession[]; done: "plan" | "garmin" | false; onDone: (done: boolean) => void; fallback: { km: number; gain: number } | null;
}) {
  const rest = x.sport === "rest";
  const stats = ([
    ["Distance", x.sport === "swim" ? x.swim_m && `${x.swim_m} m` : x.distance_km && `${x.distance_km} km`],
    ["Ride", x.sport === "brick" && x.ride_km && `${x.ride_km} km`],
    ["Run", x.sport === "brick" && x.run_km && `${x.run_km} km`],
    ["Time", !rest && x.duration_min && timeText(x.duration_min)],
    ["Climb", x.elevation_m && `${x.elevation_m} m`],
    ["Effort", !rest && x.intensity && effortText(x.intensity)],
  ] as [string, string | 0 | false | undefined][]).filter(([, v]) => v);
  const where = [x.time_of_day && TIME_LABEL[x.time_of_day], L.settingLabel(x)].filter(Boolean).join(" · ");
  const action = sessionAction(x, (mode) => fallback ?? (MODES[mode].def ? { km: MODES[mode].def as number, gain: 0 } : null), !!coachProfileAndPlan().profile?.indoor_trainer);
  return (
    <div className={`hm-hero${done ? " is-done" : ""}`}>
      <span className="hm-eyebrow">{done ? "✓ Done for today" : rest ? "Rest day" : where || "From your plan"}</span>
      <div className="hm-hero-title"><span className="hm-hero-icon" aria-hidden="true">{SPORT_ICON[x.sport] ?? "•"}</span><b>{x.title}</b></div>
      {stats.length ? <dl className="hm-stats-row">{stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null}
      {x.details ? <p className="hm-hero-text">{x.details}</p> : rest ? <p className="hm-hero-text">Recovery is part of the plan. Easy walking, stretching and sleep all count.</p> : null}
      {x.indoor_ride && !done ? <ZwiftRide session={x} ftp={coachProfileAndPlan().profile?.ftp_w} /> : null}
      {others.length ? <p className="hm-hero-text">Also today: {others.map((o) => [o.title, mainAmount(o)].filter(Boolean).join(" ")).join(", ")}.</p> : null}
      {rest ? null : done === "garmin" ? (
        <p className="hm-done yes">Synced from Garmin. Nice work!</p>
      ) : done === "plan" ? (
        <p className="hm-done yes">Nice work! <button type="button" className="link-btn" onClick={() => onDone(false)}>Not done yet?</button></p>
      ) : (
        <div className="hm-hero-acts">
          {action && <ActionButton action={action} leg={x.sport === "brick"} />}
          <button type="button" className={action ? "secondary" : "primary"} onClick={() => onDone(true)}>Mark as done</button>
        </div>
      )}
    </div>
  );
}

function PlanWeekButton({ secondary = false }: { secondary?: boolean }) {
  const engine = getCoachEngine();
  return <button type="button" className={secondary ? "secondary" : "primary"} disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>Plan my training</button>;
}

/**
 * Training outside the plan. The coach adapts to it by itself after a sync (training/autoAdapt.ts):
 * this shows what changed, with Undo, or the buttons to do it by hand if that failed.
 */
function OwnWorkouts() {
  useSyncExternalStore(subscribeAutoAdapt, autoAdaptVersion, autoAdaptVersion);
  const engine = getCoachEngine();
  if (isAdapting() && engine.busy) {
    return <div className="hm-own" role="status"><b>Adapting your plan…</b><span className="hint">The coach is looking at your latest workout.</span></div>;
  }
  const list = failedWorkouts();
  if (list.length) {
    return (
      <div className="hm-own" role="region" aria-label="Training outside your plan">
        <b>You trained outside your plan</b>
        <ul>{list.map((e) => <li key={e.id}>{dayLabel(e.date)}: {workoutText(e)}</li>)}</ul>
        <span className="hint">The coach couldn’t adapt your plan automatically.</span>
        <div className="hm-own-acts">
          <button type="button" className="primary small-btn" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.ask(adaptMessage(list)); settle(list); }}>Adapt my plan</button>
          <button type="button" className="secondary small-btn" onClick={() => settle(list)}>Keep my plan</button>
        </div>
      </div>
    );
  }
  const n = currentNotice(engine);
  if (!n) return null;
  const name = (x: PlanSession[], d: string) => x.filter((y) => y.date === d).map((y) => [y.title, y.distance_km ? `${y.distance_km} km` : ""].filter(Boolean).join(" ")).join(" + ") || "nothing";
  return (
    <div className="hm-own" role="region" aria-label="Your plan was checked after a workout">
      <b>{n.dates.length ? "Your plan was adapted" : "Your plan still fits"}</b>
      <span className="hint">After {n.workouts.map((w) => `${w.text} (${dayLabel(w.date)})`).join("; ")}</span>
      {n.dates.length ? (
        <ul>{n.dates.map((d) => <li key={d}>{dayLabel(d)}: <s>{name(n.before, d)}</s> → <b>{name(n.after, d)}</b></li>)}</ul>
      ) : null}
      {n.reply ? <span className="hm-own-why">{n.reply.replace(/\*\*/g, "")}</span> : null}
      <div className="hm-own-acts">
        <button type="button" className="primary small-btn" onClick={dismissNotice}>OK</button>
        {n.dates.length ? <button type="button" className="secondary small-btn" disabled={!!engine.busy} onClick={() => undoAdapt(engine)}>Undo</button> : null}
      </div>
    </div>
  );
}

/** The workout's main button. */
function ActionButton({ action, leg = false }: { action: RouteAction | PoolAction | GymAction; leg?: boolean }) {
  const planner = () => getService("planner");
  if (action.kind === "pools") return <button type="button" className="primary" onClick={() => planner()?.showPools()}>Find a pool</button>;
  if (action.kind === "gyms") return <button type="button" className="primary" onClick={() => planner()?.showGyms()}>Find a gym</button>;
  return (
    <button type="button" className="primary" onClick={() => planner()?.buildRoute(action.mode, action.km, action.gain)}>
      {leg ? `Plan the ${action.mode}` : "Plan this route"} <span className="hm-act-sub">{action.km} km{action.gain ? ` · ↑${action.gain} m` : ""}</span>
    </button>
  );
}

// ─── Conditions strip ───────────────────────────────────────────────────────

function ConditionsStrip() {
  const wx2 = useAppState((s) => s.wx2);
  const wx24 = useAppState((s) => s.wx24);
  const home = useAppState((s) => s.home);
  const live = useAppState((s) => s.liveSummary);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  const { item, map } = forecast2h(wx2);
  const rec = wx24Record(wx24);
  if (!item && !rec) return null;
  const here = home?.p ?? SG_CENTRE;
  const area = item ? nearestArea(wx2, here) : null;
  const text = area ? map.get(area) ?? "" : "";
  let region: string | null = null;
  try { region = home ? L.regionFor(home.p) : null; } catch { region = null; }
  const win = bestWindow(wx24, region, now);
  const temp = rec?.general?.temperature;
  const strikes = live?.strikes?.total ?? 0;

  return (
    <div className="hm-wx" aria-label="Conditions today">
      {area && text && (
        <span className={L.isWet(text) ? "wet" : undefined}>
          <span aria-hidden="true">{L.weatherEmoji(text)} </span>
          {shortForecast(text)} <span className="hint">· {area}{home ? " (home)" : ""}</span>
        </span>
      )}
      {temp && Number.isFinite(temp.low) && Number.isFinite(temp.high) && <span>🌡️ {temp.low}–{temp.high}°C</span>}
      {strikes > 0 && <span className="wet">⚡ {strikes} lightning strike{strikes > 1 ? "s" : ""} near {live?.where ?? "you"}</span>}
      {win && <span className={win.kind === "none" ? "wet" : "hm-win"}>{win.kind === "none" ? "🌧️ " : "🕒 "}{win.text}</span>}
    </div>
  );
}
