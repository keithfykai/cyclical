// The home page's health cards, after Garmin's My Day: Sleep, HRV status, Body Battery, Resting HR,
// Stress, and Steps & intensity minutes. Each shows the latest value, a verdict against your own
// baseline and a 7-day sparkline; tapping one opens a 7 / 30 / 90-day detail chart in place.
// A card is hidden without data in the last 14 days. The maths is in health.ts.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { getService, useAppState } from "../../app/store.ts";
import type { DailyWellness } from "../../app/types.ts";
import { Card } from "../../shared/Card.tsx";
import {
  baseline, dailySeries, dayIntensity, dayLabel, hm, hrvVerdict, intensityWeek, latestValue, num, rhrVerdict, sgDate,
  sleepDebt, sleepStages, stats, statusText, stepsProgress, stressLabel, stressSplit, trend,
} from "./health.ts";
import type { Baseline, Metric, Tone } from "./health.ts";
import { CurveChart, MetricChart, RangeBars, SplitBar, Sparkline } from "./Sparkline.tsx";
import "../training/training.css"; // .tr-tabs in the detail view
import "./home.css";

type Key = "sleep" | "hrv" | "bb" | "rhr" | "stress" | "steps";
type Range = 7 | 30 | 90;

const STAGE_COLORS: Record<string, string> = { deep: "#3b4fc4", light: "#6aa5ff", rem: "#b06ad9", awake: "#e8a33d" };
const STRESS_COLORS: Record<string, string> = { rest: "#3d8bfd", low: "#f5b041", medium: "#eb7a2e", high: "#d9431e" };

/** A positive number, else null (Garmin uses 0 or -1/-2 for "not measured" on several fields). */
const pos = (v: unknown): number | null => { const n = num(v); return n != null && n > 0 ? n : null; };
/** A number ≥ 0, else null. */
const nonNeg = (v: unknown): number | null => { const n = num(v); return n != null && n >= 0 ? n : null; };
/** Sleep in hours, or null. */
const sleepHours = (d: DailyWellness) => { const s = pos(d.sleepSeconds); return s != null ? s / 3600 : null; };

const M: Record<Key, Metric> = {
  sleep: (d) => pos(d.sleepSeconds),
  hrv: (d) => pos(d.hrv),
  bb: (d) => nonNeg(d.bodyBatteryHigh) ?? nonNeg(d.bodyBatteryLow),
  rhr: (d) => pos(d.restingHeartRate),
  stress: (d) => nonNeg(d.avgStress),
  steps: (d) => nonNeg(d.steps) ?? dayIntensity(d),
};
/** "Has data" uses either sleep duration or score. */
const HAS: Record<Key, Metric> = { ...M, sleep: (d) => pos(d.sleepSeconds) ?? pos(d.sleepScore) };

interface Face {
  key: Key;
  icon: string;
  name: string;
  value: ReactNode;
  when: string;
  verdict: { text: string; tone: Tone } | null;
  extra?: ReactNode;
  /** Replaces the sparkline (Body Battery's curve or range bars). */
  chart?: ReactNode;
  spark: { values: (number | null)[]; label: string; kind?: "line" | "bars"; color: string; min?: number; max?: number };
}

