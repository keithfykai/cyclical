// Training module (new): Garmin Connect sync, readiness and recovery, a training dashboard (weekly
// volume by sport, pace/speed and HR trends, VO2 max, training load, PRs, race predictions). Ported from run_bro (garminStore, activityStore, insights,
// readiness, stats screens) and generalised for triathlon (ride / run / swim).
// Owns slots training.panel and activities.feed (the app's default view). Garmin is a signed-in
// feature: the key lives in the account dialog's profile section. Writes store.garmin. Registers the "training" service and a coach
// context provider.
import { INTERVALS_STALE_MS, getIntervals, setIntervalsAccount, syncIntervals } from "./intervalsSync.ts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getAppState, registerService, useAppState } from "../../app/store.ts";
import type { DailyWellness, Readiness } from "../../app/types.ts";
import { InSlot } from "../../app/slots.tsx";
import { Card } from "../../shared/Card.tsx";
import { openView } from "../../app/views.ts";
import { allPlanSessions, trainingPhase } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { registerCoachContextProvider } from "../coach/coachContext.ts";
import {
  bestBaseEffort, formatDuration, sportOf, formatMinutes, formatPace, garminVo2, loadRatio, personalRecords, predictRace,
  predictRuns, raceTarget, weeklyBySport, weeklyLoad, weeklyTrend,
} from "./analytics.ts";
import type { CutoffStatus, Range, TriPrediction } from "./analytics.ts";
import { TrendLine, StackedBars } from "./Charts.tsx";
import { buildCoachSummary } from "./coachSummary.ts";
import { coachProfileAndPlan, todaySg } from "./coachData.ts";
import { ActivitiesFeed, GarminPrompt } from "./ActivitiesFeed.tsx";
import { assess, assessmentText } from "../home/assessment.ts";
import { HealthCards } from "../home/HealthCards.tsx";
import { LoadChart } from "../home/LoadChart.tsx";
import { TrainingCalendar } from "../home/Calendar.tsx";
import { openActivity } from "./openActivity.ts";
import { activitiesByDate, isSessionDone } from "../home/calendar.ts";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { autoAdapt } from "./autoAdapt.ts";
import { actualHours, buildWorkoutLog, markHandled, workoutLogText, workoutsToAdapt } from "./workoutLog.ts";
import { getTrainingData, isStale, setGarminAccount, syncGarmin } from "./garminSync.ts";
import { useReadinessSuggestion, useTrainingData } from "./hooks.ts";
import { generateInsights } from "./insights.ts";
import { latestMetric } from "./readiness.ts";
import "./training.css";

export { GarminKeyCard } from "./GarminKeyCard.tsx";
export { useReadinessSuggestion } from "./hooks.ts";

const SPORTS = [
  { key: "ride", label: "Ride", color: "var(--brand)" },
  { key: "run", label: "Run", color: "var(--park)" },
  { key: "swim", label: "Swim", color: "var(--shelter, #0f9d8a)" },
  { key: "other", label: "Other", color: "var(--muted)" },
];

const SPORT_EMOJI: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", strength: "🏋️", other: "•" };

function currentSummary() {
  const g = getAppState().garmin;
  if (!g.connected && !g.intervals) return null;
  return buildCoachSummary({ activities: getTrainingData().activities, wellness: g.wellness, readiness: g.readiness });
}

/** Adapts the plan after a sync, once the account, the coach and the athlete are all free. */
function useAutoAdapt(): void {
  const engine = getCoachEngine();
  const version = useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  const { activities } = useTrainingData();
  const syncing = useAppState((s) => s.garmin.syncing);
  const lastSync = useAppState((s) => s.garmin.lastSync);
  const ready = useAppState((s) => s.accountReady);
  const coachOpen = useAppState((s) => s.coachOpen);
  useEffect(() => {
    const t = setTimeout(() => { void autoAdapt(); }, 1500);
    return () => clearTimeout(t);
  }, [version, activities, syncing, lastSync, ready, coachOpen]);
}

