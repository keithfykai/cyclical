// The Dashboard (the app's default view): race training status, then today's workout, the race and
// this week, the training score, health, load and the calendar in columns, and your latest Garmin rides, runs and swims (after run_bro's dashboard and
// activities tab, generalised for triathlon). This week's totals per sport, a sport filter, and a
// card per activity; tapping one shows its splits and draws its GPS track on the map.
// Garmin is a signed-in feature: signed out, this asks you to sign in; signed in without a key, it
// points to the profile section of the account dialog.
import { useEffect, useMemo, useState } from "react";
import { getService, useAppState } from "../../app/store.ts";
import { Card } from "../../shared/Card.tsx";
import { getActivityDetails } from "../../services/garmin/activityDetails.ts";
import type { RoutePoint, TrainingActivity } from "../../services/garmin/types.ts";
import { ActivityDetail } from "./ActivityDetail.tsx";
import { formatDuration, formatPace, sportOf, startOfWeek } from "./analytics.ts";
import { syncGarmin } from "./garminSync.ts";
import { useTrainingData } from "./hooks.ts";
import { TodayHeader } from "../home/TodayHeader.tsx";
import { DashboardTop } from "../home/Dashboard.tsx";
import { openView } from "../../app/views.ts";
import { onOpenActivity } from "./openActivity.ts";

type Filter = "all" | "run" | "ride" | "swim";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" }, { key: "run", label: "Run" }, { key: "ride", label: "Ride" }, { key: "swim", label: "Swim" },
];
const SPORT_ICON: Record<string, string> = { ride: "🚴", run: "🏃", swim: "🏊", strength: "🏋️", other: "•" };
/** Activities shown at first on the Dashboard, and how many more each "Show more" adds. */
const FIRST = 3;
const PAGE = 10;

/** What to show instead of Garmin data: sign in first, then add the key in the profile. */
export function GarminPrompt({ what }: { what: string }) {
  const signedIn = useAppState((s) => !!s.user);
  const open = () => getService("account")?.open();
  return signedIn ? (
    <div className="feed-empty">
      <p>Connect Garmin to see your {what}.</p>
      <p className="hint">Add your Garmin Personal API key in your profile.</p>
      <button type="button" className="secondary" onClick={open}>Open profile</button>
    </div>
  ) : (
    <div className="feed-empty">
      <p>Sign in to connect Garmin and see your {what}.</p>
      <p className="hint">Garmin sync is for signed-in accounts. Route building, weather and the coach work without signing in.</p>
      <button type="button" className="secondary" onClick={open}>Sign in</button>
    </div>
  );
}

