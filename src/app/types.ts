// Shared types for the planner page: the app-state store (store.ts), the cross-module services and
// the layout slots. OWNED BY THE SCAFFOLD: module agents must not edit this file. If a module needs
// a new field or service method, report it so it can be added here in one place.
import type { Map as MapboxMap } from "mapbox-gl";
import type {
  BailOut, BusStops, ChatMessage, Coord, Hazard, LightningReading, LiveStatusForModel, LngLat, Plan,
  ActualTraining, PointGrid, Profile, RainNearResult, RainStation, RainValue, Sample, SegmentIndex, StopPoint,
} from "../lib/index.ts";
import type { Theme } from "../theme/theme.ts";

export type { Theme };

// ---------- Activities ----------

export type Mode = "ride" | "run" | "swim";
export type RouteMode = Exclude<Mode, "swim">;
export type DirectionsProfile = "cycling" | "walking";

/** app.js MODES. Swim mode is a pool finder: no route building, so no profile or range. */
export interface ModeSettings {
  profile: DirectionsProfile | null;
  noun: string;
  verb: string;
  floor?: number;
  rangeMin?: number;
  rangeMax?: number;
  def?: number;
  pathWeight?: number;
}

// ---------- Places ----------

/** A start, finish or home: a point and the text shown in its search box. */
export interface Place {
  p: LngLat;
  label: string;
}
/** What the next map click sets (app.js setPick). "obstacle" is the live session's pickOnMap. */
export type PickKind = "start" | "end" | "home" | "obstacle";

// ---------- Targets and preferences ----------

export interface Target {
  /** Distance in km (#dist). */
  distanceKm: number;
  /** Elevation gain in m (#gain); 0 means any. */
  gainM: number;
  /** Max of the distance slider; the coach can raise it (app.js buildRoute). */
  sliderMaxKm: number;
}

export interface Prefs {
  /** Ride average speed, km/h (#speed). */
  speedKmh: number;
  /** Run pace text as typed, "m:ss" per km (#pace). Parse with L.parsePace. */
  paceText: string;
  /** Rides: steer onto LTA cycling paths (localStorage ridePrefs.paths, default true). */
  preferPaths: boolean;
  /** Rides: steer onto main roads (localStorage ridePrefs.roads, default false). */
  preferRoads: boolean;
  /** Runs: steer along sheltered walkways (localStorage preferShelter). */
  preferShelter: boolean;
}

/** The Map layers card toggles (#lyr*). */
export interface LayerVisibility {
  paths: boolean;
  parking: boolean;
  pools: boolean;
  gyms: boolean;
  roads: boolean;
  shelter: boolean;
  bail: boolean;
  wx: boolean;
}

// ---------- Routes ----------

/** Ranking target for a build (app.js `want`). */
export interface Want {
  distance: number;
  gain: number;
  pathWeight: number;
  paths?: boolean;
  roads?: boolean;
  shelter?: boolean;
}

/** What Mapbox Directions gives back after spur trimming (app.js directions()). */
export interface RawRoute {
  coords: LngLat[];
  distance: number;
  label?: "Loop" | "Direct" | "Detour" | string;
  climb?: string | null;
  err?: number;
  /** Lap option for long rides: the loop is ridden this many times (totals already multiplied). */
  laps?: number;
}

/** A candidate route after analyse(): samples every 25 m, elevation, network coverage and score. */
export interface Route extends RawRoute {
  mode: RouteMode;
  sheltered: boolean;
  samples: Sample[];
  elev: number[];
  /** Per-sample: on the preferred network (or under shelter). */
  flags: boolean[];
  /** Share on the preferred network(s), or under cover for sheltered runs. */
  coverage: number;
  pathCov: number | null;
  roadCov: number | null;
  gain: number;
  loss: number;
  retrace: number;
  score?: number;
}

// ---------- Facilities ----------

export type FacilityKind = "pool" | "gym";
export interface FacilityProps {
  name: string;
  address?: string;
  [extra: string]: unknown;
}
export interface FacilityFeature {
  type: "Feature";
  properties: FacilityProps;
  geometry: { type: "Point"; coordinates: LngLat };
}
export interface FacilityCollection {
  type: "FeatureCollection";
  features: FacilityFeature[];
}

