// The home page's "Today" card: a readiness ring, what to do today (the coach plan's session, or
// the readiness suggestion) with a Plan this route / Find a pool button, and a one-glance
// conditions strip (2-hour forecast near home, today's temperatures, lightning, best dry window).
import { useEffect, useState, useSyncExternalStore } from "react";
import { getService, useAppState, useService } from "../../app/store.ts";
import { MODES, SG_CENTRE } from "../../app/constants.ts";
import type { Readiness } from "../../app/types.ts";
import * as L from "../../lib/index.ts";
import type { PlanSession } from "../../lib/coach.ts";
import { Card } from "../../shared/Card.tsx";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { forecast2h, nearestArea, shortForecast, wx24Record } from "../conditions/derive.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useReadinessSuggestion, useTrainingData } from "../training/hooks.ts";
import { adaptMessage, workoutText } from "../training/workoutLog.ts";
import { autoAdaptVersion, currentNotice, dismissNotice, failedWorkouts, isAdapting, settle, subscribeAutoAdapt, undoAdapt } from "../training/autoAdapt.ts";
import { dayLabel } from "./calendar.ts";
import { bestWindow, sessionAction, sessionDone, sgDate, todaySession } from "./health.ts";
import type { PoolAction, RouteAction } from "./health.ts";
import "./home.css";

const SPORT_ICON: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", brick: "🚴🏃", strength: "🏋️", rest: "😴" };
const TIME_LABEL: Record<string, string> = { early_morning: "Early morning", morning: "Morning", evening: "Evening", any: "" };

/** Re-render on coach changes, on focus, and every minute (plan ticks and the date roll over). */
function useCoachPlan() {
  const engine = getCoachEngine();
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  useService("coach"); // re-render when the coach registers (its live state replaces the saved copy)
  const [, setTick] = useState(0);
  useEffect(() => {
    const re = () => setTick((n) => n + 1);
    window.addEventListener("focus", re);
    const t = setInterval(re, 60_000);
    return () => { window.removeEventListener("focus", re); clearInterval(t); };
  }, []);
  return coachProfileAndPlan().plan;
}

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

  return (
    <Card collapseKey="todayCard" id="todayCard" headingId="h-today" title="Today" step="☀️" stepIcon meta={todayMeta()}>
      <div className="hm-today">
        <ReadinessRing readiness={readiness} connected={connected} />
        <div className="hm-today-main">
          {session ? (
            <SessionBlock session={session} done={sessionDone(session, activities, today)} fallback={suggestion ? { km: suggestion.distanceKm, gain: suggestion.gainM } : null} />
          ) : suggestion ? (
            <div className="hm-todo">
              <span className="meta">What to do today</span>
              <b>{suggestion.headline}</b>
              <span className="hint">From your readiness and usual distance. No coach session planned for today.</span>
              <RouteButton action={{ kind: "route", mode: storeMode === "run" ? "run" : "ride", km: suggestion.distanceKm, gain: suggestion.gainM }} />
            </div>
          ) : (
            <div className="hm-todo">
              <span className="meta">What to do today</span>
              <span className="hint">{plan ? "Nothing planned for today." : "Ask the coach for a weekly plan to see today's session here."}</span>
              {!plan && <button type="button" className="link-btn" onClick={() => getService("coach")?.open()}>Open the coach</button>}
            </div>
          )}
        </div>
      </div>
      {connected && plan && <OwnWorkouts />}
      <ConditionsStrip />
    </Card>
  );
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

function SessionBlock({ session, done, fallback }: { session: PlanSession; done: "plan" | "garmin" | false; fallback: { km: number; gain: number } | null }) {
  const facts = [
    session.time_of_day && TIME_LABEL[session.time_of_day],
    session.distance_km ? `${session.distance_km} km` : null,
    session.ride_km ? `ride ${session.ride_km} km` : null,
    session.run_km ? `run ${session.run_km} km` : null,
    session.swim_m ? `${session.swim_m} m` : null,
    session.duration_min ? L.formatDuration(session.duration_min / 60) : null,
    session.elevation_m ? `↑${session.elevation_m} m` : null,
    session.intensity ? session.intensity.replace(/_/g, " ") : null,
  ].filter(Boolean).join(" · ");
  const action = sessionAction(session, (mode) => fallback ?? (MODES[mode].def ? { km: MODES[mode].def as number, gain: 0 } : null));
  return (
    <div className="hm-todo">
      <span className="meta">Today's session</span>
      <b><span aria-hidden="true">{SPORT_ICON[session.sport] ?? "•"} </span>{session.title}</b>
      {facts && <span className="hm-facts">{facts}</span>}
      {session.sport !== "rest" && (
        <span className={`hm-done${done ? " yes" : ""}`}>
          {done === "plan" ? "✓ Done" : done === "garmin" ? "✓ Done (synced from Garmin)" : "Not done yet"}
        </span>
      )}
      {!done && action && <RouteButton action={action} />}
    </div>
  );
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

function RouteButton({ action }: { action: RouteAction | PoolAction }) {
  if (action.kind === "pools") {
    return <button type="button" className="secondary hm-act" onClick={() => getService("planner")?.showPools()}>Find a pool</button>;
  }
  return (
    <button type="button" className="secondary hm-act" onClick={() => getService("planner")?.buildRoute(action.mode, action.km, action.gain)}>
      Plan this route
      <span className="hm-act-sub">{action.km} km{action.gain ? ` · ↑${action.gain} m` : ""}</span>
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