export function ActivitiesFeed() {
  const connected = useAppState((s) => s.garmin.connected || !!s.garmin.intervals);
  const syncing = useAppState((s) => s.garmin.syncing);
  const lastSync = useAppState((s) => s.garmin.lastSync);
  const error = useAppState((s) => s.garmin.error);
  const { activities, detailIds, detailsPending, progress } = useTrainingData();
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(FIRST);
  const [openId, setOpenId] = useState<string | null>(null);

  const sorted = useMemo(() => [...activities].sort((a, b) => b.startTime - a.startTime), [activities]);
  const list = useMemo(() => (filter === "all" ? sorted : sorted.filter((a) => sportOf(a.type) === filter)), [sorted, filter]);
  const withDetails = useMemo(() => new Set(detailIds), [detailIds]);

  /** From the calendar (on the Training tab): show that activity here, opened, and scroll to it. */
  const openFromCalendar = (id: string) => {
    const i = sorted.findIndex((a) => a.id === id);
    if (i < 0) return;
    openView("activities");
    setFilter("all");
    setShown((n) => Math.max(n, i + 1, PAGE));
    setOpenId(id);
    setTimeout(() => document.getElementById(`feed-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };
  useEffect(() => onOpenActivity(openFromCalendar));

  // The home page: Today (works without Garmin: the coach's plan and the weather), then the Garmin
  // dashboard (health, load, calendar) and the activity list once Garmin is connected.
  if (!connected) {
    return (
      <div className="dash">
        <DashboardTop today={<TodayHeader />} />
        <Card collapseKey="activitiesCard" id="activitiesCard" headingId="h-activities" title="Your activities" step="🏅" stepIcon>
          <GarminPrompt what="health, training load, calendar and latest rides, runs and swims" />
        </Card>
      </div>
    );
  }

  return (
    <div className="dash">
      <DashboardTop today={<TodayHeader />} />
      <Card
        collapseKey="activitiesCard" id="activitiesCard" headingId="h-activities" title="Latest workouts" step="🏅" stepIcon
        meta={syncing ? "Syncing…" : lastSync ? `Synced ${new Date(lastSync).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}` : undefined}
      >
        {shown > FIRST ? <ThisWeek activities={activities} /> : null}
        <div className="feed-bar" hidden={shown <= FIRST}>
          <div className="tr-tabs" role="group" aria-label="Sport">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => { setFilter(f.key); setShown(Math.max(shown, PAGE)); }}>{f.label}</button>
            ))}
          </div>
          <button type="button" className="link-btn" onClick={() => void syncGarmin()} disabled={syncing}>
            {syncing ? `Syncing${progress ? ` (${progress})` : ""}…` : "Sync now"}
          </button>
        </div>
        {error && <p className="tr-error" role="alert">{error}</p>}
        {detailsPending > 0 && <p className="hint">Downloading splits and GPS tracks… {detailsPending} left.</p>}
        {list.length === 0 ? (
          <p className="hint">{activities.length ? "No activities of this sport yet." : syncing ? "Fetching your activities from Garmin…" : "No activities synced yet."}</p>
        ) : (
          <ul className="feed">
            {list.slice(0, shown).map((a) => (
              <li key={a.id} id={`feed-${a.id}`}>
                <ActivityCard a={a} hasDetails={withDetails.has(a.id)} open={openId === a.id} onToggle={() => setOpenId(openId === a.id ? null : a.id)} />
                {openId === a.id && <ActivityDetail key={a.id} activity={a} onClose={() => setOpenId(null)} />}
              </li>
            ))}
          </ul>
        )}
        {list.length > shown && (
          <div className="feed-more">
            <button type="button" className="secondary" onClick={() => setShown(shown <= FIRST ? PAGE : shown + PAGE)}>
              {shown <= FIRST ? "See all workouts" : `Show ${Math.min(PAGE, list.length - shown)} more`}
            </button>
            {shown > FIRST ? <button type="button" className="link-btn" onClick={() => setShown(list.length)}>Show all ({list.length})</button> : null}
          </div>
        )}
        {list.length > 0 && shown > FIRST && <p className="hint">Showing {Math.min(shown, list.length)} of {list.length}.</p>}
      </Card>
    </div>
  );
}

// ─── This week ──────────────────────────────────────────────────────────────

function ThisWeek({ activities }: { activities: TrainingActivity[] }) {
  const week = useMemo(() => {
    const from = startOfWeek(Date.now());
    const t = { run: { n: 0, km: 0, s: 0 }, ride: { n: 0, km: 0, s: 0 }, swim: { n: 0, km: 0, s: 0 } };
    for (const a of activities) {
      if (a.startTime < from) continue;
      const k = sportOf(a.type);
      if (k !== "run" && k !== "ride" && k !== "swim") continue;
      t[k].n++; t[k].km += a.distance; t[k].s += a.duration;
    }
    return t;
  }, [activities]);
  return (
    <>
    <span className="meta">This week</span>
    <div className="feed-week" aria-label="This week">
      <WeekTile icon="🏃" label="Run" n={week.run.n} dist={`${week.run.km.toFixed(1)} km`} time={week.run.s} />
      <WeekTile icon="🚴" label="Ride" n={week.ride.n} dist={`${week.ride.km.toFixed(1)} km`} time={week.ride.s} />
      <WeekTile icon="🏊" label="Swim" n={week.swim.n} dist={`${Math.round(week.swim.km * 1000)} m`} time={week.swim.s} />
    </div>
    </>
  );
}

function WeekTile({ icon, label, n, dist, time }: { icon: string; label: string; n: number; dist: string; time: number }) {
  return (
    <div className="tr-tile">
      <span className="k">{icon} {label}</span>
      <span className="v">{dist}</span>
      <span className="s">{n ? `${n} × · ${formatDuration(time)}` : "none yet"}</span>
    </div>
  );
}

// ─── One activity ───────────────────────────────────────────────────────────

/** Pace, speed or swim pace, by sport. */
export function rateText(a: TrainingActivity): string {
  const sport = sportOf(a.type);
  if (sport === "ride") {
    const kmh = a.avgSpeed ?? (a.duration ? a.distance / ((a.movingTime ?? a.duration) / 3600) : 0);
    return kmh ? `${kmh.toFixed(1)} km/h` : "";
  }
  if (sport === "swim") return a.distance && a.avgPace ? `${formatPace(a.avgPace / 10)}/100m` : "";
  return a.avgPace ? `${formatPace(a.avgPace)}/km` : "";
}

function whenText(t: number): string {
  const d = new Date(t);
  const day = d.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
  return `${day}, ${time}`;
}

function ActivityCard({ a, hasDetails, open, onToggle }: { a: TrainingActivity; hasDetails: boolean; open: boolean; onToggle: () => void }) {
  const sport = sportOf(a.type);
  const dist = a.distance ? (sport === "swim" ? `${Math.round(a.distance * 1000)} m` : `${a.distance.toFixed(2)} km`) : "";
  const stats: [string, string][] = [
    ["Distance", dist],
    ["Time", formatDuration(a.movingTime ?? a.duration)],
    [sport === "ride" ? "Speed" : "Pace", rateText(a)],
    ["Avg HR", a.avgHeartRate ? `${a.avgHeartRate} bpm` : ""],
    ["Climb", sport !== "swim" && a.elevationGain ? `${a.elevationGain} m` : ""],
    ["Load", a.trainingLoad ? String(Math.round(a.trainingLoad)) : ""],
  ];
  return (
    <button type="button" className={`feed-card${open ? " open" : ""}`} aria-expanded={open} onClick={onToggle}>
      <span className="feed-head">
        <span className="feed-icon" aria-hidden="true">{SPORT_ICON[sport] ?? "•"}</span>
        <span className="feed-title">
          <b>{a.name}</b>
          <span className="meta">{whenText(a.startTime)}{a.isIndoor ? " · indoor" : ""}</span>
        </span>
        {hasDetails && <RouteThumb id={a.id} />}
      </span>
      <span className="feed-stats">
        {stats.filter(([, v]) => v).map(([k, v]) => (
          <span key={k}><span className="k">{k}</span><span className="v">{v}</span></span>
        ))}
      </span>
    </button>
  );
}

/** A small outline of the GPS track (from IndexedDB), like run_bro's route previews. */
function RouteThumb({ id }: { id: string }) {
  const [pts, setPts] = useState<RoutePoint[] | null>(null);
  useEffect(() => {
    let live = true;
    getActivityDetails(id).then((d) => { if (live) setPts(d?.routePoints ?? null); });
    return () => { live = false; };
  }, [id]);
  const path = useMemo(() => (pts && pts.length > 1 ? thumbPath(pts, 56, 40) : ""), [pts]);
  if (!path) return null;
  return (
    <svg className="feed-thumb" viewBox="0 0 56 40" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Fit lon/lat into a w×h box (equirectangular, latitude-corrected), as an SVG path. */
export function thumbPath(points: RoutePoint[], w: number, h: number, pad = 3): string {
  const k = Math.cos((points[0].latitude * Math.PI) / 180);
  const xs = points.map((p) => p.longitude * k);
  const ys = points.map((p) => -p.latitude);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const s = Math.min((w - 2 * pad) / span, (h - 2 * pad) / span);
  const ox = (w - (maxX - minX) * s) / 2, oy = (h - (maxY - minY) * s) / 2;
  const step = Math.max(1, Math.floor(points.length / 120));
  let d = "";
  for (let i = 0; i < points.length; i += step) {
    d += `${d ? "L" : "M"}${((xs[i] - minX) * s + ox).toFixed(1)} ${((ys[i] - minY) * s + oy).toFixed(1)}`;
  }
  return d;
}
