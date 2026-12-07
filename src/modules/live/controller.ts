// Live session: follows the rider along the selected route, watches the route ahead for lightning,
// heavy rain, flood alerts, rider-reported obstacles and LTA incidents, and proposes a change of
// plan (a detour, heading to the finish, or the nearest shelter). The rider always decides: a
// proposal is drawn as a dashed line with Accept and Keep my route. The AI coach can be told about
// new hazards and can ask for a different proposal, but it goes through the same functions.
//
// Port of live.js. The session is one mutable object, as in the original, so the GPS watch, the
// demo timer and the async proposals never read stale React state. The original's `app` bridge
// (app.js initLive) is the LiveDeps interface; LiveSession.tsx supplies it from the store and the
// planner, conditions and coach services, plus the map drawing. render() notifies subscribers.
import * as L from "../../lib/index.ts";
import type { Coord, Hazard, LiveStatusForModel, LngLat, Sample } from "../../lib/index.ts";
import type { DirectionsProfile, Incident, LiveData, PickKind, RawRoute, Route, RouteMode } from "../../app/types.ts";
import {
  CLEARANCE, EVAL_EVERY, LEAVE_BEFORE, MAX_DETOUR_TRIES, MIN_ACCURACY, OBSTACLE_KINDS, REPORT_AHEAD,
  busyText as busyLine, isObstacleKind, proposalKind, severityRank,
} from "./view.ts";
import type { ObstacleKind, ProposalKind, Strategy } from "./view.ts";

// A type alias (not an interface) so it fits L.hazardsAhead's PointHazard index signature.
export type Obstacle = {
  id: string;
  kind: ObstacleKind;
  p: LngLat;
  label: string;
};

export interface Proposal {
  kind: ProposalKind;
  coords: LngLat[] | null;
  route: Route | null;
  shelter?: { p: LngLat; code: string; name: string };
  summary: string;
  note?: string;
  hazard: Hazard | null;
  hazardId: string | null;
}

/** What the live session can see and do in the app (the original initLive argument). */
export interface LiveDeps {
  demo: boolean;
  getRoute(): Route | null;
  replaceRoute(next: Route): void;
  finishPoint(): LngLat | null;
  finishName(): string;
  profileFor(mode: RouteMode): DirectionsProfile;
  directions(coords: readonly Coord[], profile?: DirectionsProfile): Promise<RawRoute>;
  analyse(r: RawRoute, mode?: RouteMode): Promise<Route>;
  snapToPaths(p: LngLat, maxDist: number): LngLat;
  areaName(p: LngLat): string | null;
  liveData(): LiveData;
  nearestStop(p: LngLat, maxDist: number): { p: LngLat; code: string; name: string } | null;
  pickOnMap(kind: PickKind, cb: (p: LngLat) => void): void;
  incidents(): Incident[];
  onSessionChange(on: boolean): void;
  onNewHazards(fresh: Hazard[], status: LiveStatusForModel): void;
  geolocation: Geolocation | null;
  // Map drawing (no-ops before the map exists).
  drawProposal(coords: LngLat[] | null): void;
  setRider(p: LngLat | null): void;
  setObstacles(obstacles: readonly Obstacle[], onRemove: (id: string) => void): void;
  flyTo(p: LngLat, zoom: number): void;
}

/** What the panel shows; rebuilt on every render() so React can compare snapshots. */
export interface LiveView {
  active: boolean;
  simulated: boolean;
  meta: { doneM: number; remainingM: number };
  onRoute: boolean;
  hint: string;
  busyText: string | null;
  hazards: Hazard[];
  proposal: Proposal | null;
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class LiveController {
  private deps: LiveDeps;
  private s = {
    active: false, simulated: false, watchId: null as number | null, simTimer: null as ReturnType<typeof setInterval> | null,
    pos: null as LngLat | null, idx: 0, onRoute: true, lastEval: 0,
    obstacles: [] as Obstacle[], nextObstacleId: 1,
    hazards: [] as Hazard[], handled: new Set<string>(), cleared: new Set<string>(), // cleared: hazards an accepted detour goes round
    proposal: null as Proposal | null, busy: false,
  };
  private hint = "";
  private busyText: string | null = null;
  private listeners = new Set<() => void>();
  private snapshot: LiveView;

  constructor(deps: LiveDeps) {
    this.deps = deps;
    this.snapshot = this.buildView();
  }

  // ---------- Subscription (for useSyncExternalStore) ----------
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };
  getView = (): LiveView => this.snapshot;

