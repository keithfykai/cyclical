// The Dashboard, built to be read at a glance (after WHOOP's dials, Garmin's At a Glance tiles and
// Oura's tap-for-contributors): three rings with one number and one word each, today's workout,
// the week as dots, what drives the score, a few health tiles and the latest workouts. Details open
// on tap; the full charts, health panels and calendar are on the Training tab.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { getService, useAppState } from "../../app/store.ts";
import { openView } from "../../app/views.ts";
import * as L from "../../lib/index.ts";
import type { DailyWellness } from "../../app/types.ts";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { raceTarget, sportOf } from "../training/analytics.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";
import { useTrainingData } from "../training/hooks.ts";
import { assess, gapText, goalSeconds, latestEffect, likelyFinish, raceTime, scoreHistory } from "./assessment.ts";
import type { Part, Tone } from "./assessment.ts";
import { activitiesByDate, addDays, mondayOf, sessionStatus, sgDate } from "./calendar.ts";
import { Race } from "./RaceWeek.tsx";
import { Sparkline } from "./Sparkline.tsx";
import * as G from "./glance.ts";
import { useCoachPlan } from "./useCoachPlan.ts";
import "./progress.css";
import "./dashboard.css";

type RingKey = "status" | "ready" | "race";

/** Everything the dashboard shows, worked out once per change. */
function useDash() {
  const plan = useCoachPlan();
  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const readiness = useAppState((s) => s.garmin.readiness);
  const wellness = useAppState((s) => s.garmin.wellness);
  const { activities } = useTrainingData();
  const profile = coachProfileAndPlan().profile;
  const [hour, setHour] = useState(() => Math.floor(Date.now() / 3_600_000));
  useEffect(() => { const t = setInterval(() => setHour(Math.floor(Date.now() / 3_600_000)), 60_000); return () => clearInterval(t); }, []);
  const key = JSON.stringify([plan, profile]);
  return useMemo(() => {
    const now = Date.now(), today = sgDate(now);
    const input = { activities, sessions: L.allPlanSessions(plan), profile, season: plan?.season ?? null, wellness, connected, now };
    const target = raceTarget(profile);
    return {
      plan, profile, connected, readiness, wellness, activities, today,
      a: assess(input), effect: latestEffect(input), history: scoreHistory(input),
      target, phase: L.trainingPhase(target?.date, today),
      likely: connected ? likelyFinish(target, activities, now) : null, goal: goalSeconds(profile?.goal, target),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers plan and profile; `hour` rolls the date
  }, [activities, wellness, readiness, connected, key, hour]);
}
type Dash = ReturnType<typeof useDash>;

// ─── Rings ──────────────────────────────────────────────────────────────────

function Ring({ value, tone, children }: { value: number | null; tone: Tone | null; children: ReactNode }) {
  const r = 42, c = 2 * Math.PI * r;
  return (
    <span className="ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx={50} cy={50} r={r} className="ring-bg" />
        {value !== null ? <circle cx={50} cy={50} r={r} className={`ring-fg ${tone ? `s-${tone}` : ""}`} strokeDasharray={`${(Math.max(0.02, Math.min(1, value)) * c).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 50 50)" /> : null}
      </svg>
      <span className="ring-mid">{children}</span>
    </span>
  );
}

function rings(d: Dash) {
  const { a, readiness, connected, target, phase, likely, goal } = d;
  const level = readiness && readiness.level !== "unknown" ? readiness.level : null;
  const raceDone = phase?.phase === "done";
  const raceTone: Tone | null = likely && goal ? (likely <= goal ? "good" : likely <= goal * 1.05 ? "ok" : "warn") : null;
  return [
    { key: "status" as RingKey, label: "Training", value: a.score === null ? null : a.score / 100, tone: a.tone, big: a.score === null ? "–" : String(a.score), word: a.score === null ? "Not enough yet" : a.verdict },
    { key: "ready" as RingKey, label: "Readiness", value: level ? (readiness?.score ?? 0) / 100 : null, tone: (level === "ready" ? "good" : level === "moderate" ? "ok" : level ? "warn" : null) as Tone | null, big: level && readiness?.score != null ? String(Math.round(readiness.score)) : "–", word: level ? { ready: "Ready", moderate: "Take it steady", recover: "Recover" }[level] : connected ? "No sleep data" : "Connect Garmin" },
    target && !raceDone
      ? { key: "race" as RingKey, label: target.name, value: likely && goal ? Math.min(1, goal / likely) : phase ? Math.max(0.05, 1 - phase.days / 168) : null, tone: raceTone, big: phase ? (phase.days < 14 ? String(phase.days) : String(phase.weeks)) : "–", unit: phase ? (phase.days < 14 ? (phase.days === 1 ? "day" : "days") : "weeks") : "", word: likely ? `${raceTime(likely)}${goal ? (likely <= goal ? " · on goal" : ` · ${gapText(likely - goal)} off`) : " predicted"}` : "to go" }
      : { key: "race" as RingKey, label: raceDone ? "Race done" : "Your race", value: null, tone: null, big: "+", word: "Pick a race" },
  ];
}

/** Weeks, days, hours and minutes to the start of race day (midnight in Singapore: races keep only a date). */
export function countdown(date: string, now: number): { w: number; d: number; h: number; m: number } | null {
  const left = Date.parse(`${date}T00:00:00+08:00`) - now;
  if (!(left > 0)) return null;
  const mins = Math.floor(left / 60_000);
  return { w: Math.floor(mins / 10_080), d: Math.floor((mins % 10_080) / 1440), h: Math.floor((mins % 1440) / 60), m: mins % 60 };
}

function Countdown({ date }: { date: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Tick on the minute, so the minutes change when the clock's do.
    let t = window.setTimeout(function tick() { setNow(Date.now()); t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000)); }, 60_000 - (Date.now() % 60_000));
    return () => window.clearTimeout(t);
  }, []);
  const c = countdown(date, now);
  if (!c) return <span className="ring-count">Race day!</span>;
  const parts: [number, string][] = [[c.w, "w"], [c.d, "d"], [c.h, "h"], [c.m, "m"]];
  const label = `${c.w} weeks, ${c.d} days, ${c.h} hours and ${c.m} minutes until race day`;
  return (
    <span className="ring-count" role="timer" aria-label={label} title="Until midnight at the start of race day, Singapore time">
      {parts.map(([n, u]) => <span key={u}><b>{u === "w" ? n : String(n).padStart(2, "0")}</b>{u}</span>)}
    </span>
  );
}

const PHASE: Record<string, string> = { base: "Base", build: "Build", peak: "Peak", taper: "Taper", race_week: "Race week" };

function Rings({ d, open, setOpen }: { d: Dash; open: RingKey | null; setOpen: (k: RingKey | null) => void }) {
  return (
    <div className="rings" role="group" aria-label="Your training at a glance">
      {rings(d).map((r) => (
        <button
          key={r.key} type="button" className="ring-btn" aria-expanded={open === r.key} aria-controls="ring-detail"
          onClick={() => setOpen(open === r.key ? null : r.key)}
        >
          <Ring value={r.value} tone={r.tone}><b>{r.big}</b>{"unit" in r && r.unit ? <small>{r.unit}</small> : null}</Ring>
          <span className="ring-text">
            <span className="ring-label">{r.label}</span>
            <span className={`ring-word${r.tone ? ` t-${r.tone}` : ""}`}>{r.word}</span>
            {r.key === "race" && d.target?.date && d.phase?.phase !== "done" ? <Countdown date={d.target.date} /> : null}
            {r.key === "race" && d.phase && PHASE[d.phase.phase] ? <span className="ring-tag">{PHASE[d.phase.phase]} phase</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}

const DETAIL_TITLE: Record<RingKey, string> = { status: "Your training score", ready: "Readiness", race: "Your race" };

function RingDetail({ d, open, close }: { d: Dash; open: RingKey; close: () => void }) {
  const r = d.readiness;
  return (
    <section className="dsec ring-detail span-all" id="ring-detail" aria-label={DETAIL_TITLE[open]}>
      <div className="dsec-head"><h2>{DETAIL_TITLE[open]}</h2><button type="button" className="link-btn" onClick={close}>Close</button></div>
      {open === "status" ? (
        <>
          <p className="dsec-lead">{d.a.next}</p>
          {d.effect ? <p className="ring-line">Latest workout: {d.effect.text}{d.effect.change ? <b className={d.effect.change > 0 ? "t-good" : "t-warn"}> {d.effect.change > 0 ? `+${d.effect.change}` : `−${-d.effect.change}`}</b> : null}</p> : null}
          {d.history.length >= 3 ? <Sparkline values={d.history.map((h) => h.score)} width={300} height={40} label={`Score after each of your last ${d.history.length} workouts`} /> : null}
          <Parts parts={d.a.parts} openAll />
          <p className="hint">A guide from your plan and Garmin data, not medical advice.</p>
        </>
      ) : open === "ready" ? (
        <>
          <p className="dsec-lead">{r && r.level !== "unknown" ? r.advice : d.connected ? "Wear your watch overnight and sync to see your recovery." : "Connect Garmin to see your recovery."}</p>
          {d.connected ? <button type="button" className="secondary small-btn" onClick={() => openView("training")}>Health details</button> : <button type="button" className="secondary small-btn" onClick={() => getService("account")?.open()}>Connect Garmin</button>}
        </>
      ) : <Race />}
    </section>
  );
}

// ─── This week ──────────────────────────────────────────────────────────────

const WEEKDAY = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-SG", { weekday: "short", timeZone: "UTC" });
/** "16 km", "1800 m" or "45 min" */
const amount = (s: L.PlanSession) => s.sport === "brick" && (s.ride_km || s.run_km) ? `${[s.ride_km, s.run_km].filter(Boolean).join(" + ")} km` : s.distance_km ? `${s.distance_km} km` : s.swim_m ? `${s.swim_m} m` : s.duration_min ? `${s.duration_min} min` : "";
const SPORT_ICON: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", brick: "🚴🏃", strength: "🏋️", rest: "😴" };
const DAY_LETTER = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-SG", { weekday: "narrow", timeZone: "UTC" });
type DayState = "done" | "missed" | "today" | "upcoming" | "rest" | "none";
const STATUS_WORD: Record<DayState, string> = { done: "done", missed: "missed", today: "today", upcoming: "to come", rest: "rest day", none: "" };

/** Monday to Sunday of the current week, from every stored plan week (a plan can start any day). */
function Week({ d }: { d: Dash }) {
  const engine = getCoachEngine();
  const byDate = useMemo(() => activitiesByDate(d.connected ? d.activities : []), [d.activities, d.connected]);
  // 0 is this week; back and forward through the plan's weeks and your past training.
  const [offset, setOffset] = useState(0);
  const monday = addDays(mondayOf(d.today), offset * 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const title = offset === 0 ? "This week" : offset === -1 ? "Last week" : offset === 1 ? "Next week" : `Week of ${WEEKDAY(monday)} ${Number(monday.slice(8))} ${new Date(`${monday}T00:00:00Z`).toLocaleDateString("en-SG", { month: "short", timeZone: "UTC" })}`;
  const range = `${Number(days[0].slice(8))} ${new Date(`${days[0]}T00:00:00Z`).toLocaleDateString("en-SG", { month: "short", timeZone: "UTC" })} – ${Number(days[6].slice(8))} ${new Date(`${days[6]}T00:00:00Z`).toLocaleDateString("en-SG", { month: "short", timeZone: "UTC" })}`;
  const nav = (
    <span className="wk-nav">
      <button type="button" className="icon-btn wk-step" aria-label="Previous week" onClick={() => setOffset((o) => o - 1)}>‹</button>
      <span className="wk-range">{range}</span>
      <button type="button" className="icon-btn wk-step" aria-label="Next week" onClick={() => setOffset((o) => o + 1)}>›</button>
      {offset !== 0 ? <button type="button" className="link-btn wk-today" onClick={() => setOffset(0)}>This week</button> : null}
    </span>
  );
  const all = L.allPlanSessions(d.plan);
  const rows = days.map((date) => {
    const list = all.filter((s) => s.date === date);
    const work = list.filter((s) => s.sport !== "rest");
    // A day's dot: done if every session is, missed if any past one isn't, else what the plan says.
    const sts = work.map((s) => sessionStatus(s, byDate.get(date) ?? [], d.today));
    const st: DayState = !list.length ? "none" : !work.length ? "rest" : sts.every((x) => x === "done") ? "done" : sts.includes("missed") ? "missed" : date === d.today ? "today" : sts.some((x) => x === "done") ? "today" : "upcoming";
    return { date, list, work, st };
  });
  const work = rows.flatMap((r) => r.work);
  if (!work.length && !rows.some((r) => r.st === "rest")) {
    return (
      <Section title={title} meta={all.length ? nav : undefined}>
        <p className="dsec-lead">{!all.length ? "No training plan yet." : offset < 0 ? "No plan for that week." : offset > 0 ? "Not planned yet. The coach plans a week at a time." : "Nothing planned for this week."}</p>
        {offset === 0 || !all.length ? <button type="button" className="primary small-btn" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>{all.length ? "Plan this week" : "Plan my training"}</button> : null}
      </Section>
    );
  }
  const done = work.filter((s) => sessionStatus(s, byDate.get(s.date) ?? [], d.today) === "done");
  // The plan week's own focus line ("Aerobic base, one long run"), when the coach gave one.
  const focus = L.planWeeks(d.plan).find((w) => { const [a, b] = L.weekRange(w); return a <= monday && monday <= b || (a <= days[6] && days[6] <= b); })?.focus || "";
  const hrs = (xs: L.PlanSession[]) => Math.round((xs.reduce((t, x) => t + L.sessionMinutes(x), 0) / 60) * 10) / 10;
  return (
    <Section title={title} meta={nav}>
      {focus ? <p className="wd-focus">{focus}</p> : null}
      <ol className="week-dots">
        {rows.map((r) => {
          const what = r.st === "none" ? "nothing planned" : r.st === "rest" ? "rest day" : r.work.map((s) => s.title).join(" + ");
          return (
            <li key={r.date} className={`wd-${r.st}${r.date === d.today ? " is-today" : ""}`} title={`${what}: ${STATUS_WORD[r.st]}`}>
              <span className="wd-dot" aria-hidden="true">{r.st === "done" ? "✓" : ""}</span>
              <span className="wd-day">{DAY_LETTER(r.date)}</span>
              <span className="sr-only">{what}, {STATUS_WORD[r.st]}</span>
            </li>
          );
        })}
      </ol>
      <div className="wd-hours"><div className="pg-bar"><i style={{ width: `${hrs(work) ? (hrs(done) / hrs(work)) * 100 : 0}%` }} /></div><span>{done.length} of {work.length} done · {hrs(done)} of {hrs(work)} h</span></div>
      {/* Every day of the week, Monday to Sunday, with what's planned and how it went. */}
      <ol className="wd-days" aria-label="This week's plan, day by day">
        {rows.map((r) => {
          const items = r.list.length ? r.list : [null];
          return (
            <li key={r.date} className={`wd-row wd-${r.st}${r.date === d.today ? " is-today" : ""}`}>
              <span className="wd-when">{r.date === d.today ? "Today" : WEEKDAY(r.date)}<small>{Number(r.date.slice(8))}</small></span>
              <span className="wd-sessions">
                {items.map((x, i) => {
                  const st = x && x.sport !== "rest" ? sessionStatus(x, byDate.get(r.date) ?? [], d.today) : null;
                  return (
                    <span className={`wd-session${st ? ` is-${st}` : ""}`} key={i}>
                      <span className="wd-icon" aria-hidden="true">{x ? SPORT_ICON[x.sport] ?? "•" : ""}</span>
                      <span className="wd-what">{!x ? "Nothing planned" : x.sport === "rest" ? "Rest" : x.title}</span>
                      {x && x.sport !== "rest" ? <span className="wd-amt">{amount(x)}</span> : null}
                      {st === "done" ? <span className="wd-mark done" title="Done">✓<span className="sr-only"> done</span></span>
                        : st === "missed" ? <span className="wd-mark missed" title="Missed">✕<span className="sr-only"> missed</span></span> : null}
                    </span>
                  );
                })}
              </span>
            </li>
          );
        })}
      </ol>
      {work.length && done.length === work.length ? <p className="wd-done-note">Every session done{offset === 0 ? " this week" : ""}. Nice work!</p> : null}
    </Section>
  );
}

// ─── What drives the score ──────────────────────────────────────────────────

/** Plain words for a part's score, so nobody has to read a ratio. */
function partWord(p: Part): string {
  if (p.score === null) return "Not yet";
  const s = p.score;
  switch (p.key) {
    case "load": return s >= 90 ? "Productive" : s >= 55 ? "Building fast" : s >= 30 ? "Light" : "Too much";
    case "fitness": return s >= 82 ? "Improving" : s >= 60 ? "Steady" : "Slipping";
    case "recovery": return s >= 80 ? "Recovered" : s >= 60 ? "OK" : "Tired";
    default: return s >= 85 ? "Great" : s >= 70 ? "Good" : s >= 50 ? "Fair" : "Behind";
  }
}
const SHORT: Record<Part["key"], string> = { plan: "Plan", load: "Load", fitness: "Fitness", race: "Race goal", recovery: "Recovery" };

function Parts({ parts, openAll = false }: { parts: Part[]; openAll?: boolean }) {
  return (
    <ul className="parts">
      {parts.map((p) => (
        <li key={p.key}>
          <details open={openAll || undefined}>
            <summary>
              <span className="part-name">{SHORT[p.key]}</span>
              <span className="pg-bar"><i className={p.tone ? `b-${p.tone}` : ""} style={{ width: `${p.score ?? 0}%` }} /></span>
              <span className={`part-word${p.tone ? ` t-${p.tone}` : ""}`}>{partWord(p)}</span>
            </summary>
            <p>{p.text}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

function Drivers({ d }: { d: Dash }) {
  return (
    <Section title="What drives your score" meta="Tap one for why">
      <Parts parts={d.a.parts} />
      {d.a.score !== null ? <p className="tip"><b>Tip</b> {d.a.next}</p> : null}
      {d.effect ? (
        <p className="drv-latest">
          <span>Latest: {d.effect.text}</span>
          {d.effect.change ? <b className={d.effect.change > 0 ? "t-good" : "t-warn"}>{d.effect.change > 0 ? `+${d.effect.change}` : `−${-d.effect.change}`}</b> : null}
        </p>
      ) : null}
    </Section>
  );
}

// ─── At a glance ────────────────────────────────────────────────────────────

/** Seven little bars (today in the brand colour) with a dashed line at the athlete's normal. */
function MiniBars({ bars, normal, label, today }: { bars: (number | null)[]; normal: number | null; label: string; today: string }) {
  const vals = bars.filter((x): x is number => x !== null);
  const max = Math.max(...vals, normal ?? 0, 1);
  const min = Math.min(...vals, normal ?? Infinity);
  // Start the scale a little under the lowest value, so day-to-day changes show (HRV 40 vs 44).
  const floor = vals.length && min !== Infinity ? Math.max(0, min - (max - min) * 0.6 - max * 0.05) : 0;
  const h = (v: number) => Math.max(8, ((v - floor) / (max - floor || 1)) * 100);
  const letters = bars.map((_, i) => new Date(Date.parse(`${addDays(today, i - 6)}T00:00:00Z`)).toLocaleDateString("en-SG", { weekday: "narrow", timeZone: "UTC" }));
  return (
    <div className="gl-bars" role="img" aria-label={`${label}, last 7 days`}>
      {normal !== null ? <i className="gl-normal" style={{ bottom: `calc(14px + (100% - 14px) * ${h(normal) / 100})` }} aria-hidden="true" /> : null}
      {bars.map((v, i) => (
        <span key={i} className={`gl-bar${i === 6 ? " is-today" : ""}${v === null ? " is-empty" : ""}`}>
          <i style={{ height: v === null ? undefined : `${h(v)}%` }} />
          <small>{letters[i]}</small>
        </span>
      ))}
    </div>
  );
}

function Glance({ d }: { d: Dash }) {
  // WHOOP/Oura-style tiles: the latest value, a status in words, how it compares with your normal,
  // and the week as bars. Logic: glance.ts.
  const tiles = useMemo(() => {
    const w = d.wellness, t = d.today;
    const sports = d.activities.filter((a) => sportOf(a.type) !== "other");
    const daily = Array.from({ length: 7 }, (_, i) => { const day = addDays(t, i - 6); return sports.filter((a) => sgDate(a.startTime) === day).reduce((s, a) => s + a.distance, 0); });
    const weekAgo = addDays(t, -6), twoWeeksAgo = addDays(t, -13);
    const prev = sports.filter((a) => { const day = sgDate(a.startTime); return day >= twoWeeksAgo && day < weekAgo; }).reduce((s, a) => s + a.distance, 0);
    const workouts = sports.filter((a) => sgDate(a.startTime) >= weekAgo).length;
    return [G.sleepTile(w, t), G.hrvTile(w, t), G.rhrTile(w, t), G.vo2Tile(w, t), G.distanceTile(daily, prev, workouts)];
  }, [d.wellness, d.today, d.activities]);
  if (!d.connected) {
    return (
      <Section title="At a glance" wide>
        <p className="dsec-lead">Connect Garmin or Intervals.icu (COROS, WHOOP, Polar, Oura…) for sleep, HRV, resting heart rate, VO2 max and distance.</p>
        <button type="button" className="secondary small-btn" onClick={() => openView("profile")}>Connect a device</button>
      </Section>
    );
  }
  return (
    <Section title="At a glance" wide meta={<button type="button" className="link-btn" onClick={() => openView("training")}>More</button>}>
      <div className="glance">
        {tiles.map((x) => (
          <button key={x.key} type="button" className={`glance-tile tone-${x.tone}`} onClick={() => openView("training")}>
            <span className="gl-top">
              <span className="gl-label"><span aria-hidden="true">{x.icon}</span> {x.label}</span>
              <span className="gl-status">{x.status}</span>
            </span>
            <span className="gl-value">{x.value ?? "–"}{x.value && x.unit ? <small>{x.unit}</small> : null}</span>
            <span className="gl-note">{x.note}</span>
            <MiniBars bars={x.bars} normal={x.normal} label={x.label} today={d.today} />
          </button>
        ))}
      </div>
    </Section>
  );
}

// ─── The page ───────────────────────────────────────────────────────────────

function Section({ title, meta, wide = false, children }: { title: string; meta?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`dsec${wide ? " span-all" : ""}`}>
      <div className="dsec-head"><h2>{title}</h2>{meta ? <span className="dsec-meta">{meta}</span> : null}</div>
      {children}
    </section>
  );
}

/** The top of the Dashboard: the rings with their details, then the week, the score's drivers and health tiles. */
export function DashboardTop({ today }: { today: ReactNode }) {
  const d = useDash();
  const [open, setOpen] = useState<RingKey | null>(null);
  // One grid for the whole top of the page, so columns line up from row to row and the cards in a
  // row share a height (dashboard.css): the rings as a full-width bar (a ring's details open under
  // it), then today, the week and the score's drivers, then the health tiles across the page.
  return (
    <div className="dash-grid">
      <section className="dsec dsec-rings span-all" aria-label="At a glance">
        <Rings d={d} open={open} setOpen={setOpen} />
      </section>
      {open ? <RingDetail d={d} open={open} close={() => setOpen(null)} /> : null}
      <div className="dash-cell">{today}</div>
      <Week d={d} />
      <Drivers d={d} />
      <Glance d={d} />
    </div>
  );
}