// ---------- Weather (data.gov.sg v2 real-time API `data` payloads) ----------

export interface Wx2Forecast {
  area_metadata?: { name: string; label_location: { latitude: number; longitude: number } }[];
  items?: { update_timestamp?: string; timestamp?: string; valid_period?: { start: string; end: string; text?: string }; forecasts: { area: string; forecast: string }[] }[];
  [extra: string]: unknown;
}
export interface Wx24Forecast {
  records?: {
    date?: string;
    updatedTimestamp?: string;
    timestamp?: string;
    general: {
      forecast: { text: string; code?: string };
      temperature: { low: number; high: number };
      relativeHumidity?: { low: number; high: number };
      wind?: { direction: string; speed: { low: number; high: number } };
      [extra: string]: unknown;
    };
    periods: { timePeriod: { text: string; start?: string; end?: string }; regions: Record<string, { text: string; code?: string }> }[];
  }[];
  [extra: string]: unknown;
}
/** data.gov.sg `rainfall` payload. */
export interface RainfallData {
  stations?: RainStation[];
  readings?: { timestamp: string; data: RainValue[] }[];
  [extra: string]: unknown;
}
/** The newest lightning record (`weather?api=lightning`). */
export interface LightningRecord {
  datetime?: string;
  item?: { readings?: LightningReading[]; [extra: string]: unknown };
  [extra: string]: unknown;
}
/** The newest flood-alert record (`weather/flood-alerts`). Its reading format isn't documented. */
export interface FloodRecord {
  datetime?: string;
  item?: { readings?: unknown[]; [extra: string]: unknown };
  [extra: string]: unknown;
}
/** app.js state.live: the latest observations, refreshed every 2 minutes. */
export interface LiveObservations {
  rain: RainfallData | null;
  lightning: LightningRecord | null;
  flood: FloodRecord | null;
  errors: string[];
}
/** app.js state.liveSummary: what renderLive() found near `where`. */
export interface LiveSummary {
  where: string;
  strikes: { total: number; ground: number; nearest: number | null } | null;
  rain: RainNearResult | null;
}
/** One day of NEA's 4-day outlook, as the coach is given it (app.js fourDayOutlook()). */
export interface OutlookDay {
  date: string;
  day: string;
  summary: string;
  temp_c: string | null;
  humidity_pct: string | null;
  wind: string | null;
}
/** The coach tool get_weather_outlook result (app.js coachApi.weatherOutlook()). */
export interface WeatherOutlook {
  four_day?: OutlookDay[];
  four_day_error?: string;
  next_24h?: { general: string; temp_c: string; periods: { period: string; by_region: Record<string, string> }[] };
  live_now?: { checked_near: string; lightning_strikes_within_10km: number | null; wettest_gauge_nearby: string | null };
  note: string;
}
/** An LTA traffic incident from the coach Worker's /incidents. */
export interface Incident {
  id: string;
  p: LngLat;
  label?: string;
  [extra: string]: unknown;
}

// ---------- Getting home ----------

export type HomeLeg = { key: string; coords: LngLat[]; distance: number } | { key: string; error: string };

// ---------- Account ----------

/** The signed-in Firebase user, reduced to what other modules may read. */
export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

// ---------- Garmin and training (new) ----------