  // ---------- Route and progress ----------
  private route(): Route | null { return this.deps.getRoute(); }
  /** s.idx clamped to the route (a new build can be shorter before routeChanged() resets it). */
  private sampleAt(r: Route, i: number): Sample {
    return r.samples[Math.min(Math.max(0, i), r.samples.length - 1)];
  }
  progress(): { doneM: number; remainingM: number } {
    const r = this.route();
    if (!r || !r.samples.length) return { doneM: 0, remainingM: 0 };
    const doneM = this.s.active ? this.sampleAt(r, this.s.idx).d : 0;
    return { doneM, remainingM: r.distance - doneM };
  }

  onFix(p: LngLat, accuracy = 0): void {
    if (accuracy > MIN_ACCURACY) return;
    const r = this.route();
    if (!r) return;
    this.s.pos = p;
    const t = L.trackProgress(r.samples, p, this.s.idx);
    this.s.idx = t.idx;
    this.s.onRoute = t.onRoute;
    this.deps.setRider(p);
    this.render();
    if (Date.now() - this.s.lastEval > EVAL_EVERY) void this.evaluate();
  }

  // ---------- Session ----------
  start({ simulate = false }: { simulate?: boolean } = {}): void {
    const s = this.s;
    const r = this.route();
    if (!r || s.active || !r.samples.length) return;
    s.active = true;
    s.simulated = simulate;
    s.idx = 0;
    s.pos = r.samples[0].p;
    s.handled.clear(); s.cleared.clear();
    if (simulate) {
      // Demo mode: moves along the route at about 200 m/s so a whole ride plays in a few minutes.
      s.simTimer = setInterval(() => {
        const rr = this.route();
        if (!rr) return this.stop();
        if (s.busy || s.proposal) return; // the demo rider waits for your decision
        const d0 = this.sampleAt(rr, s.idx).d;
        const next = rr.samples.findIndex((x) => x.d >= d0 + 50);
        if (next < 0) { this.onFix(rr.samples[rr.samples.length - 1].p); return this.stop("You made it to the finish."); }
        this.onFix(rr.samples[next].p);
      }, 250);
    } else if (this.deps.geolocation) {
      s.watchId = this.deps.geolocation.watchPosition(
        (pos) => this.onFix([pos.coords.longitude, pos.coords.latitude], pos.coords.accuracy),
        (err) => this.setHint(`Location unavailable: ${err.message}. Hazards are checked from your start.`),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
      );
    } else {
      this.setHint("Your browser can't share its location. Hazards are checked from your start.");
    }
    this.deps.setRider(s.pos);
    this.render();
    void this.evaluate();
    this.deps.onSessionChange(true);
  }

  stop(message?: string): void {
    const s = this.s;
    if (s.watchId !== null && this.deps.geolocation) this.deps.geolocation.clearWatch(s.watchId);
    if (s.simTimer !== null) clearInterval(s.simTimer);
    s.watchId = null; s.simTimer = null;
    s.active = false; s.simulated = false; s.idx = 0; s.pos = null;
    this.clearProposal();
    this.deps.setRider(null);
    this.render();
    if (message) this.setHint(message);
    this.deps.onSessionChange(false);
  }

  /** Unmount: stop watching without reporting a session change. */
  dispose(): void {
    const s = this.s;
    if (s.watchId !== null && this.deps.geolocation) this.deps.geolocation.clearWatch(s.watchId);
    if (s.simTimer !== null) clearInterval(s.simTimer);
    s.watchId = null; s.simTimer = null;
  }

