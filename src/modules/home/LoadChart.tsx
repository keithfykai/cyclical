// Home "Training load" card, after Garmin's weekly load view: 12 weeks of load stacked by sport
// against a per-week optimal band (0.8–1.3 × the 4 weeks before), the acute:chronic gauge, this
// week vs last, and the load focus split (low aerobic / high aerobic / anaerobic).
// All maths lives in load.ts; this file only draws.
import { useEffect, useId, useMemo, useState } from "react";
import { Card } from "../../shared/Card.tsx";
import { LOAD_COPY, formatMinutes, loadRatio } from "../training/analytics.ts";
import { useTrainingData } from "../training/hooks.ts";
import {
  FOCUS_KEYS, FOCUS_LABEL, FOCUS_TARGET, GAUGE_MAX, GAUGE_ZONES, LOAD_SPORTS, gaugePosition, loadFocus, loadSeries,
} from "./load.ts";
import type { LoadFocus, LoadSport, LoadWeek } from "./load.ts";
import "../training/training.css";
import "./load.css";

const SPORT_STYLE: Record<LoadSport, { label: string; color: string }> = {
  ride: { label: "Ride", color: "var(--brand)" },
  run: { label: "Run", color: "var(--park)" },
  swim: { label: "Swim", color: "var(--shelter, #0f9d8a)" },
  other: { label: "Other", color: "var(--muted)" },
};