/** Daily recovery snapshot (run_bro src/models/Wellness.ts). Every metric is optional. */
export interface DailyWellness {
  date: string;
  vo2Max?: number;
  vo2MaxCycling?: number;
  hrv?: number;
  hrvWeeklyAvg?: number;
  hrvStatus?: string;
  sleepSeconds?: number;
  sleepScore?: number;
  bodyBatteryHigh?: number;
  bodyBatteryLow?: number;
  bodyBatteryCharged?: number;
  restingHeartRate?: number;
  avgStress?: number;
  steps?: number;
  /** New for the home page (field names read defensively; Garmin publishes no schema). */
  stepGoal?: number;
  moderateIntensityMinutes?: number;
  vigorousIntensityMinutes?: number;
  /** Seconds at each stress level through the day. */
  stressRestSeconds?: number;
  stressLowSeconds?: number;
  stressMediumSeconds?: number;
  stressHighSeconds?: number;
  /** Sleep stages, seconds. */
  deepSleepSeconds?: number;
  lightSleepSeconds?: number;
  remSleepSeconds?: number;
  awakeSleepSeconds?: number;
  /** Body Battery through the day as [unix ms, 0–100] (kept for the latest few days only). */
  bodyBatteryCurve?: [number, number][];
}
export type ReadinessLevel = "ready" | "moderate" | "recover" | "unknown";
/** run_bro src/utils/readiness.ts Readiness. */
export interface Readiness {
  level: ReadinessLevel;
  score: number | null;
  label: string;
  color: string;
  advice: string;
}
export type GarminSport = "ride" | "run" | "swim" | "strength" | "other";
/** Per-sport rollup of recent Garmin activities, small enough for the coach context. */
export interface ActivitySummary {
  /** ISO date range covered. */
  from: string | null;
  to: string | null;
  count: number;
  bySport: Partial<Record<GarminSport, { count: number; km: number; minutes: number; load?: number }>>;
  lastActivity: { date: string; sport: GarminSport; name: string; km: number; minutes: number } | null;
}
export interface GarminState {
  /** Garmin is connected (its own key and sync). */
  connected: boolean;
  /** Intervals.icu is connected: its activities and health days are merged into the same data. */
  intervals?: boolean;
  syncing: boolean;
  lastSync: number | null;
  error: string | null;
  readiness: Readiness | null;
  wellness: DailyWellness[];
  activities: ActivitySummary | null;
}

// ---------- The store ----------

/** Which section fills the side panel. Activities is the default; the rest open from the top bar. */
export type PanelView = "activities" | "routes" | "training" | "profile" | "info";

export interface AppState {
  /** The side panel's section (top-bar buttons switch it). */
  view: PanelView;
  // Activity and places
  mode: Mode;
  start: Place | null;
  end: Place | null;
  home: Place | null;
  /** What the next map click sets, or null. */
  pick: PickKind | null;

  // Target and preferences
  target: Target;
  prefs: Prefs;
  layers: LayerVisibility;

  // Routes
  routes: Route[];
  selected: number;
  want: Want | null;
  /** The build status line under Build routes (app.js status()). */
  status: { text: string; error: boolean };
  building: boolean;
  /** Min distance for point-to-point routes, km, or null (app.js updateMinDistance()). */
  minDistanceKm: number | null;

  // Data loaded by the planner
  pathsLoaded: boolean;
  facilities: { pool: FacilityCollection | null; gym: FacilityCollection | null };

  // Weather and live observations (conditions)
  wx2: Wx2Forecast | null;
  wx24: Wx24Forecast | null;
  live: LiveObservations;
  liveSummary: LiveSummary | null;

  // Getting home and bail-outs (conditions)
  busStops: BusStops | null;
  busStopsError: string | null;
  homeLeg: HomeLeg | null;
  bailOuts: BailOut[];

  // Live session (live)
  incidents: Incident[];
  liveActive: boolean;

  // UI
  /** Side-panel cards that are collapsed, by collapse key (see shared/Card.tsx). */
  collapsed: Record<string, boolean>;
  coachOpen: boolean;
  gymPanelOpen: boolean;
  theme: Theme;

  // Map
  /** True once the Mapbox map's first style has loaded. The map itself is in appRefs.map. */
  mapReady: boolean;
  /** Bumped after every style load (theme switches call map.setStyle): re-add your layers then. */
  mapStyleVersion: number;

  // Account
  user: AuthUser | null;
  /** The first sync after sign-in has finished. */
  accountReady: boolean;

  // Garmin + training (new)
  garmin: GarminState;
}

/**
 * Mutable, non-reactive handles shared between modules: big indexes and imperative objects that
 * must never trigger renders. Read them in effects and event handlers, not during render.
 */
