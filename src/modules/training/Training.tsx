// Training module (new): Garmin Connect sync, readiness and recovery, a training dashboard (weekly
// volume by sport, pace/speed and HR trends, VO2 max, training load, PRs, race predictions) and
// live heart rate over Bluetooth. Ported from run_bro (garminStore, activityStore, insights,
// readiness, stats screens) and generalised for triathlon (ride / run / swim).
// Owns slot training.panel. Writes store.garmin. Registers the "training" service and a coach
// context provider.
import { useEffect, useMemo, useState } from "react";
import { getAppState, registerService, useAppState } from "../../app/store.ts";
import type { DailyWellness, Readiness } from "../../app/types.ts";
import { InSlot } from "../../app/slots.tsx";
import { Card, expandSection } from "../../shared/Card.tsx";
import { trainingPhase } from "../../lib/coach.ts";
import type { TrainingActivity } from "../../services/garmin/types.ts";
import { registerCoachContextProvider } from "../coach/coachContext.ts";
import {
  bestBaseEffort, formatDuration, sportOf, formatMinutes, formatPace, garminVo2, loadRatio, personalRecords, predictRace,
  predictRuns, raceTarget, weeklyBySport, weeklyLoad, weeklyTrend,
} from "./analytics.ts";
import { TrendLine, StackedBars } from "./Charts.tsx";
import { buildCoachSummary } from "./coachSummary.ts";
import { coachProfileAndPlan, todaySg } from "./coachData.ts";
import { ActivityDetail } from "./ActivityDetail.tsx";
import { GarminKeyCard } from "./GarminKeyCard.tsx";
import { getTrainingData, initGarmin, isStale, syncGarmin, syncIfStale } from "./garminSync.ts";
import { useReadinessSuggestion, useTrainingData } from "./hooks.ts";
import { LiveHeartRateSlot } from "./LiveHeartRate.tsx";
import { generateInsights } from "./insights.ts";
import { latestMetric } from "./readiness.ts";
import "./training.css";

export { GarminKeyCard } from "./GarminKeyCard.tsx";
export { LiveHeartRateSlot } from "./LiveHeartRate.tsx";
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
  if (!g.connected) return null;
  return buildCoachSummary({ activities: getTrainingData().activities, wellness: g.wellness, readiness: g.readiness });
}

export function Training() {
  // Restore, auto-sync when stale (and when the tab comes back), and register with the coach.
  useEffect(() => {
    initGarmin();
    void syncIfStale();
    const onVis = () => { if (document.visibilityState === "visible" && getAppState().garmin.connected && isStale()) void syncGarmin(); };
    document.addEventListener("visibilitychange", onVis);
    const offService = registerService("training", {
      coachSummary: () => {
        const s = currentSummary();
        return s ? { ...s } : null;
      },
      sync: () => syncGarmin(),
    });
    const offContext = registerCoachContextProvider(() => currentSummary()?.text ?? "");
    return () => { document.removeEventListener("visibilitychange", onVis); offService(); offContext(); };
  }, []);

  const connected = useAppState((s) => s.garmin.connected);
  const readiness = useAppState((s) => s.garmin.readiness);
  const wellness = useAppState((s) => s.garmin.wellness);
  const { activities } = useTrainingData();

  return (
    <>
    <InSlot name="topbar.training">
      <button
        type="button" className="account-btn training-btn" id="trainingBtn" aria-controls="trainingCard"
        onClick={openTrainingCard}
      >
        Training
      </button>
    </InSlot>
    <InSlot name="training.panel">
      <Card collapseKey="trainingCard" id="trainingCard" headingId="h-training" title="Training" step="📈" stepIcon meta={connected ? "Garmin" : undefined}>
        {connected ? (
          <>
            <ReadinessBlock readiness={readiness} wellness={wellness} activities={activities} />
            <Dashboard activities={activities} wellness={wellness} />
            <GarminKeyCard />
          </>
        ) : (
          <>
            <p className="hint">Connect Garmin to see readiness, weekly training by sport, trends, VO2 max, training load, PRs and race predictions here, and to give the coach your recent training.</p>
            <GarminKeyCard />
          </>
        )}
        <LiveHeartRateSlot />
      </Card>
    </InSlot>
    </>
  );
}