  // ---------- Obstacles ----------
  addObstacle(p: LngLat, kind: string = "other"): void {
    const k: ObstacleKind = isObstacleKind(kind) ? kind : "other";
    this.s.obstacles.push({ id: String(this.s.nextObstacleId++), kind: k, p, label: OBSTACLE_KINDS[k].label });
    this.hint = "";
    this.renderObstacleMarkers();
    void this.evaluate(true);
  }
  removeObstacle(id: string): void {
    const s = this.s;
    s.obstacles = s.obstacles.filter((o) => o.id !== id);
    s.handled.delete(`obstacle:${id}`);
    if (s.proposal && s.proposal.hazardId === `obstacle:${id}`) this.clearProposal();
    this.renderObstacleMarkers();
    void this.evaluate(true);
  }
  private renderObstacleMarkers(): void {
    this.deps.setObstacles(this.s.obstacles, (id) => this.removeObstacle(id));
  }
  /** Map markers are re-created after the map appears (the obstacle list survives). */
  redrawMap(): void {
    this.deps.setRider(this.s.active ? this.s.pos : null);
    this.renderObstacleMarkers();
    this.deps.drawProposal(this.s.proposal?.coords ?? null);
  }
  reportHere(kind: string): void {
    const s = this.s;
    if (s.active && s.pos) {
      // A rider reports what blocks the way in front of them, so pin it just ahead on the route.
      const r = this.route();
      const d0 = r ? this.sampleAt(r, s.idx).d : 0;
      const ahead = r && r.samples.find((x, i) => i >= s.idx && x.d >= d0 + REPORT_AHEAD);
      return this.addObstacle(ahead ? ahead.p : s.pos, kind);
    }
    this.deps.pickOnMap("obstacle", (p) => this.addObstacle(p, kind));
    this.setHint("Tap the map where the obstacle is.");
  }

  // ---------- Hazards ----------
  private currentHazards(): Hazard[] {
    const s = this.s;
    const r = this.route();
    if (!r) return [];
    const live = this.deps.liveData();
    // Riding: the next 5 km. Before setting off: the whole route.
    const lookahead = s.active ? 5000 : Infinity;
    const ahead = L.samplesAhead(r.samples, s.active ? s.idx : 0, lookahead);
    const areaNames = ahead.filter((_, i) => i % 40 === 0).map((x) => this.deps.areaName(x.p)); // every ~1 km
    const found = L.hazardsAhead({
      samples: r.samples, fromIdx: s.active ? s.idx : 0, pos: s.active ? s.pos : null, lookahead,
      lightning: s.active && live.lightning && live.lightning.item ? live.lightning.item.readings ?? null : null,
      rain: s.active && live.rain ? { stations: live.rain.stations, values: live.rain.readings && live.rain.readings[0] ? live.rain.readings[0].data : [] } : null,
      obstacles: s.obstacles,
      incidents: this.deps.incidents(),
      floods: s.active ? live.floodTexts : [],
      areaNames,
    });
    // A turn-back detour starts next to the hazard it avoids, so that hazard still matches the
    // first metres of the new route. The detour was checked to stay clear: don't list it.
    return found.filter((h) => !(s.cleared.has(h.id) && h.aheadM !== null && h.aheadM < 100));
  }

  /** Re-check the route ahead. New hazards get a proposal and are passed to the coach. */
  async evaluate(force = false): Promise<void> {
    const s = this.s;
    s.lastEval = Date.now();
    s.hazards = this.currentHazards();
    const fresh = s.hazards.filter((h) => !s.handled.has(h.id));
    fresh.forEach((h) => s.handled.add(h.id));
    this.render();
    if (!fresh.length && !force) return;
    const top = fresh[0];
    if (top && (!s.proposal || severityRank(top) < severityRank(s.proposal.hazard))) {
      try { await this.propose(top.id); } catch (err) { this.setHint(`${top.label}. ${errMessage(err)}`); }
    }
    if (fresh.length) this.deps.onNewHazards(fresh, this.status());
  }

  // ---------- Proposals ----------
  private clearProposal(): void { this.s.proposal = null; this.deps.drawProposal(null); this.render(); }

  /**
   * Work out a proposal for a hazard. strategy: "auto" (by severity), "detour", "shorten" or
   * "shelter". Returns a short summary (no coordinates) or throws with a reason.
   */
  async propose(hazardId: string, strategy: Strategy = "auto"): Promise<string> {
    const s = this.s;
    const r = this.route();
    if (!r) throw new Error("No route is selected.");
    const hazard = s.hazards.find((h) => h.id === hazardId) || (hazardId === "none" ? null : undefined);
    if (hazard === undefined) throw new Error(`No hazard ${hazardId} on the route ahead.`);
    const kind = proposalKind(hazard, strategy);
    if (kind === "detour" && (!hazard || !hazard.p)) throw new Error("Only a hazard at a known spot can be detoured around. Try shorten or shelter.");
    if (hazard && hazard.kind === "lightning" && kind === "detour") throw new Error("Lightning can't be ridden around: the 10 km rule means stopping. Use shelter.");
    s.busy = true;
    this.render(busyLine(kind));
    try {
      const p = kind === "detour" ? await this.buildDetour(r, hazard as Hazard & { p: LngLat })
        : kind === "shelter" ? await this.buildShelter(r, hazard) : await this.buildShorten(r, hazard);
      s.proposal = { ...p, kind, hazard, hazardId: hazard ? hazard.id : null };
      this.deps.drawProposal(s.proposal.coords);
      return p.summary;
    } finally {
      s.busy = false;
      this.render();
    }
  }