export interface AppRefs {
  map: MapboxMap | null;
  /** Cycling path segment index (app.js state.segIndex). */
  segIndex: SegmentIndex | null;
  /** Cycling path vertices for snapping (app.js state.vertexGrid). */
  vertexGrid: PointGrid | null;
  /** Sheltered walkways (app.js state.shelter). */
  shelter: { segIndex: SegmentIndex; vertexGrid: PointGrid } | null;
  /** Main roads (app.js state.roads). */
  roads: { segIndex: SegmentIndex; vertexGrid: PointGrid } | null;
  /** Bus stops as [lng, lat, code] (app.js state.stopGrid). */
  stopGrid: PointGrid<StopPoint> | null;
  /** Called with the clicked point when pick is "obstacle" (app.js state.pickCb). */
  pickCb: ((p: LngLat) => void) | null;
}

// ---------- Services: what modules can ask of each other ----------
// Each module registers its service once (registerService in store.ts) and other modules call it
// through getService/useService. A service may be missing (its module hasn't mounted yet, or failed),
// so always handle null.

/** app.js coachApi.facilities() result. */
export interface FacilitiesResult {
  error?: string;
  sorted_from?: string;
  pools?: { name: string; address?: string; km: number | null }[];
  gyms?: { name: string; address?: string; km: number | null }[];
}

export interface PlannerService {
  setMode(mode: Mode): void;
  /** Coach "Build this route": sets mode, km and climb, then builds (or asks for a start). */
  buildRoute(mode: RouteMode, km: number, gain: number): void;
  showPools(): void;
  showGyms(): void;
  facilities(kind: FacilityKind, limit: number): FacilitiesResult;
  /** Mapbox Directions with spur trimming. Throws on errors, like app.js directions(). */
  directions(coords: readonly Coord[], profile?: DirectionsProfile): Promise<RawRoute>;
  analyse(r: RawRoute, mode?: RouteMode): Promise<Route>;
  selectRoute(i: number, fit?: boolean): void;
  /** Replace the selected route (an accepted live reroute) and redraw. */
  replaceRoute(next: Route): void;
  snapToPaths(p: LngLat, maxDist: number): LngLat;
  /** Set what the next map click picks; cb is used for "obstacle". */
  setPick(kind: PickKind | null, cb?: (p: LngLat) => void): void;
  setStatus(text: string, isError?: boolean): void;
  profileFor(mode: RouteMode): DirectionsProfile;
}

export interface LiveData {
  lightning: LightningRecord | null;
  rain: RainfallData | null;
  floodTexts: string[];
}

export interface ConditionsService {
  /** data.gov.sg v2 real-time call through the shared 1.2 s queue (app.js wxFetch()). */
  wxFetch<T = unknown>(path: string): Promise<T>;
  fourDayOutlook(): Promise<OutlookDay[]>;
  cachedOutlook(): OutlookDay[] | null;
  weatherOutlook(): Promise<WeatherOutlook>;
  /** Nearest 2-hour forecast area name to a point (app.js nearestArea()). */
  nearestArea(p: Coord): string | null;
  liveData(): LiveData;
  nearestStop(p: Coord, maxDist: number): { p: LngLat; code: string; name: string } | null;
  stopInfo(code: string): { name: string; road: string };
  /** Set or clear home. remote: true when the account applied it (don't report it back). */
  setHome(p: LngLat | null, label?: string, opts?: { remote?: boolean }): void;
}

export interface LiveService {
  status(): LiveStatusForModel;
  propose(hazardId: string, strategy: "auto" | "detour" | "shorten" | "shelter", note?: string): Promise<string>;
  note(text: string): void;
  isActive(): boolean;
  evaluate(): void;
  routeChanged(): void;
}

/** What the coach keeps, synced to the account. */
export interface CoachState {
  profile: Profile | null;
  plan: Plan | null;
  messages: ChatMessage[];
  view: unknown[];
  session: string;
  /** The Singapore day of the chat's last message (a new day starts a new chat). */
  day?: string;
}

export interface CoachService {
  open(): void;
  liveAlert(fresh: Hazard[], status: LiveStatusForModel): void;
  getState(): CoachState;
  /** Replace the coach's state from the account; returns false while a reply is in flight. */
  setState(next: Partial<CoachState>, opts?: { remote?: boolean }): boolean;
  reset(): void;
}