/** The top bar's Training button: opens the Training card and brings it into view. */
export function openTrainingCard(): void {
  expandSection("trainingCard");
  // Wait a frame-ish for the expanded card to render (rAF doesn't fire in background tabs).
  setTimeout(() => {
    const el = document.getElementById("trainingCard");
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.querySelector<HTMLElement>(".chev")?.focus({ preventScroll: true });
  }, 50);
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
  const recent = useMemo(() => [...activities].sort((a, b) => b.startTime - a.startTime).slice(0, 8), [activities]);
  const { detailIds, detailsPending } = useTrainingData();
  const withDetails = useMemo(() => new Set(detailIds), [detailIds]);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? activities.find((a) => a.id === openId) ?? null : null;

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

      <div className="tr-section">
        <h3>Recent activities</h3>
        <table className="tr-table">
          <tbody>
            {recent.map((a) => {
              const sport = sportOf(a.type);
              const rate = sport === "ride" ? (a.avgSpeed ? `${a.avgSpeed.toFixed(1)} km/h` : "")
                : sport === "run" ? (a.avgPace ? `${formatPace(a.avgPace)}/km` : "")
                : sport === "swim" && a.distance ? `${formatPace(a.avgPace / 10)}/100m` : "";
              const has = withDetails.has(a.id);
              return (
                <tr key={a.id} className={openId === a.id ? "open" : undefined}>
                  <th scope="row">
                    <button type="button" className="tr-act" aria-expanded={openId === a.id} onClick={() => setOpenId(openId === a.id ? null : a.id)}>
                      {SPORT_EMOJI[sport]} {a.name}
                    </button>
                    <br /><span className="meta">{dateLabel(a.startTime)}{has ? " · splits & map" : ""}</span>
                  </th>
                  <td className="num">{a.distance ? (sport === "swim" ? `${Math.round(a.distance * 1000)} m` : `${a.distance.toFixed(1)} km`) : ""}</td>
                  <td className="num">{formatDuration(a.duration)}</td>
                  <td className="num">{rate}{a.avgHeartRate ? <><br /><span className="meta">{a.avgHeartRate} bpm</span></> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {detailsPending > 0 && <p className="hint">Downloading splits and GPS tracks from Garmin… {detailsPending} left.</p>}
        {open && <ActivityDetail key={open.id} activity={open} onClose={() => setOpenId(null)} />}
      </div>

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
  return (
    <div className="tr-section">
      <h3>Race predictions</h3>
      {race && (
        <div className="tr-suggest">
          <b>{race.name}{race.date ? ` · ${race.date}` : ""}</b>
          {phase && <span className="hint">{phase.phase === "done" ? "Race day has passed." : phase.days === 0 ? "Race day is today." : `${phase.weeks} week${phase.weeks === 1 ? "" : "s"} (${phase.days} days) to race day · ${phase.phase.replace("_", " ")} phase`}</span>}
          {racePred && (
            <span className="tr-row">
              {racePred.swim != null && <span>🏊 {formatDuration(racePred.swim)}</span>}
              {racePred.ride != null && <span>🚴 {formatDuration(racePred.ride)}</span>}
              {racePred.run != null && <span>🏃 {formatDuration(racePred.run)}{race.legs ? "" : ` for ${race.runKm} km`}</span>}
              {racePred.total != null && <span><b>≈ {formatDuration(racePred.total)}</b> + transitions</span>}
              {racePred.run == null && racePred.ride == null && racePred.swim == null && (
                <span className="hint">{race.runKm == null && !race.legs ? "Set the race type (sprint, olympic, 70.3 or Ironman) in the coach's profile to predict this race." : "Not enough recent training to predict this race."}</span>
              )}
            </span>
          )}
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
          <p className="hint">Riegel's formula from your best recent run: {base.km.toFixed(1)} km in {formatDuration(base.seconds)} on {dateLabel(base.date)}.{race?.legs ? " Triathlon ride and swim legs use your 60-day average speed and pace." : ""}</p>
        </>
      ) : <p className="hint">Run 3 km or more to get race-time predictions.</p>}
      {!race && <p className="hint">Pick a race in the coach's profile to see a prediction and the weeks to race day.</p>}
    </div>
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