  private here(r: Route): LngLat { return this.s.active && this.s.pos ? this.s.pos : r.samples[0].p; }

  private async buildDetour(r: Route, hazard: Hazard & { p: LngLat }): Promise<Omit<Proposal, "kind" | "hazard" | "hazardId">> {
    const s = this.s;
    const fromIdx = s.active ? s.idx : 0;
    const hz = r.samples.reduce<{ i: number; off: number } | null>(
      (a, x, i) => (i >= fromIdx && (!a || L.haversine(x.p, hazard.p) < a.off) ? { i, off: L.haversine(x.p, hazard.p) } : a), null);
    if (!hz) throw new Error("Couldn't find a way around that stays clear of it. Try heading to the finish instead.");
    // Leave the route LEAVE_BEFORE short of the hazard. If the rider is already closer than that,
    // the leave point is behind them: turn back along the way they came, then go round.
    let leaveIdx = 0;
    for (let i = hz.i; i >= 0; i--) if (r.samples[i].d <= r.samples[hz.i].d - LEAVE_BEFORE) { leaveIdx = i; break; }
    const cands = L.detourCandidates(r.samples, fromIdx, hazard.p).slice(0, MAX_DETOUR_TRIES);
    // Try every candidate (a few Mapbox calls) and keep the shortest one that stays clear.
    const tries: string[] = [];
    const found: { best: { c: L.DetourCandidate; d: RawRoute } | null } = { best: null };
    await Promise.all(cands.map(async (c) => {
      const via = this.deps.snapToPaths(c.via, Math.min(250, c.offset * 0.6));
      let d: RawRoute;
      try { d = await this.deps.directions([r.samples[leaveIdx].p, via, r.samples[c.rejoinIdx].p], this.deps.profileFor(r.mode)); } catch (err) { tries.push(`${c.side} ${c.offset} m: ${errMessage(err)}`); return; }
      const dense = L.resample(d.coords, 20).map((x) => x.p);
      const clear = L.clearanceFrom(dense, hazard.p, CLEARANCE);
      tries.push(`${c.side} ${c.offset} m: ${Math.round(d.distance)} m long, passes ${Math.round(clear)} m from it`);
      if (clear < CLEARANCE) return;
      if (!found.best || d.distance < found.best.d.distance) found.best = { c, d };
    }));
    if (this.deps.demo) console.info("Detour attempts:", tries);
    if (!found.best) throw new Error("Couldn't find a way around that stays clear of it. Try heading to the finish instead.");
    const { c, d } = found.best;
    const prefix = leaveIdx >= fromIdx
      ? r.samples.slice(fromIdx, leaveIdx + 1).map((x) => x.p)
      : r.samples.slice(leaveIdx, fromIdx + 1).map((x) => x.p).reverse(); // turning back
    const coords = L.trimSpurs([...(s.active && s.pos ? [s.pos] : []), ...prefix, ...L.spliceDetour(d.coords, r.samples, c.rejoinIdx)]);
    const next = await this.deps.analyse({ coords, distance: L.lineLength(coords), label: "Detour", climb: r.climb }, r.mode);
    const extra = next.distance - this.progress().remainingM;
    return {
      coords, route: next,
      summary: `${hazard.label} ${((hazard.aheadM ?? 0) / 1000).toFixed(1)} km ahead. This detour goes round it on the ${c.side} and ${extra >= 0 ? "adds" : "saves"} ${(Math.abs(extra) / 1000).toFixed(1)} km.`,
    };
  }

  private async buildShorten(r: Route, hazard: Hazard | null): Promise<Omit<Proposal, "kind" | "hazard" | "hazardId">> {
    const { remainingM } = this.progress();
    const to = this.deps.finishPoint();
    if (remainingM < 1500) throw new Error("You're less than 1.5 km from the finish already.");
    if (!to) throw new Error("No route is selected.");
    const d = await this.deps.directions([this.here(r), to], this.deps.profileFor(r.mode));
    const coords = d.coords;
    const next = await this.deps.analyse({ coords, distance: L.lineLength(coords), label: "To the finish", climb: null }, r.mode);
    return {
      coords, route: next,
      summary: `${hazard ? `${hazard.label}. ` : ""}Head straight to ${this.deps.finishName()}: ${(next.distance / 1000).toFixed(1)} km instead of ${(remainingM / 1000).toFixed(1)} km.`,
    };
  }