/** Every synced workout against the coach's plan, or null when Garmin isn't connected. */
function currentLog() {
  if (!getAppState().garmin.connected && !getAppState().garmin.intervals) return null;
  const sessions = allPlanSessions(coachProfileAndPlan().plan);
  return { sessions, log: buildWorkoutLog(getTrainingData().activities, sessions, todaySg()) };
}

export function Training() {
  // Restore, auto-sync when stale (and when the tab comes back), and register with the coach.
  // Garmin follows the signed-in account (and is off when signed out).
  const uid = useAppState((s) => s.user?.uid ?? null);
  useEffect(() => { setGarminAccount(uid); void setIntervalsAccount(uid); }, [uid]);
  useAutoAdapt();

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (getAppState().garmin.connected && isStale()) void syncGarmin();
      const iv = getIntervals();
      if (iv.status?.connected && (!iv.lastSync || Date.now() - iv.lastSync > INTERVALS_STALE_MS)) void syncIntervals();
    };
    document.addEventListener("visibilitychange", onVis);
    const timer = setInterval(onVis, 5 * 60_000); // an open page picks up new workouts too
    const offService = registerService("training", {
      coachSummary: () => {
        const s = currentSummary();
        return s ? { ...s } : null;
      },
      sync: () => syncGarmin(),
      actual: () => {
        if (!getAppState().garmin.connected && !getAppState().garmin.intervals) return null;
        const { activities } = getTrainingData();
        const byDate = activitiesByDate(activities);
        return { isDone: (s) => isSessionDone(s, byDate.get(s.date)), hours: (from, to) => actualHours(activities, from, to) };
      },
      planAdapted: () => {
        const c = currentLog();
        const ids = c ? workoutsToAdapt(c.log, c.sessions, todaySg()).map((e) => e.id) : [];
        markHandled(ids);
        return ids;
      },
    });
    const offContext = registerCoachContextProvider(() => {
      const c = currentLog();
      // The log goes first: the end is what's trimmed when the context is too long.
      const { profile, plan } = coachProfileAndPlan();
      const score = c ? assessmentText(assess({ activities: getTrainingData().activities, sessions: c.sessions, profile, season: plan?.season ?? null, wellness: getAppState().garmin.wellness, connected: true })) : "";
      return [score, c ? workoutLogText(c.log) : "", currentSummary()?.text ?? ""].filter(Boolean).join("\n\n");
    });
    return () => { document.removeEventListener("visibilitychange", onVis); clearInterval(timer); offService(); offContext(); };
  }, []);

  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const readiness = useAppState((s) => s.garmin.readiness);
  const wellness = useAppState((s) => s.garmin.wellness);
  const { activities } = useTrainingData();

  return (
    <>
    <InSlot name="activities.feed">
      <ActivitiesFeed />
    </InSlot>
    <InSlot name="training.panel">
      {connected ? (
        <div className="tr-grid">
          <HealthCards />
          <LoadChart />
          <TrainingCalendar onOpenActivity={openActivity} />
        </div>
      ) : null}
      <Card collapseKey="trainingCard" id="trainingCard" headingId="h-training" title="Training" step="📈" stepIcon meta={connected ? "Garmin" : undefined}>
        {connected ? (
          <>
            <ReadinessBlock readiness={readiness} wellness={wellness} activities={activities} />
            <Dashboard activities={activities} wellness={wellness} />
          </>
        ) : (
          <GarminPrompt what="readiness, weekly training by sport, trends, VO2 max, training load, PRs and race predictions" />
        )}
      </Card>
    </InSlot>
    </>
  );
}

/** Kept for callers that opened the old Training card: now switches the panel to Training. */
export function openTrainingCard(): void {
  openView("training");
}

// ─── Readiness and recovery tiles ───────────────────────────────────────────

