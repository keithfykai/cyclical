// Small dependency-free SVG charts for the training panel (no chart library).
// Colours come from the app's CSS variables so they follow the theme.

export interface StackSeries { key: string; label: string; color: string }
export interface StackDatum { label: string; values: Record<string, number> }

const W = 300;

/** Stacked weekly bars, e.g. km by sport. */
export function StackedBars({ data, series, unit, title }: { data: StackDatum[]; series: StackSeries[]; unit: string; title: string }) {
  const H = 110;
  const pad = { t: 8, b: 16, l: 2, r: 2 };
  const totals = data.map((d) => series.reduce((s, x) => s + (d.values[x.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const bw = (W - pad.l - pad.r) / Math.max(1, data.length);
  const scale = (v: number) => (v / max) * (H - pad.t - pad.b);
  return (
    <figure className="tr-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${data.map((d, i) => `${d.label}: ${Math.round((totals[i] ?? 0) * 10) / 10} ${unit}`).join(", ")}`}>
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="tr-axis" />
        {data.map((d, i) => {
          let y = H - pad.b;
          const x = pad.l + i * bw + bw * 0.15;
          return (
            <g key={d.label}>
              {series.map((s) => {
                const h = scale(d.values[s.key] ?? 0);
                if (h <= 0) return null;
                y -= h;
                return <rect key={s.key} x={x} y={y} width={bw * 0.7} height={h} rx={1.5} style={{ fill: s.color }}><title>{`${d.label} ${s.label}: ${d.values[s.key]} ${unit}`}</title></rect>;
              })}
              {(i % 2 === data.length % 2 || data.length <= 8) && (
                <text x={x + bw * 0.35} y={H - 4} textAnchor="middle" className="tr-tick">{d.label}</text>
              )}
            </g>
          );
        })}
        <text x={W - pad.r} y={pad.t + 2} textAnchor="end" className="tr-tick">{`max ${Math.round(max * 10) / 10} ${unit}`}</text>
      </svg>
      <figcaption className="tr-legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
      </figcaption>
    </figure>
  );
}

/**
 * A line over weekly or daily points with gaps for nulls. `invert` draws lower values higher
 * (pace: faster is better). `format` labels the first and last values.
 */
export function TrendLine({
  points, title, color = "var(--brand)", invert = false, format = (v: number) => String(v), height = 70,
}: {
  points: { label: string; value: number | null }[];
  title: string;
  color?: string;
  invert?: boolean;
  format?: (v: number) => string;
  height?: number;
}) {
  const H = height;
  const pad = { t: 10, b: 14, l: 4, r: 4 };
  const vals = points.map((p) => p.value).filter((v): v is number => v != null);
  if (!vals.length) return <p className="hint">{`${title}: no data yet.`}</p>;
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi === lo) { lo -= 1; hi += 1; }
  const step = (W - pad.l - pad.r) / Math.max(1, points.length - 1);
  const y = (v: number) => {
    const f = (v - lo) / (hi - lo);
    return pad.t + (invert ? f : 1 - f) * (H - pad.t - pad.b);
  };
  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.value == null) { if (cur) segs.push(cur); cur = ""; return; }
    cur += `${cur ? "L" : "M"}${(pad.l + i * step).toFixed(1)},${y(p.value).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  const first = points.find((p) => p.value != null);
  const last = [...points].reverse().find((p) => p.value != null);
  return (
    <figure className="tr-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${first ? format(first.value as number) : ""} to ${last ? format(last.value as number) : ""}`}>
        {segs.map((d, i) => <path key={i} d={d} fill="none" style={{ stroke: color }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
        {points.map((p, i) => p.value == null ? null : (
          <circle key={i} cx={pad.l + i * step} cy={y(p.value)} r={2.2} style={{ fill: color }}><title>{`${p.label}: ${format(p.value)}`}</title></circle>
        ))}
        <text x={pad.l} y={H - 3} className="tr-tick">{points[0]?.label}</text>
        <text x={W - pad.r} y={H - 3} textAnchor="end" className="tr-tick">{points[points.length - 1]?.label}</text>
      </svg>
    </figure>
  );
}