/** "Now", refreshed hourly so week buckets roll over without a reload. */
function useNowHourly(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function LoadChart() {
  const { activities } = useTrainingData();
  const now = useNowHourly();
  const series = useMemo(() => loadSeries(activities, 12, now), [activities, now]);
  const ratio = useMemo(() => loadRatio(activities, now), [activities, now]);
  const focus = useMemo(() => loadFocus(activities, now), [activities, now]);
  const hasLoad = series.weeks.some((w) => w.total > 0);
  const unit = series.basis === "garmin" ? "load" : "min";

  return (
    <Card collapseKey="loadCard" id="loadCard" headingId="h-load" title="Training load" step="📈" stepIcon
      meta={hasLoad && ratio.ratio != null ? `ratio ${ratio.ratio.toFixed(2)}` : undefined}>
      {!hasLoad ? (
        <p className="hint">Sync a few weeks of training to see your load.</p>
      ) : (
        <div className="ld">
          <WeeklyBars weeks={series.weeks} unit={unit} />
          <Gauge ratio={ratio.ratio} status={ratio.status} acute={ratio.acute} chronic={ratio.chronic} />
          <WeekCompare weeks={series.weeks} unit={unit} />
          <p className="hint ld-basis">
            Based on {series.basis === "garmin" ? "Garmin training load" : "training time, minutes"}.
          </p>
          {focus && <Focus focus={focus} />}
        </div>
      )}
    </Card>
  );
}

// ─── Weekly bars with the optimal band ──────────────────────────────────────

function WeeklyBars({ weeks, unit }: { weeks: LoadWeek[]; unit: string }) {
  const uid = useId().replace(/:/g, "");
  const hatchId = `ld-hatch-${uid}`;
  const titleId = `ld-bars-title-${uid}`;
  const W = 320;
  const H = 140;
  const pad = { t: 14, b: 18, l: 2, r: 2 };
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.total, w.band?.high ?? 0, w.projected ?? 0)));
  const innerH = H - pad.t - pad.b;
  const y = (v: number) => H - pad.b - (v / max) * innerH;
  const slot = (W - pad.l - pad.r) / Math.max(1, weeks.length);
  const bw = slot * 0.62;
  const x0 = (i: number) => pad.l + i * slot;

  // The band as a stepped area across the weeks that have one.
  const bandRects = weeks.map((w, i) =>
    w.band ? <rect key={`b${i}`} className="ld-band" x={x0(i)} width={slot} y={y(w.band.high)} height={Math.max(0, y(w.band.low) - y(w.band.high))} /> : null,
  );

  const desc = weeks
    .map((w) => {
      const band = w.band ? `, optimal ${w.band.low}–${w.band.high}` : "";
      const pos = w.position === "above" ? " (above range)" : w.position === "below" ? " (below range)" : "";
      return `${w.current ? "this week so far" : `week of ${w.label}`}: ${w.total} ${unit}${band}${pos}`;
    })
    .join("; ");

  return (
    <figure className="tr-chart ld-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={titleId}>
        <title id={titleId}>{`Weekly training load by sport, last ${weeks.length} weeks, with the optimal range. ${desc}.`}</title>
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
            <rect width="4" height="4" style={{ fill: "var(--surface)" }} opacity="0.55" />
            <line x1="0" y1="0" x2="0" y2="4" style={{ stroke: "var(--surface)" }} strokeWidth="2" />
          </pattern>
        </defs>
        {bandRects}
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="tr-axis" />
        {weeks.map((w, i) => {
          const x = x0(i) + (slot - bw) / 2;
          let top = H - pad.b;
          const cls = `ld-bar ld-${w.position ?? "none"}${w.current ? " ld-current" : ""}`;
          const segs = LOAD_SPORTS.map((k) => {
            const v = w.bySport[k];
            const h = (v / max) * innerH;
            if (h <= 0) return null;
            top -= h;
            return (
              <rect key={k} x={x} y={top} width={bw} height={h} className="ld-seg" style={{ fill: SPORT_STYLE[k].color, stroke: "var(--surface)" }} strokeWidth={1}>
                <title>{`${w.current ? "This week" : w.label} ${SPORT_STYLE[k].label}: ${v} ${unit}`}</title>
              </rect>
            );
          });
          const barTop = y(w.total);
          return (
            <g key={w.start} className={cls}>
              {segs}
              {w.current && w.total > 0 && <rect x={x} y={barTop} width={bw} height={H - pad.b - barTop} style={{ fill: `url(#${hatchId})` }} pointerEvents="none" />}
              {w.position === "above" && w.total > 0 && (
                <rect className="ld-over-outline" x={x - 1} y={barTop - 1} width={bw + 2} height={H - pad.b - barTop + 1} rx={1.5} pointerEvents="none" />
              )}
              {w.position === "above" && w.total > 0 && (
                <path className="ld-over-mark" d={`M${x + bw / 2 - 3.5},${barTop - 3} l3.5,-5 l3.5,5 z`}>
                  <title>Above the optimal range</title>
                </path>
              )}
              {w.current && w.projected != null && w.projected > w.total && (
                <line className="ld-projected" x1={x - 2} x2={x + bw + 2} y1={y(w.projected)} y2={y(w.projected)}>
                  <title>{`Projected for the full week: ${w.projected} ${unit}`}</title>
                </line>
              )}
              <rect x={x0(i)} y={pad.t} width={slot} height={innerH} fill="transparent">
                <title>{`${w.current ? "This week so far" : `Week of ${w.label}`}: ${w.total} ${unit}${breakdown(w)}${w.band ? `, optimal ${w.band.low}–${w.band.high}` : ""}${w.projected != null ? `, on pace for ${w.projected}` : ""}`}</title>
              </rect>
              {(weeks.length - 1 - i) % 4 === 0 && (
                <text x={x + bw / 2} y={H - 5} textAnchor={w.current ? "end" : "middle"} className="tr-tick" dx={w.current ? bw / 2 : 0}>
                  {w.current ? "this week" : w.label}
                </text>
              )}
            </g>
          );
        })}
        <text x={W - pad.r} y={9} textAnchor="end" className="tr-tick">{`max ${Math.round(max)} ${unit}`}</text>
      </svg>
      <figcaption className="tr-legend">
        {LOAD_SPORTS.map((k) => <span key={k}><i style={{ background: SPORT_STYLE[k].color }} />{SPORT_STYLE[k].label}</span>)}
        <span><i className="ld-band-key" />Optimal range</span>
      </figcaption>
    </figure>
  );
}

function breakdown(w: LoadWeek): string {
  const parts = LOAD_SPORTS.filter((k) => w.bySport[k] > 0).map((k) => `${SPORT_STYLE[k].label.toLowerCase()} ${w.bySport[k]}`);
  return parts.length > 1 ? ` (${parts.join(", ")})` : "";
}

// ─── Acute:chronic gauge ────────────────────────────────────────────────────