function ReadinessBlock({ readiness, wellness, activities }: { readiness: Readiness | null; wellness: DailyWellness[]; activities: TrainingActivity[] }) {
  const suggestion = useReadinessSuggestion();
  const r = readiness;
  const hrv = latestMetric(wellness, "hrv");
  const hrvStatus = latestMetric(wellness, "hrvStatus");
  const rhr = latestMetric(wellness, "restingHeartRate");
  const sleepS = latestMetric(wellness, "sleepSeconds");
  const sleepScore = latestMetric(wellness, "sleepScore");
  const bb = latestMetric(wellness, "bodyBatteryHigh");
  const stress = latestMetric(wellness, "avgStress");
  const vRun = useMemo(() => garminVo2(activities, wellness, "run"), [activities, wellness]);
  const vRide = useMemo(() => garminVo2(activities, wellness, "ride"), [activities, wellness]);
  return (
    <div className="tr-section">
      <h3>Today's readiness</h3>
      {r ? (
        <div className="tr-readiness">
          <span className="score" style={{ background: r.color }}>{r.score ?? "–"}</span>
          <span className="what">{r.label}</span>
          <span className="detail">{r.advice}</span>
        </div>
      ) : (
        <p className="hint">Wear your watch overnight and sync to see recovery.</p>
      )}
      {suggestion && (
        <p className="tr-suggest"><b>{suggestion.headline}</b><span className="hint">Suggested from your readiness and usual distance.</span></p>
      )}
      <div className="tr-tiles">
        <Tile k="HRV" v={hrv != null ? `${Math.round(hrv)}` : "–"} s={hrvStatus ? hrvStatus.toLowerCase().replace(/_/g, " ") : "ms, last night"} />
        <Tile k="Resting HR" v={rhr != null ? `${Math.round(rhr)}` : "–"} s="bpm" />
        <Tile k="Sleep" v={sleepS != null ? `${(sleepS / 3600).toFixed(1)} h` : "–"} s={sleepScore != null ? `score ${Math.round(sleepScore)}` : ""} />
        <Tile k="Body Battery" v={bb != null ? `${Math.round(bb)}` : "–"} s="high" />
        {stress != null && <Tile k="Stress" v={`${Math.round(stress)}`} s="avg" />}
        <Tile k="VO2 max run" v={vRun ? `${vRun.latest}` : "–"} s="Garmin" />
        <Tile k="VO2 max ride" v={vRide ? `${vRide.latest}` : "–"} s="Garmin" />
      </div>
    </div>
  );
}