  private async buildShelter(r: Route, hazard: Hazard | null): Promise<Omit<Proposal, "kind" | "hazard" | "hazardId">> {
    const stop = this.deps.nearestStop(this.here(r), 2000);
    if (!stop) throw new Error("No bus stop within 2 km. Find shelter in a building and wait 30 minutes after the last strike.");
    let coords: LngLat[] = [this.here(r), stop.p];
    try { coords = (await this.deps.directions([this.here(r), stop.p], this.deps.profileFor(r.mode))).coords; } catch { /* straight line */ }
    return {
      coords, route: null, shelter: stop,
      summary: `${hazard ? `${hazard.label}. ` : ""}Stop riding. Nearest shelter: bus stop ${stop.name}, ${Math.round(L.lineLength(coords))} m away. Wait 30 minutes after the last strike.`,
    };
  }

  accept(): void {
    const s = this.s;
    const p = s.proposal;
    if (!p) return;
    if (p.route) {
      s.proposal = null;
      if (p.kind === "detour" && p.hazardId) s.cleared.add(p.hazardId);
      this.deps.drawProposal(null);
      this.deps.replaceRoute(p.route); // calls routeChanged(), which resets progress and re-checks
      this.setHint("Route updated. Follow the new line.");
    } else if (p.shelter) {
      this.deps.flyTo(p.shelter.p, 16);
      this.setHint(`Head to ${p.shelter.name}. The dashed line shows the way.`);
      this.render();
    }
  }
  /** "Keep my route" / "Dismiss". */
  keep(): void {
    this.setHint("Kept your route.");
    this.clearProposal();
  }

  // ---------- Panel ----------
  private setHint(t: string): void { this.hint = t; this.render(); }

  status(): LiveStatusForModel {
    const { doneM, remainingM } = this.progress();
    const r = this.route();
    return L.liveStatusForModel({
      active: this.s.active, mode: r ? r.mode : undefined, doneM, remainingM, onRoute: this.s.onRoute,
      hazards: this.s.hazards, proposal: this.s.proposal, finishName: this.deps.finishName(),
    });
  }

  private buildView(): LiveView {
    const s = this.s;
    return {
      active: s.active,
      simulated: s.simulated,
      meta: this.progress(),
      onRoute: s.onRoute,
      hint: this.hint,
      busyText: this.busyText,
      hazards: s.hazards,
      proposal: s.proposal ? { ...s.proposal } : null,
    };
  }

  /** Refresh the panel. busyText shows until the next render(), as in the original. */
  render(busyText?: string): void {
    this.busyText = busyText ?? null;
    this.snapshot = this.buildView();
    for (const l of [...this.listeners]) l();
  }

  // ---------- The service (what the coach, planner and conditions call) ----------
  async proposeWithNote(hazardId: string, strategy: Strategy, note?: string): Promise<string> {
    const summary = await this.propose(hazardId, strategy);
    if (note && this.s.proposal) { this.s.proposal.note = note; this.render(); }
    return summary;
  }
  routeChanged(): void {
    const s = this.s;
    if (s.active) s.idx = 0; // an accepted proposal starts where the rider is
    else { s.hazards = []; s.handled.clear(); s.cleared.clear(); this.clearProposal(); }
    this.render();
    void this.evaluate();
  }
  isActive(): boolean { return this.s.active; }
  /** The coach's words on the current alert: under the proposal, or as the hint if there's none. */
  note(text: string): void {
    if (this.s.proposal) { this.s.proposal.note = `Coach: ${text}`; this.render(); }
    else this.setHint(`Coach: ${text}`);
  }

  /** Demo mode only (?demo): window.liveDemo.obstacleAtKm. */
  obstacleAtKm(km: number, kind: string = "closed"): string {
    const r = this.route();
    if (!r || !r.samples.length) return "Build a route first.";
    const x = r.samples.find((q) => q.d >= km * 1000) || r.samples[r.samples.length - 1];
    this.addObstacle(x.p, kind);
    return `Obstacle at km ${(x.d / 1000).toFixed(1)}`;
  }
}