/** The Singapore date, re-read every 10 minutes so the cards roll over at midnight. */
function useToday(): string {
  const [today, setToday] = useState(() => sgDate());
  useEffect(() => {
    const t = setInterval(() => setToday(sgDate()), 10 * 60_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

export function HealthCards() {
  const wellness = useAppState((s) => s.garmin.wellness);
  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const today = useToday();
  const [open, setOpen] = useState<Key | null>(null);
  const [range, setRange] = useState<Range>(7);
  const faces = useMemo(() => buildFaces(wellness ?? [], today), [wellness, today]);

  return (
    <Card collapseKey="healthCard" id="healthCard" headingId="h-health" title="Health" step="❤️" stepIcon meta={faces.length ? "Garmin" : undefined}>
      {faces.length === 0 ? (
        connected ? (
          <p className="hint">Health data appears after your watch syncs overnight.</p>
        ) : (
          <div className="hm-empty">
            <p className="hint">Connect Garmin in your profile to see sleep, HRV, Body Battery, resting HR, stress and steps.</p>
            <button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Open profile</button>
          </div>
        )
      ) : (
        <div className="hm-grid">
          {faces.map((f) => (
            <FaceAndDetail key={f.key} face={f} open={open === f.key} onToggle={() => setOpen(open === f.key ? null : f.key)}
              detail={open === f.key ? <Detail k={f.key} wellness={wellness ?? []} today={today} range={range} setRange={setRange} /> : null} />
          ))}
        </div>
      )}
    </Card>
  );
}

function FaceAndDetail({ face: f, open, onToggle, detail }: { face: Face; open: boolean; onToggle: () => void; detail: ReactNode }) {
  const detailId = `hm-detail-${f.key}`;
  return (
    <>
      <button type="button" className={`hm-card${open ? " open" : ""}`} aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={onToggle}>
        <span className="hm-card-head"><span aria-hidden="true">{f.icon}</span> {f.name}</span>
        <span className="hm-card-val">{f.value}</span>
        <span className="hm-card-when">{f.when}</span>
        {f.verdict && <span className={`hm-verdict ${f.verdict.tone}`}>{f.verdict.text}</span>}
        {f.extra}
        {f.chart ?? <Sparkline {...f.spark} />}
      </button>
      {open && <div className="hm-detail" id={detailId}>{detail}</div>}
    </>
  );
}

// ─── Card faces ─────────────────────────────────────────────────────────────

/** "Today", "Yesterday" or "Mon 5 Dec", with an optional prefix ("Avg · today"). */
function whenText(date: string, today: string, what = ""): string {
  const d = dayLabel(date, today);
  return what ? `${what} · ${d}` : d[0]!.toUpperCase() + d.slice(1);
}
/** Sleep and HRV are a night's: "Last night", else "Night to Mon 5 Dec". */
function nightText(date: string, today: string): string {
  return date === today ? "Last night" : `Night to ${dayLabel(date, today)}`;
}

function spark7(days: DailyWellness[], pick: Metric, today: string) {
  return dailySeries(days, pick, 7, today).map((p) => p.value);
}

function buildFaces(days: DailyWellness[], today: string): Face[] {
  const out: Face[] = [];

  // Sleep
  const sl = latestValue(days, HAS.sleep, today);
  if (sl) {
    const row = sl.row;
    const debt = sleepDebt(days, today);
    const stages = sleepStages(row);
    const hrs = spark7(days, sleepHours, today);
    const score = pos(row.sleepScore), secs = pos(row.sleepSeconds);
    let verdict: Face["verdict"] = null;
    if (debt) {
      verdict = debt.debt >= 1800
        ? { text: `${hm(debt.avg7)} a night (7 d) · ${hm(debt.debt)} short of ${debt.targetLabel}`, tone: debt.debt >= 3 * 3600 ? "warn" : "ok" }
        : { text: `${hm(debt.avg7)} a night (7 d) · on target`, tone: "good" };
    }
    out.push({
      key: "sleep", icon: "😴", name: "Sleep",
      value: <>{score != null ? <>{Math.round(score)}<small> score</small> </> : null}{secs != null ? <small>{hm(secs)}</small> : null}</>,
      when: nightText(sl.date, today),
      verdict,
      extra: stages ? <SplitBar parts={stages} title="Sleep stages" colors={STAGE_COLORS} /> : undefined,
      spark: { values: hrs, label: `Sleep, last 7 nights: ${hrs.filter((v) => v != null).map((v) => `${(v as number).toFixed(1)} h`).join(", ") || "no data"}`, kind: "bars", color: "#6a7fdb", min: 0 },
    });
  }

  // HRV
  const hv = latestValue(days, M.hrv, today);
  if (hv) {
    const base = baseline(days, M.hrv, hv.date, 28, 5, 2);
    const s7 = spark7(days, M.hrv, today);
    const avg7 = pos(hv.row.hrvWeeklyAvg) ?? stats(s7)?.mean ?? null;
    const v = hrvVerdict(hv.value, base, hv.row.hrvStatus);
    out.push({
      key: "hrv", icon: "💓", name: "HRV status",
      value: <>{Math.round(hv.value)}<small> ms</small></>,
      when: `${nightText(hv.date, today)}${avg7 != null ? ` · 7-day avg ${Math.round(avg7)} ms` : ""}`,
      verdict: v ?? (statusText(hv.row.hrvStatus) ? { text: statusText(hv.row.hrvStatus), tone: "ok" } : null),
      spark: { values: s7, label: sparkLabel("HRV", s7, "ms"), color: "#b06ad9" },
    });
  }

  // Body Battery
  const bb = latestValue(days, M.bb, today);
  if (bb) {
    const hi = nonNeg(bb.row.bodyBatteryHigh), lo = nonNeg(bb.row.bodyBatteryLow), ch = nonNeg(bb.row.bodyBatteryCharged);
    const ref = hi ?? lo ?? 0;
    const verdict: Face["verdict"] = hi != null
      ? hi >= 75 ? { text: "Well charged", tone: "good" } : hi >= 50 ? { text: "Moderate reserve", tone: "ok" } : { text: "Low reserve: go easy", tone: "warn" }
      : null;
    const s7 = spark7(days, (d) => nonNeg(d.bodyBatteryHigh), today);
    const curve = validCurve(bb.row.bodyBatteryCurve);
    const lows = dailySeries(days, (d) => nonNeg(d.bodyBatteryLow), 7, today);
    out.push({
      key: "bb", icon: "🔋", name: "Body Battery",
      chart: curve
        ? <CurveChart curve={curve} title={`Body Battery through ${bb.date}`} height={70} compact />
        : <RangeBars points={dailySeries(days, (d) => nonNeg(d.bodyBatteryHigh), 7, today).map((p, i) => ({ date: p.date, hi: p.value, lo: lows[i]?.value ?? null }))} title="Body Battery low to high, last 7 days" height={60} compact />,
      value: <>{hi != null ? Math.round(hi) : "–"}<small> high</small>{lo != null ? <small> · {Math.round(lo)} low</small> : null}</>,
      when: `${whenText(bb.date, today)}${ch != null ? ` · +${Math.round(ch)} charged` : ""}`,
      verdict: verdict ?? { text: `Latest ${Math.round(ref)}`, tone: "ok" },
      spark: { values: s7, label: sparkLabel("Body Battery high", s7, ""), kind: "bars", color: "var(--park)", min: 0, max: 100 },
    });
  }

  // Resting HR
  const rh = latestValue(days, M.rhr, today);
  if (rh) {
    const base = baseline(days, M.rhr, rh.date, 28, 5);
    const v = rhrVerdict(rh.value, base);
    const s7 = spark7(days, M.rhr, today);
    const tr = trend(s7, 2);
    out.push({
      key: "rhr", icon: "❤️", name: "Resting HR",
      value: <>{Math.round(rh.value)}<small> bpm</small></>,
      when: `${whenText(rh.date, today)}${tr ? ` · ${tr} this week` : ""}`,
      verdict: v ? { text: v.text, tone: v.tone } : null,
      spark: { values: s7, label: sparkLabel("Resting heart rate", s7, "bpm"), color: "#d9431e" },
    });
  }

  // Stress
  const st = latestValue(days, M.stress, today);
  if (st) {
    const label = stressLabel(st.value);
    const split = stressSplit(st.row);
    const s7 = spark7(days, M.stress, today);
    const base = baseline(days, M.stress, st.date, 28, 5);
    const diff = base ? Math.round(st.value - base.mean) : null;
    out.push({
      key: "stress", icon: "🧘", name: "Stress",
      value: <>{Math.round(st.value)}<small> {label ? label.toLowerCase() : ""}</small></>,
      when: whenText(st.date, today, "avg"),
      verdict: diff == null ? null : Math.abs(diff) < 5 ? { text: "About your usual", tone: "good" } : diff > 0 ? { text: `+${diff} above your usual ${Math.round(base!.mean)}`, tone: diff >= 10 ? "warn" : "ok" } : { text: `${-diff} below your usual ${Math.round(base!.mean)}`, tone: "good" },
      extra: split ? <SplitBar parts={split} title="Stress through the day" colors={STRESS_COLORS} /> : undefined,
      spark: { values: s7, label: sparkLabel("Average stress", s7, ""), color: "#eb7a2e", min: 0, max: 100 },
    });
  }

  // Steps & intensity minutes
  const sp = latestValue(days, M.steps, today);
  if (sp) {
    const steps = stepsProgress(sp.row.steps, sp.row.stepGoal);
    const wk = intensityWeek(days, today);
    const s7 = spark7(days, (d) => nonNeg(d.steps), today);
    out.push({
      key: "steps", icon: "👟", name: "Steps & intensity",
      value: steps ? <>{steps.steps.toLocaleString("en")}<small> / {steps.goal.toLocaleString("en")}</small></> : <>–</>,
      when: whenText(sp.date, today),
      verdict: steps ? (steps.frac >= 1 ? { text: "Step goal reached", tone: "good" } : { text: `${Math.round(steps.frac * 100)}% of goal`, tone: "ok" }) : null,
      extra: (
        <span className="hm-bars">
          {steps && <Progress frac={steps.frac} label={`Steps ${steps.steps} of ${steps.goal}`} color="var(--park)" />}
          {wk.hasData && (
            <>
              <span className="hm-sub">Intensity this week: {Math.round(wk.minutes)} / {wk.target} min</span>
              <Progress frac={wk.frac} label={`Intensity minutes this week ${Math.round(wk.minutes)} of ${wk.target}`} color="var(--brand)" />
            </>
          )}
        </span>
      ),
      spark: { values: s7, label: sparkLabel("Steps", s7, ""), kind: "bars", color: "var(--park)", min: 0 },
    });
  }
  return out;
}

/** The curve when it has at least two drawable [ms, level] points, else null. */
function validCurve(c: DailyWellness["bodyBatteryCurve"]): [number, number][] | null {
  if (!Array.isArray(c)) return null;
  const ok = c.filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  return ok.length > 1 ? ok : null;
}

function sparkLabel(what: string, values: (number | null)[], unit: string): string {
  const xs = values.filter((v): v is number => v != null);
  if (!xs.length) return `${what}, last 7 days: no data`;
  return `${what}, last 7 days: ${xs.map((v) => Math.round(v)).join(", ")}${unit ? ` ${unit}` : ""}`;
}

function Progress({ frac, label, color }: { frac: number; label: string; color: string }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0)) * 100;
  return (
    <span className="hm-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <i style={{ width: `${pct}%`, background: color }} />
    </span>
  );
}

// ─── Detail view ────────────────────────────────────────────────────────────

interface DetailSpec {
  title: string;
  pick: Metric;
  kind: "line" | "bars";
  color: string;
  format: (v: number) => string;
  /** Lower is better (best = min). */
  lowerBetter?: boolean;
  band?: boolean;
  min?: number;
  max?: number;
  /** Change over the range that counts as a trend. */
  tol: number;
}

const DETAIL: Record<Key, DetailSpec> = {
  sleep: { title: "Sleep (hours)", pick: sleepHours, kind: "bars", color: "#6a7fdb", format: (v) => `${v.toFixed(1)} h`, min: 0, tol: 0.4 },
  hrv: { title: "HRV (ms)", pick: M.hrv, kind: "line", color: "#b06ad9", format: (v) => `${Math.round(v)} ms`, band: true, tol: 3 },
  bb: { title: "Body Battery high", pick: (d) => nonNeg(d.bodyBatteryHigh), kind: "bars", color: "var(--park)", format: (v) => `${Math.round(v)}`, min: 0, max: 100, tol: 5 },
  rhr: { title: "Resting HR (bpm)", pick: M.rhr, kind: "line", color: "#d9431e", format: (v) => `${Math.round(v)} bpm`, lowerBetter: true, band: true, tol: 2 },
  stress: { title: "Average stress", pick: M.stress, kind: "line", color: "#eb7a2e", format: (v) => `${Math.round(v)}`, lowerBetter: true, min: 0, max: 100, tol: 4 },
  steps: { title: "Steps", pick: (d) => nonNeg(d.steps), kind: "bars", color: "var(--park)", format: (v) => Math.round(v).toLocaleString("en"), min: 0, tol: 800 },
};

function Detail({ k, wellness, today, range, setRange }: { k: Key; wellness: DailyWellness[]; today: string; range: Range; setRange: (r: Range) => void }) {
  const spec = DETAIL[k];
  const pts = dailySeries(wellness, spec.pick, range, today);
  const values = pts.map((p) => p.value);
  const s = stats(values);
  const latest = latestValue(wellness, spec.pick, today, range);
  const band: Baseline | null = spec.band && latest ? baseline(wellness, spec.pick, latest.date, 28, 5, k === "hrv" ? 2 : 0) : null;
  const tr = trend(values, spec.tol);
  const best = s ? (spec.lowerBetter ? s.min : s.max) : null;
  const bbLows = k === "bb" ? dailySeries(wellness, (d) => nonNeg(d.bodyBatteryLow), range, today) : [];
  const curveRow = k === "bb" ? [...wellness].reverse().find((d) => validCurve(d.bodyBatteryCurve)) : undefined;

  return (
    <>
      <div className="hm-detail-bar">
        <b>{spec.title}</b>
        <div className="tr-tabs" role="group" aria-label="Range">
          {([7, 30, 90] as Range[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r} d</button>
          ))}
        </div>
      </div>
      {k === "bb" && curveRow?.bodyBatteryCurve && (
        <>
          <span className="meta">Through the day · {dayLabel(curveRow.date, today)}</span>
          <CurveChart curve={curveRow.bodyBatteryCurve} title={`Body Battery through ${curveRow.date}`} />
        </>
      )}
      {k === "bb" ? (
        <RangeBars points={pts.map((p, i) => ({ date: p.date, hi: p.value, lo: bbLows[i]?.value ?? null }))} title={`Body Battery low to high, last ${range} days`} />
      ) : (
        <MetricChart points={pts} title={`${spec.title}, last ${range} days`} kind={spec.kind} color={spec.color} band={band} format={spec.format} min={spec.min} max={spec.max} />
      )}
      {k === "steps" && <IntensityDetail wellness={wellness} today={today} range={range} />}
      {s ? (
        <ul className="hm-stats">
          <li><span className="k">Average</span><span className="v">{spec.format(s.mean)}</span></li>
          {best != null && <li><span className="k">{spec.lowerBetter ? "Lowest" : "Best"}</span><span className="v">{spec.format(best)}</span></li>}
          <li><span className="k">Trend</span><span className="v">{tr ? trendWords(tr, spec.lowerBetter) : "–"}</span></li>
          {band && <li><span className="k">Usual (28 d)</span><span className="v">{spec.format(band.lo)}–{spec.format(band.hi)}</span></li>}
          {k === "sleep" && <SleepDebtLine wellness={wellness} today={today} />}
        </ul>
      ) : (
        <p className="hint">No data in the last {range} days.</p>
      )}
      <p className="hint">{s ? `${s.n} of ${range} days have data.` : ""}{band ? " The shaded band is your usual range (28-day average ± 1 SD)." : ""}</p>
    </>
  );
}

function trendWords(t: "rising" | "falling" | "steady", lowerBetter?: boolean): string {
  if (t === "steady") return "Steady";
  const good = (t === "rising") !== !!lowerBetter;
  return `${t === "rising" ? "↗ Rising" : "↘ Falling"}${good ? "" : " (watch)"}`;
}

function SleepDebtLine({ wellness, today }: { wellness: DailyWellness[]; today: string }) {
  const d = sleepDebt(wellness, today);
  if (!d) return null;
  return <li><span className="k">Sleep debt (7 d)</span><span className="v">{d.debt >= 60 ? hm(d.debt) : "none"}</span></li>;
}

function IntensityDetail({ wellness, today, range }: { wellness: DailyWellness[]; today: string; range: Range }) {
  const pts = dailySeries(wellness, dayIntensity, range, today);
  if (!pts.some((p) => p.value != null)) return null;
  return (
    <>
      <span className="meta">Intensity minutes (moderate + 2 × vigorous)</span>
      <MetricChart points={pts} title={`Intensity minutes, last ${range} days`} kind="bars" color="var(--brand)" format={(v) => `${Math.round(v)} min`} min={0} height={90} />
    </>
  );
}