function Tile({ k, v, s }: { k: string; v: string; s?: string }) {
  return <div className="tr-tile"><span className="k">{k}</span><span className="v">{v}</span>{s ? <span className="s">{s}</span> : null}</div>;
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

function Dashboard({ activities, wellness }: { activities: TrainingActivity[]; wellness: DailyWellness[] }) {
  const [unit, setUnit] = useState<"km" | "min">("km");
  const now = useNowDaily();
  const weeks = useMemo(() => weeklyBySport(activities, 8, now), [activities, now]);
  const load = useMemo(() => loadRatio(activities, now), [activities, now]);
  const loadWeeks = useMemo(() => weeklyLoad(activities, 8, now), [activities, now]);
  const pace = useMemo(() => weeklyTrend(activities, "pace", { now }), [activities, now]);
  const speed = useMemo(() => weeklyTrend(activities, "speed", { now }), [activities, now]);
  const swim = useMemo(() => weeklyTrend(activities, "swimPace", { now }), [activities, now]);
  const hr = useMemo(() => weeklyTrend(activities, "hr", { now }), [activities, now]);
  const vRun = useMemo(() => garminVo2(activities, wellness, "run"), [activities, wellness]);
  const vRide = useMemo(() => garminVo2(activities, wellness, "ride"), [activities, wellness]);
  const prs = useMemo(() => personalRecords(activities), [activities]);
  const insights = useMemo(() => generateInsights(activities, now), [activities, now]);

  if (!activities.length) return <p className="hint">No Garmin activities synced yet.</p>;
  const thisWeek = weeks[weeks.length - 1];
  const data = weeks.map((w) => ({
    label: w.label,
    values: Object.fromEntries(SPORTS.map((s) => [s.key, unit === "km" ? w[s.key as "ride"].km : w[s.key as "ride"].minutes])),
  }));

  return (
    <>
      {insights.length > 0 && (
        <div className="tr-section">
          <h3>Insights</h3>
          <ul className="tr-insights">
            {insights.map((i) => (
              <li key={i.type} className={`tr-insight ${i.severity}`}>
                <b>{i.title}</b>{i.metric ? <span className="meta"> {i.metric}{i.metricLabel ? ` ${i.metricLabel}` : ""}</span> : null}
                <span className="hint">{i.body}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="tr-section">
        <div className="sub-head">
          <h3>Weekly training</h3>
          <div className="tr-tabs" role="group" aria-label="Units">
            <button type="button" aria-pressed={unit === "km"} onClick={() => setUnit("km")}>Distance</button>
            <button type="button" aria-pressed={unit === "min"} onClick={() => setUnit("min")}>Time</button>
          </div>
        </div>
        {thisWeek && (
          <p className="tr-row">
            <span>This week:</span>
            <span>🚴 {thisWeek.ride.km} km · {formatMinutes(thisWeek.ride.minutes)}</span>
            <span>🏃 {thisWeek.run.km} km · {formatMinutes(thisWeek.run.minutes)}</span>
            <span>🏊 {Math.round(thisWeek.swim.km * 1000)} m · {formatMinutes(thisWeek.swim.minutes)}</span>
          </p>
        )}
        <StackedBars data={data} series={SPORTS} unit={unit === "km" ? "km" : "min"} title={`Weekly ${unit === "km" ? "distance" : "time"} by sport`} />
      </div>

      <div className="tr-section">
        <h3>Training load</h3>
        {load.ratio != null ? (
          <p className="tr-row">
            <span className={`tr-big tr-load-${load.status}`}>{load.ratio.toFixed(2)}</span>
            <span>7-day {load.acute} vs 28-day weekly average {load.chronic}</span>
          </p>
        ) : null}
        <p className="hint">{load.label} {load.basis === "garmin" ? "Uses Garmin's training load." : "Based on training time (no Garmin training load)."}</p>
        <TrendLine points={loadWeeks} title="Weekly load" format={(v) => String(v)} />
      </div>

      <div className="tr-section">
        <h3>Trends (12 weeks)</h3>
        <span className="meta">Ride speed (km/h)</span>
        <TrendLine points={speed} title="Ride speed" format={(v) => `${v} km/h`} />
        <span className="meta">Run pace (/km)</span>
        <TrendLine points={pace} title="Run pace" invert format={(v) => `${formatPace(v)}/km`} color="var(--park)" />
        {swim.some((p) => p.value != null) && (
          <>
            <span className="meta">Swim pace (/100 m)</span>
            <TrendLine points={swim} title="Swim pace" invert format={(v) => `${formatPace(v)}/100m`} color="var(--shelter, #0f9d8a)" />
          </>
        )}
        <span className="meta">Average heart rate (bpm)</span>
        <TrendLine points={hr} title="Average heart rate" format={(v) => `${v} bpm`} color="var(--off)" />
      </div>

      <div className="tr-section">
        <h3>VO2 max (Garmin)</h3>
        {vRun || vRide ? (
          <>
            {vRun && <><span className="meta">Running · {vRun.latest}</span><TrendLine points={vRun.history.slice(-30).map((p) => ({ label: dateLabel(p.time), value: p.value }))} title="Running VO2 max" color="var(--park)" height={56} /></>}
            {vRide && <><span className="meta">Cycling · {vRide.latest}</span><TrendLine points={vRide.history.slice(-30).map((p) => ({ label: dateLabel(p.time), value: p.value }))} title="Cycling VO2 max" height={56} /></>}
          </>
        ) : <p className="hint">No VO2 max from Garmin yet (it needs outdoor runs or rides with heart rate, and power for cycling).</p>}
      </div>

      <Predictions activities={activities} now={now} />

      <p className="hint">Every ride, run and swim, with splits and maps, is on the <button type="button" className="link-btn" onClick={() => openView("activities")}>Dashboard</button>.</p>

      {prs.length > 0 && (
        <div className="tr-section">
          <h3>Personal records</h3>
          <table className="tr-table">
            <tbody>
              {prs.map((p) => (
                <tr key={p.key}><th scope="row">{p.label}</th><td className="num">{p.value}</td><td className="num">{dateLabel(p.date)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="hint">Run times are estimated from average pace over runs at least that long.</p>
        </div>
      )}
    </>
  );
}

function Predictions({ activities, now }: { activities: TrainingActivity[]; now: number }) {
  const base = useMemo(() => bestBaseEffort(activities, now), [activities, now]);
  const [{ profile }, setCoach] = useState(() => coachProfileAndPlan());
  // The race picker lives in the coach: re-read it when the page regains focus.
  useEffect(() => {
    const re = () => setCoach(coachProfileAndPlan());
    window.addEventListener("focus", re);
    const t = setInterval(re, 30_000);
    return () => { window.removeEventListener("focus", re); clearInterval(t); };
  }, []);
  const race = raceTarget(profile);
  const phase = race?.date ? trainingPhase(race.date, todaySg()) : null;
  const racePred = race ? predictRace(race, activities, now) : null;
  const forKm = race && !race.legs && race.km ? ` for ${Math.round(race.km * 10) / 10} km` : "";
  const missing = !race ? "" : race.legs || race.km
    ? race.sport === "ride" ? "Ride outdoors (10 km or more) in the last 60 days to predict this event."
      : race.sport === "swim" ? "Log a swim in the last 60 days to predict this swim."
      : "Not enough recent training to predict this race."
    : race.sport === "ride" || race.sport === "swim" ? "Add the race distance in the coach's profile to predict this event."
      : "Set the race type (a triathlon, 5K to ultra, cycling event or swim) in the coach's profile to predict this race.";
  return (
    <div className="tr-section">
      <h3>Race predictions</h3>
      {race && (
        <div className="tr-suggest">
          <b>{race.name}{race.date ? ` · ${race.date}` : ""}</b>
          {race.name !== race.typeLabel && race.typeLabel !== "Race" && <span className="hint">{race.typeLabel}</span>}
          {phase && <span className="hint">{phase.phase === "done" ? "Race day has passed." : phase.days === 0 ? "Race day is today." : `${phase.weeks} week${phase.weeks === 1 ? "" : "s"} (${phase.days} days) to race day · ${phase.phase.replace("_", " ")} phase`}</span>}
          {racePred?.tri && <TriBreakdown tri={racePred.tri} />}
          {racePred && !racePred.tri && (
            <span className="tr-row">
              {racePred.swim != null && <span>🏊 {formatDuration(racePred.swim)}{race.legs ? "" : forKm}</span>}
              {racePred.ride != null && <span>🚴 {formatDuration(racePred.ride)}{race.legs ? "" : forKm}</span>}
              {racePred.run != null && <span>🏃 {formatDuration(racePred.run)}{race.legs ? "" : forKm}</span>}
              {racePred.run == null && racePred.ride == null && racePred.swim == null && (
                <span className="hint">{missing}</span>
              )}
            </span>
          )}
          {race.sport === "run" && !race.legs && race.km != null && race.km > 42.195 && racePred?.run != null && (
            <span className="hint">Riegel's formula is optimistic beyond the marathon: expect an ultra to take longer, more so on trails or with climbing.</span>
          )}
          {race.sport === "ride" && racePred?.ride != null && <span className="hint">From your 60-day average outdoor ride speed; drafting, climbing and pacing on the day will change it.</span>}
          {race.sport === "swim" && racePred?.swim != null && <span className="hint">From your 60-day average swim pace; open water, currents and a wetsuit will change it.</span>}
        </div>
      )}
      {base ? (
        <>
          <table className="tr-table">
            <tbody>
              {predictRuns(base).map((p) => (
                <tr key={p.key}><th scope="row">{p.label}</th><td className="num">{formatDuration(p.seconds)}</td><td className="num">{formatPace(p.seconds / p.km)}/km</td></tr>
              ))}
            </tbody>
          </table>
          <p className="hint">Riegel's formula from your best recent run: {base.km.toFixed(1)} km in {formatDuration(base.seconds)} on {dateLabel(base.date)}.</p>
        </>
      ) : <p className="hint">Run 3 km or more to get running race-time predictions.</p>}
      {!race && <p className="hint">Pick a race in the coach's profile to see a prediction and the weeks to race day.</p>}
    </div>
  );
}

const CUTOFF_CLASS: Record<CutoffStatus, string> = { comfortable: "tr-load-optimal", close: "tr-load-high", at_risk: "tr-load-spike" };

/** A best–likely time range, or one time when they round to the same minute. */
function rangeText(r: Range): string {
  const a = formatDuration(r.best);
  const b = formatDuration(r.likely);
  return Math.round(r.best / 60) === Math.round(r.likely / 60) ? b : `${a}–${b}`;
}

/** Triathlon legs (best–likely), transitions, total, assumptions and the cut-off status. */
function TriBreakdown({ tri }: { tri: TriPrediction }) {
  const rows: { key: string; label: string; r: Range | null; missing: string }[] = [
    { key: "swim", label: "🏊 Swim (open water)", r: tri.swim, missing: "Log a swim in the last 60 days" },
    { key: "ride", label: "🚴 Bike", r: tri.ride, missing: "Ride outdoors (10 km or more) in the last 60 days" },
    { key: "run", label: "🏃 Run (off the bike)", r: tri.run, missing: "Run 3 km or more" },
    { key: "tr", label: "T1 + T2", r: tri.transitions, missing: "" },
  ];
  const fat = (x: number) => Math.round(x * 100);
  return (
    <>
      <table className="tr-table">
        <tbody>
          {rows.map((x) => (
            <tr key={x.key}>
              <th scope="row">{x.label}</th>
              <td className="num">{x.r ? rangeText(x.r) : <span className="hint">{x.missing}</span>}</td>
            </tr>
          ))}
          <tr><th scope="row"><strong>Total</strong></th><td className="num"><strong>{tri.total ? rangeText(tri.total) : "--"}</strong></td></tr>
        </tbody>
      </table>
      {tri.cutoff && <div className={CUTOFF_CLASS[tri.cutoff.status]}>{tri.cutoff.label}</div>}
      <p className="hint">
        Best to likely. Open water +3–8 %, a steadier bike for the distance, {tri.climbM != null ? `${Math.round(tri.climbM)} m of bike climbing` : "a flat bike course (add the climbing in the coach's profile)"}, run +{fat(tri.runFatigue.best)}–{fat(tri.runFatigue.likely)} % for tired legs{tri.longestRunKm > 0 ? ` (longest recent run ${tri.longestRunKm.toFixed(1)} km)` : ""}.
      </p>
    </>
  );
}

function dateLabel(t: number): string {
  return new Date(t).toLocaleDateString("en", { month: "short", day: "numeric" });
}

/** "Now", refreshed hourly so week buckets roll over without a reload. */
function useNowDaily(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