function Gauge({ ratio, status, acute, chronic }: {
  ratio: number | null; status: keyof typeof LOAD_COPY | null; acute: number; chronic: number;
}) {
  const pos = gaugePosition(ratio);
  const zoneLabel = GAUGE_ZONES.find((z) => z.status === status)?.label;
  return (
    <div className="tr-section ld-gauge-wrap">
      <div className="ld-gauge-head">
        <span className="k">Acute : chronic</span>
        <span className={`tr-big tr-load-${status ?? "low"}`}>{ratio != null ? ratio.toFixed(2) : "–"}</span>
        {zoneLabel && <span className="meta">{zoneLabel}</span>}
      </div>
      <div
        className="ld-gauge" role="meter" aria-label="Acute to chronic load ratio"
        aria-valuemin={0} aria-valuemax={GAUGE_MAX} aria-valuenow={ratio != null ? Math.min(GAUGE_MAX, Math.max(0, ratio)) : undefined}
        aria-valuetext={ratio != null ? `${ratio.toFixed(2)}, ${zoneLabel ?? ""}` : "No ratio yet"}
      >
        {GAUGE_ZONES.map((z) => (
          <span key={z.status} className={`ld-zone ld-zone-${z.status}`} style={{ flexGrow: z.to - z.from }} title={`${z.label} ${z.from}–${z.to}`} />
        ))}
        {pos != null && <span className="ld-needle" style={{ left: `${pos * 100}%` }} />}
      </div>
      <div className="ld-gauge-scale" aria-hidden="true">
        {[0.8, 1.3, 1.5].map((v) => <span key={v} style={{ left: `${(v / GAUGE_MAX) * 100}%` }}>{v}</span>)}
      </div>
      <p className="hint">
        {status ? LOAD_COPY[status] : "Not enough training in the last 4 weeks to compare."}
        {ratio != null && ` Last 7 days ${acute} vs 4-week weekly average ${chronic}.`}
      </p>
    </div>
  );
}

// ─── This week vs last ──────────────────────────────────────────────────────

function WeekCompare({ weeks, unit }: { weeks: LoadWeek[]; unit: string }) {
  const cur = weeks[weeks.length - 1];
  const prev = weeks[weeks.length - 2];
  if (!cur) return null;
  // How much of last week's load this week has reached so far (hidden until there's some).
  const share = prev && prev.total > 0 && cur.total > 0 ? Math.round((cur.total / prev.total) * 100) : null;
  return (
    <div className="tr-tiles ld-compare">
      <div className="tr-tile">
        <span className="k">This week</span>
        <span className="v">{cur.total} <small>{unit}</small></span>
        <span className="s">{formatMinutes(cur.minutes)}{cur.projected != null ? ` · on pace for ${cur.projected}` : ""}</span>
      </div>
      <div className="tr-tile">
        <span className="k">Last week</span>
        <span className="v">{prev ? <>{prev.total} <small>{unit}</small></> : "–"}</span>
        <span className="s">{prev ? formatMinutes(prev.minutes) : ""}{share != null ? ` · this week is at ${share}%` : ""}</span>
      </div>
      {cur.band && (
        <div className="tr-tile">
          <span className="k">Optimal</span>
          <span className="v">{cur.band.low}–{cur.band.high}</span>
          <span className="s">{unit} this week</span>
        </div>
      )}
    </div>
  );
}

// ─── Load focus ─────────────────────────────────────────────────────────────

const FOCUS_COLOR: Record<string, string> = {
  lowAerobic: "var(--park)",
  highAerobic: "var(--brand)",
  anaerobic: "var(--off)",
};

function Focus({ focus }: { focus: LoadFocus }) {
  return (
    <div className="tr-section ld-focus">
      <h3>Load focus <span className="meta">last 4 weeks</span></h3>
      <ul className="ld-focus-list">
        {FOCUS_KEYS.map((k) => {
          const pct = Math.round(focus.share[k] * 100);
          const t = FOCUS_TARGET[k];
          return (
            <li key={k} className={focus.shortage === k ? "short" : undefined}>
              <span className="ld-focus-name">{FOCUS_LABEL[k]}</span>
              <span
                className="ld-focus-track" role="img"
                aria-label={`${FOCUS_LABEL[k]}: ${pct}% of load, target ${Math.round(t.min * 100)}–${Math.round(t.max * 100)}%`}
              >
                <span className="ld-focus-target" style={{ left: `${t.min * 100}%`, width: `${(t.max - t.min) * 100}%` }} />
                <span className="ld-focus-fill" style={{ width: `${pct}%`, background: FOCUS_COLOR[k] }} />
              </span>
              <span className="ld-focus-pct">{pct}%</span>
            </li>
          );
        })}
      </ul>
      <p className={focus.shortage ? "ld-focus-hint" : "hint"}>{focus.hint}</p>
      <p className="hint">Shaded: target range. From Garmin Training Effect, or heart-rate zones when that is missing.</p>
    </div>
  );
}
