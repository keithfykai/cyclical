// Tiny dependency-free SVG charts for the home page's health cards: a sparkline (line or bars,
// gaps for missing days) and a larger detail chart with an optional "your usual" band.
// Colours come from CSS variables so both themes work.
import "./home.css";

type Values = readonly (number | null)[];

function extent(values: Values, band?: { lo: number; hi: number } | null, floor?: number, ceil?: number): [number, number] | null {
  const xs = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (band) xs.push(band.lo, band.hi);
  if (!xs.length) return null;
  let lo = floor ?? Math.min(...xs);
  let hi = ceil ?? Math.max(...xs);
  if (hi === lo) { lo -= 1; hi += 1; }
  return [lo, hi];
}

/** Line segments through non-null points; a null breaks the line. */
function linePaths(values: Values, x: (i: number) => number, y: (v: number) => number): string[] {
  const segs: string[] = [];
  let cur = "";
  values.forEach((v, i) => {
    if (v == null) { if (cur) segs.push(cur); cur = ""; return; }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  return segs;
}

export interface SparklineProps {
  values: Values;
  /** Accessible name, e.g. "Resting heart rate, last 7 days: 52 to 55 bpm". */
  label: string;
  kind?: "line" | "bars";
  color?: string;
  width?: number;
  height?: number;
  /** Fixed axis floor (e.g. 0 for bars). */
  min?: number;
  max?: number;
}

/** A tiny trend (7 days by default) for a card. Nulls are gaps; a lone point is drawn as a dot. */
export function Sparkline({ values, label, kind = "line", color = "var(--brand)", width = 84, height = 26, min, max }: SparklineProps) {
  const ext = extent(values, null, kind === "bars" ? (min ?? 0) : min, max);
  if (!ext) return <svg className="hm-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: no data`}><title>{`${label}: no data`}</title></svg>;
  const [lo, hi] = ext;
  const pad = 3;
  const n = Math.max(1, values.length);
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (height - 2 * pad);
  if (kind === "bars") {
    const bw = width / n;
    return (
      <svg className="hm-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} preserveAspectRatio="none">
        <title>{label}</title>
        {values.map((v, i) => v == null ? null : (
          <rect key={i} x={i * bw + bw * 0.18} width={bw * 0.64} y={y(v)} height={Math.max(1, height - pad - y(v))} rx={1} style={{ fill: color }} />
        ))}
      </svg>
    );
  }
  const step = (width - 2 * pad) / Math.max(1, n - 1);
  const x = (i: number) => pad + i * step;
  const segs = linePaths(values, x, y);
  let lastI = -1;
  values.forEach((v, i) => { if (v != null) lastI = i; });
  return (
    <svg className="hm-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <title>{label}</title>
      {segs.map((d, i) => <path key={i} d={d} fill="none" style={{ stroke: color }} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />)}
      {/* Isolated points (no neighbours) would be invisible as a path: draw them as dots. */}
      {values.map((v, i) => (v != null && values[i - 1] == null && values[i + 1] == null && i !== lastI)
        ? <circle key={`p${i}`} cx={x(i)} cy={y(v)} r={1.6} style={{ fill: color }} /> : null)}
      {lastI >= 0 && <circle cx={x(lastI)} cy={y(values[lastI] as number)} r={2.4} style={{ fill: color }} />}
    </svg>
  );
}

export interface MetricChartProps {
  points: readonly { date: string; value: number | null }[];
  title: string;
  kind?: "line" | "bars";
  color?: string;
  /** "Your usual" band, drawn behind the data. */
  band?: { lo: number; hi: number } | null;
  format?: (v: number) => string;
  min?: number;
  max?: number;
  height?: number;
}

const W = 320;

/** The expanded card's chart: line or bars over 7–90 days, with the usual band and min/max labels. */
export function MetricChart({ points, title, kind = "line", color = "var(--brand)", band, format = (v) => String(Math.round(v)), min, max, height = 120 }: MetricChartProps) {
  const values = points.map((p) => p.value);
  const ext = extent(values, band, kind === "bars" ? (min ?? 0) : min, max);
  if (!ext) return <p className="hint">{`${title}: no data in this range.`}</p>;
  const [lo, hi] = ext;
  const H = height;
  const pad = { t: 10, b: 16, l: 4, r: 34 };
  const n = Math.max(1, points.length);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const innerW = W - pad.l - pad.r;
  const known = values.filter((v): v is number => v != null);
  const first = points[0]?.date ?? "";
  const last = points[points.length - 1]?.date ?? "";
  const aria = `${title}, ${first} to ${last}: ${known.length} days with data, low ${format(Math.min(...known))}, high ${format(Math.max(...known))}${band ? `, usual range ${format(band.lo)} to ${format(band.hi)}` : ""}`;
  const shortD = (d: string) => d.slice(5).replace("-", "/");
  let body;
  if (kind === "bars") {
    const bw = innerW / n;
    body = points.map((p, i) => p.value == null ? null : (
      <rect key={p.date} x={pad.l + i * bw + bw * 0.15} width={Math.max(0.8, bw * 0.7)} y={y(p.value)} height={Math.max(1, H - pad.b - y(p.value))} rx={1} style={{ fill: color }}>
        <title>{`${p.date}: ${format(p.value)}`}</title>
      </rect>
    ));
  } else {
    const step = innerW / Math.max(1, n - 1);
    const x = (i: number) => pad.l + i * step;
    body = (
      <>
        {linePaths(values, x, y).map((d, i) => <path key={i} d={d} fill="none" style={{ stroke: color }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
        {n <= 31 && points.map((p, i) => p.value == null ? null : (
          <circle key={p.date} cx={x(i)} cy={y(p.value)} r={2.2} style={{ fill: color }}><title>{`${p.date}: ${format(p.value)}`}</title></circle>
        ))}
      </>
    );
  }
  return (
    <figure className="hm-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria}>
        <title>{aria}</title>
        {band && (
          <>
            <rect x={pad.l} width={innerW} y={y(band.hi)} height={Math.max(1, y(band.lo) - y(band.hi))} className="hm-band" />
            <text x={W - pad.r + 3} y={(y(band.hi) + y(band.lo)) / 2 + 3} className="hm-tick">usual</text>
          </>
        )}
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="hm-axis" />
        {body}
        <text x={W - pad.r + 3} y={pad.t + 3} className="hm-tick">{format(hi)}</text>
        <text x={W - pad.r + 3} y={H - pad.b} className="hm-tick">{format(lo)}</text>
        <text x={pad.l} y={H - 3} className="hm-tick">{shortD(first)}</text>
        <text x={W - pad.r} y={H - 3} textAnchor="end" className="hm-tick">{shortD(last)}</text>
      </svg>
    </figure>
  );
}

/** The day's Body Battery as an area chart, x scaled by time. */
export function CurveChart({ curve, title, color = "var(--park)", height = 110, compact = false }: { curve: readonly [number, number][]; title: string; color?: string; height?: number; compact?: boolean }) {
  const pts = curve.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).slice().sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  // Inside a card face (a button) only phrasing content is allowed: no <figure>.
  const Wrap = compact ? "span" : "figure";
  const H = height;
  const pad = compact ? { t: 2, b: 2, l: 0, r: 0 } : { t: 8, b: 16, l: 4, r: 26 };
  const t0 = pts[0]![0], t1 = pts[pts.length - 1]![0];
  const span = t1 - t0 || 1;
  const x = (t: number) => pad.l + ((t - t0) / span) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const area = `${line}L${x(t1).toFixed(1)},${H - pad.b}L${x(t0).toFixed(1)},${H - pad.b}Z`;
  const vals = pts.map((p) => p[1]);
  const hr = (t: number) => {
    const h = new Date(t + 8 * 3_600_000).getUTCHours();
    return `${h % 12 || 12}${h < 12 ? "a" : "p"}`;
  };
  const aria = `${title}: from ${Math.round(vals[0]!)} to ${Math.round(vals[vals.length - 1]!)}, high ${Math.round(Math.max(...vals))}, low ${Math.round(Math.min(...vals))}`;
  return (
    <Wrap className={compact ? "hm-chart hm-mini" : "hm-chart"}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria}>
        <title>{aria}</title>
        <path d={area} style={{ fill: color }} className="hm-area" />
        <path d={line} fill="none" style={{ stroke: color }} strokeWidth={2} strokeLinejoin="round" />
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="hm-axis" />
        {!compact && (
          <>
            <text x={W - pad.r + 3} y={pad.t + 3} className="hm-tick">100</text>
            <text x={W - pad.r + 3} y={H - pad.b} className="hm-tick">0</text>
            <text x={pad.l} y={H - 3} className="hm-tick">{hr(t0)}</text>
            <text x={W - pad.r} y={H - 3} textAnchor="end" className="hm-tick">{hr(t1)}</text>
          </>
        )}
      </svg>
    </Wrap>
  );
}

/** A horizontal stacked bar of fractions (sleep stages, stress split), with a text legend. */
export function SplitBar({ parts, title, colors }: { parts: readonly { key: string; label: string; frac: number; seconds: number }[]; title: string; colors: Record<string, string> }) {
  const text = parts.map((p) => `${p.label} ${Math.round(p.frac * 100)}%`).join(", ");
  return (
    <span className="hm-split">
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label={`${title}: ${text}`}>
        <title>{`${title}: ${text}`}</title>
        {(() => {
          let x = 0;
          return parts.map((p) => {
            const w = p.frac * 100;
            const r = <rect key={p.key} x={x} width={w} y={0} height={8} style={{ fill: colors[p.key] ?? "var(--muted)" }} />;
            x += w;
            return w > 0 ? r : null;
          });
        })()}
      </svg>
      <span className="hm-legend">
        {parts.filter((p) => p.frac > 0).map((p) => (
          <span key={p.key}><i style={{ background: colors[p.key] ?? "var(--muted)" }} />{p.label} {Math.round(p.frac * 100)}%</span>
        ))}
      </span>
    </span>
  );
}

/** Floating bars from each day's low to high (Body Battery without a curve). */
export function RangeBars({ points, title, color = "var(--park)", height = 110, compact = false }: { points: readonly { date: string; lo: number | null; hi: number | null }[]; title: string; color?: string; height?: number; compact?: boolean }) {
  const known = points.filter((p): p is { date: string; lo: number | null; hi: number } => p.hi != null);
  if (!known.length) return compact ? null : <p className="hint">{`${title}: no data in this range.`}</p>;
  const Wrap = compact ? "span" : "figure";
  const H = height;
  const pad = compact ? { t: 2, b: 2, l: 0, r: 0 } : { t: 8, b: 16, l: 4, r: 26 };
  const n = Math.max(1, points.length);
  const bw = (W - pad.l - pad.r) / n;
  const y = (v: number) => pad.t + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - pad.t - pad.b);
  const first = points[0]?.date ?? "", last = points[points.length - 1]?.date ?? "";
  const aria = `${title}, ${first} to ${last}: highest ${Math.round(Math.max(...known.map((p) => p.hi)))}, lowest ${Math.round(Math.min(...known.map((p) => p.lo ?? p.hi)))}`;
  return (
    <Wrap className={compact ? "hm-chart hm-mini" : "hm-chart"}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria}>
        <title>{aria}</title>
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="hm-axis" />
        {points.map((p, i) => {
          if (p.hi == null) return null;
          const lo = p.lo ?? p.hi;
          const top = y(Math.max(p.hi, lo)), bot = y(Math.min(p.hi, lo));
          return (
            <rect key={p.date} x={pad.l + i * bw + bw * 0.18} width={Math.max(0.8, bw * 0.64)} y={top} height={Math.max(1.5, bot - top)} rx={1} style={{ fill: color }}>
              <title>{`${p.date}: ${p.lo != null ? `${Math.round(p.lo)}–` : ""}${Math.round(p.hi)}`}</title>
            </rect>
          );
        })}
        {!compact && (
          <>
            <text x={W - pad.r + 3} y={pad.t + 3} className="hm-tick">100</text>
            <text x={W - pad.r + 3} y={H - pad.b} className="hm-tick">0</text>
            <text x={pad.l} y={H - 3} className="hm-tick">{first.slice(5).replace("-", "/")}</text>
            <text x={W - pad.r} y={H - 3} textAnchor="end" className="hm-tick">{last.slice(5).replace("-", "/")}</text>
          </>
        )}
      </svg>
    </Wrap>
  );
}