export interface AccountService {
  /** Something synced changed locally: debounce and save it (app.js onUserDataChange()). */
  changed(kind: "coach" | "home"): void;
  /**
   * The athlete cleared their training plan, or (race) removed their race and season. Remembered until the account has saved it, so a sync
   * that was unfinished or failing at the time can't bring it back. Optional for test doubles.
   */
  planCleared?(what?: { plan?: boolean; race?: boolean }): void;
  /**
   * Re-read the account's copy before changing the plan without being asked, in case another device
   * got there first. False when that isn't possible now.
   */
  refresh?(): Promise<boolean>;
  open(): void;
  /**
   * The signed-in user's Firebase ID token (null when signed out). Pass forceRefresh after a 401.
   * Used to authenticate to the coach Worker's /garmin-key and /garmin routes; never stored or logged.
   * Optional so test doubles needn't provide it; the real account service always does.
   */
  getIdToken?(forceRefresh?: boolean): Promise<string | null>;
}

export interface TrainingService {
  /** A short, coordinate-free summary for the coach's context: readiness and recent load. */
  coachSummary(): Record<string, unknown> | null;
  sync(): Promise<void>;
  /** What was really done, from synced workouts. Null when Garmin isn't connected. */
  actual?(): ActualTraining | null;
  /** The coach has just written or changed the plan knowing these workouts: don't adapt to them again. Returns their ids. */
  planAdapted?(): string[];
}

export interface Services {
  planner: PlannerService;
  conditions: ConditionsService;
  live: LiveService;
  coach: CoachService;
  account: AccountService;
  training: TrainingService;
}
export type ServiceName = keyof Services;

// ---------- Layout slots ----------
// AppShell renders the page skeleton from app.html with an empty, display:contents target for each
// slot. A module renders its markup into its own slots with <InSlot name="...">. Each module's
// top-level component is mounted exactly once (so effects and timers run once). The shell itself
// owns the brand header, the #results card frame (shown while there are routes), the Data and
// credits card, the .top-actions bar with the theme button, and the map-wrap container.

export type SlotName =
  // Side panel, in app.html order
  | "planner.form"          // <form id="form">: mode switch, card 1 (Where), card 2 (Training target), Build box
  | "planner.pools"         // #poolsCard (swim mode)
  // inside the shell's #results card body, in this order:
  | "conditions.banner"     // #wetBanner
  | "planner.routes"        // #routeList
  | "live.box"              // #liveBox
  | "conditions.bailouts"   // #bailBox
  | "planner.save"          // Save the selected route to the account (under Download GPX)
  | "planner.saved"         // Saved routes card (Routes)
  | "training.plan"         // The coach's training plan (Training page, top)
  | "profile.personal"      // Profile › Personal details (coach: name, age)
  | "profile.account"       // Profile › Account (sign-in, sync, home, sign out)
  | "profile.preferences"   // Profile › Preferences (coach)
  | "profile.race"          // Profile › Race (coach)
  | "profile.gear"          // Profile › Gear
  | "profile.connections"   // Profile › Connected apps (Garmin, Intervals.icu, Telegram)
  | "planner.elevation"     // Elevation sub-head, #profile canvas, Download GPX
  // back in the side panel:
  | "training.panel"        // NEW: readiness / Garmin / training card(s), after #results
  | "conditions.home"       // #homeCard
  | "conditions.weather"    // Weather card
  | "planner.layers"        // Map layers card (#lyrBail is wired to store.layers.bail for conditions)
  // Over the map (.map-wrap)
  | "planner.map"           // #map container (absolute, fills .map-wrap)
  | "topbar.account"        // #accountBtn, inside .top-actions after the theme button
  | "topbar.coach"          // #coachBtn, inside .top-actions after the account button
  | "topbar.training"       // NEW: Training button, inside .top-actions after the coach button
  | "account.dialog"        // #authDialog
  | "coach.panel"           // #coachPanel
  | "planner.gyms"          // #gymBtn and #gymPanel
  | "planner.legend"        // #legend
  | "training.overlay"      // NEW: optional overlay for the training module (e.g. a full-screen view)
  | "activities.feed"       // NEW: the default view: latest Garmin activities (training module)
  | "account.profile";      // NEW: signed-in profile extras in the account dialog (home, Garmin)
