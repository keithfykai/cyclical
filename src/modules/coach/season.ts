// The season card's pure helpers: the phase timeline and short labels.
import type { Season, SeasonPhaseName } from "../../lib/index.ts";

export const SEASON_PHASE_LABEL: Record<SeasonPhaseName, string> = { base: "Base", build: "Build", peak: "Peak", taper: "Taper", race_week: "Race week" };

export interface TimelineSegment { phase: SeasonPhaseName; start: string; end: string; pct: number; hours?: number }

const DAY = 86400000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/**
 * The season's phases as widths in percent of the whole season, and where today falls (0-100, or
 * null outside the season). Gaps between phases count toward the next phase's width.
 */
export function seasonTimeline(season: Season, today: string): { segments: TimelineSegment[]; todayPct: number | null } {
  const ph = season.phases;
  if (!ph.length) return { segments: [], todayPct: null };
  const first = ph[0].start, last = ph[ph.length - 1].end;
  const total = Math.max(1, days(first, last) + 1);
  let at = first;
  const segments = ph.map((p) => {
    const end = p.end > at ? p.end : at;
    const width = Math.max(0, days(at, end) + 1);
    at = new Date(Date.parse(end) + DAY).toISOString().slice(0, 10);
    const seg: TimelineSegment = { phase: p.phase, start: p.start, end: p.end, pct: Math.round((width / total) * 1000) / 10 };
    if (p.weekly_hours !== undefined) seg.hours = p.weekly_hours;
    return seg;
  });
  const todayPct = today < first || today > last ? null : Math.round((days(first, today) / total) * 1000) / 10;
  return { segments, todayPct };
}

/** "6–9 h" style hours for a block, from its week targets (or the phase's own figure). */
export function blockHours(season: Season, start: string, end: string, fallback?: number): string {
  const hs = season.weeks.filter((w) => w.week_start >= start && w.week_start <= end && w.hours !== undefined).map((w) => w.hours as number);
  if (!hs.length) return fallback !== undefined ? `${fallback} h` : "";
  const lo = Math.min(...hs), hi = Math.max(...hs);
  return lo === hi ? `${lo} h` : `${lo}–${hi} h`;
}
