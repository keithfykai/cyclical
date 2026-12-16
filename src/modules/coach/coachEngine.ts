// The AI Coach's logic, ported from coach.js: saved state, the browser-side agent loop, the tools
// (which run here against the app's own data) and live ride alerts. Each model call goes through
// the coach Worker at CFG.COACH_URL, which holds the model key.
//
// The state is kept mutable outside React, as in the original closure: the agent loop changes it
// across awaits and the coach service (used by the account and live modules) reads and replaces it
// synchronously. React components re-render from `version` (useCoachEngine in Coach.tsx).
import * as L from "../../lib/index.ts";
import type { ChatMessage, Hazard, LiveStatusForModel, Plan, PlanChange, Profile } from "../../lib/index.ts";
import { CFG } from "../../config.ts";
import { getService, setAppState } from "../../app/store.ts";
import type { CoachService, CoachState } from "../../app/types.ts";
import { STORAGE_KEYS, readStorage, writeStorage } from "../../shared/storage.ts";
import { isPhone } from "../../shared/html.ts";
import { appContext, todaySG } from "./appContext.ts";
import { buildCoachContext } from "./coachContext.ts";
import { raceCacheFresh, sgDay } from "./races.ts";
import { KEEP_MESSAGES, KEEP_VIEW, MAX_FILE_BYTES, MAX_PHOTOS, MAX_ROUNDS, TOOL_LABEL, firstSentences } from "./labels.ts";

// ---------- Types ----------

/** What the chat log shows (coach.js s.view entries). */
export type ViewItem =
  | { type: "user"; text: string; thumbs?: string[] }
  | { type: "live"; text: string }
  | { type: "coach"; text: string }
  | { type: "error"; text: string }
  | { type: "plan"; plan: Plan }
  | { type: "plan-update"; reason: string; changes: PlanChange[] };

export interface CoachData {
  profile: Profile | null;
  plan: Plan | null;
  messages: ChatMessage[];
  view: ViewItem[];
  session: string;
}

export interface Photo { full: string; thumb: string }
export type Tab = "chat" | "profile";
export interface Race {
  name: string;
  date: string;
  location?: string;
  /** "triathlon" | "duathlon" | "aquathlon" | "run" | "ride" | "swim" | "other" (unchecked). */
  sport?: string;
  race_type?: string | null;
  /** The race distance in km, when the Worker knows it. */
  distance_km?: number | null;
  url?: string;
  /** ISO 3166-1 alpha-2, e.g. "SG" or "JP" ("" or missing when unknown). */
  country?: string;
  /** Short course facts from the official race page (<= 300 chars). */
  course_notes?: string;
  /** Bike course elevation gain in metres, when known. */
  bike_elevation_m?: number | null;
  source?: string;
}
interface ToolCall { id: string; function: { name: string; arguments?: string } }

const newSession = (): string => crypto.randomUUID();
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function load(): CoachData {
  try {
    const v = JSON.parse(readStorage(STORAGE_KEYS.coach) || "null");
    if (v && Array.isArray(v.messages) && Array.isArray(v.view)) return { profile: null, plan: null, ...v };
  } catch { /* fall through */ }
  return { messages: [], view: [], profile: null, plan: null, session: newSession() };
}

// ---------- Photos ----------
// Each photo is redrawn on a canvas: that resizes it and drops its metadata (including GPS).

function drawJpeg(img: HTMLImageElement, maxSide: number, quality: number): string {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  g.fillStyle = "#ffffff"; // transparent PNGs become white, not black
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

async function preparePhoto(file: File): Promise<Photo> {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} isn’t an image.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is over 25 MB.`);
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    let full = drawJpeg(img, 1600, 0.85);
    if (full.length > 1_400_000) full = drawJpeg(img, 1280, 0.7); // stay under the Worker's limit
    return { full, thumb: drawJpeg(img, 360, 0.7) };
  } catch (err) {
    const m = errMessage(err);
    throw new Error(m.includes("over 25") ? m : `Couldn’t read ${file.name}. Try a JPEG or PNG screenshot.`);
  } finally {
    URL.revokeObjectURL(src);
  }
}

// ---------- The engine ----------

export class CoachEngine {
  readonly url: string;
  s: CoachData;
  /** The status label while a reply is in flight ("Thinking…"), or false. */
  busy: string | false = false;
  photos: Photo[] = [];
  /** The message box text (#coachInput). */
  draft = "";
  tab: Tab = "chat";
  /** The status message next to Save profile. */
  profileMsg = "";
  /** Bumped wherever the original re-rendered the profile tab: remounts the (uncontrolled) form. */
  profileKey = 0;
  /** Bumped when the message box should take focus. */
  focusInputSeq = 0;
  /** Bumped by render() only: the chat log scrolls to the bottom then (not on every keystroke). */
  logSeq = 0;
  version = 0;
  private pendingAlert: { text: string; short: string } | null = null;
  private listeners = new Set<() => void>();
  // Race list cache (coach.js loadRaces).
  private races: Race[] | null = null;
  private racesAt = 0;
  private racesDay = "";
  /** When the Worker last rebuilt the race list (ISO time), from the last load. */
  racesUpdated = "";

  constructor(url = CFG.COACH_URL) {
    this.url = url || "";
    this.s = load();
  }

  // ---------- Subscriptions ----------
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };
  getVersion = (): number => this.version;
  private bump(): void {
    this.version++;
    for (const l of [...this.listeners]) l();
  }
  /** coach.js render(): the chat view. */
  render(): void { this.logSeq++; this.bump(); }
  /** coach.js renderProfile(message). */
  private renderProfile(message = ""): void {
    this.profileMsg = message;
    this.profileKey++;
    this.bump();
  }

  // ---------- Saving ----------
  save(notify = true): void {
    const s = this.s;
    s.messages = s.messages.slice(-KEEP_MESSAGES);
    while (s.messages.length && s.messages[0].role !== "user") s.messages.shift();
    s.view = s.view.slice(-KEEP_VIEW);
    writeStorage(STORAGE_KEYS.coach, JSON.stringify(s));
    if (notify) getService("account")?.changed("coach");
    if (this.tab === "profile") this.renderProfile();
  }

  // ---------- Panel and tabs ----------
  setOpen(open: boolean): void {
    setAppState({ coachOpen: open });
    if (open) {
      this.focusInputSeq++;
      this.render();
    }
  }
  setTab(next: Tab): void {
    this.tab = next;
    if (next === "chat") this.render(); else this.renderProfile();
  }
  setDraft(text: string): void {
    this.draft = text;
    this.bump();
  }
  /** New conversation: keeps the profile and plan. */
  newChat(): void {
    if (this.busy) return;
    const keep = { profile: this.s.profile, plan: this.s.plan };
    this.s = { messages: [], view: [], session: newSession(), ...keep };
    this.save();
    this.render();
  }
  /** The message form's submit. */
  submit(): void {
    const text = this.draft.trim();
    if ((text || this.photos.length) && !this.busy) {
      this.draft = "";
      void this.send(text);
    }
  }
  chip(text: string): void {
    if (!this.busy) void this.send(text);
  }

  // ---------- Photos ----------
  async addFiles(list: FileList | File[]): Promise<void> {
    const all = [...list];
    const files = all.slice(0, Math.max(0, MAX_PHOTOS - this.photos.length));
    const errors: string[] = [];
    for (const f of files) {
      try { this.photos.push(await preparePhoto(f)); } catch (err) { errors.push(errMessage(err)); }
    }
    if (all.length > files.length) errors.push(`Up to ${MAX_PHOTOS} photos per message.`);
    if (errors.length) this.s.view.push({ type: "error", text: errors.join(" ") });
    this.focusInputSeq++;
    this.render();
  }
  removePhoto(i: number): void {
    this.photos.splice(i, 1);
    this.render();
  }
  get attachDisabled(): boolean {
    return this.photos.length >= MAX_PHOTOS || !!this.busy;
  }

  // ---------- Plans ----------
  /** A plan card's button: `source` is the view index the plan came from, or "current". */
  planAction(source: number | "current", session: number, act: number): void {
    const plan = source === "current" ? this.s.plan : (this.s.view[source] as { plan?: Plan } | undefined)?.plan;
    const x = plan && plan.sessions[session];
    const a = x && L.sessionActions(x)[act];
    if (!a) return;
    if (isPhone()) this.setOpen(false); // the panel covers the map on phones
    const planner = getService("planner");
    if (!planner) return;
    if (a.action === "route") planner.buildRoute(a.mode, a.km, a.gain);
    else if (a.action === "pools") planner.showPools();
    else if (a.action === "gyms") planner.showGyms();
  }
  setDone(index: number, done: boolean): void {
    if (!this.s.plan) return;
    const x = this.s.plan.sessions[index];
    if (!x) return;
    if (done) x.done = true; else delete x.done;
    this.save();
    this.bump(); // tell every subscriber (the home page's Today card and calendar), not just the open tab
  }
  /**
   * Remove the saved training plan (My profile's "Clear plan"). Plans already shown in the chat
   * history stay there as a record; the home page, calendar and coach no longer use them.
   */
  clearPlan(): void {
    if (!this.s.plan) return;
    this.s.plan = null;
    this.save();
    this.bump(); // the Today card and calendar update at once
  }
  /** "Ask the coach for a plan" on the profile tab. */
  ask(text: string): void {
    if (this.busy) return;
    this.setTab("chat");
    void this.send(text);
  }

  // ---------- My profile ----------
  saveProfile(update: Record<string, unknown>): void {
    const next = L.normalizeProfile(this.s.profile, update);
    const skipped = (["run_threshold_pace", "swim_css_per_100m"] as const).filter((k) => {
      const u = update[k];
      return typeof u === "string" && u && next[k] !== u.replace(/^0(\d)/, "$1");
    });
    this.s.profile = next;
    this.tab = "chat"; // save() re-renders the profile tab; render it once below with the message instead
    this.save();
    this.tab = "profile";
    this.renderProfile(skipped.length ? "Saved. Paces need the form min:sec, e.g. 5:00, so those weren’t changed." : "Saved ✓");
  }

  // ---------- Race picker ----------
  // The coach Worker serves upcoming races at /races, rebuilt daily from Triathlon Singapore's
  // calendar and a curated list of official race pages.
  get racesUrl(): string {
    return this.url ? this.url.replace(/\/chat$/, "/races") : "";
  }
  async loadRaces(): Promise<Race[]> {
    // Cached for an hour, and never across Singapore midnight (the list is rebuilt then).
    if (this.races && raceCacheFresh(this.racesAt, this.racesDay)) return this.races;
    if (!this.racesUrl) throw new Error("The race list needs the coach service (COACH_URL).");
    const r = await fetch(this.racesUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as { races?: unknown; updated?: unknown };
    this.races = Array.isArray(j.races) ? (j.races as Race[]) : [];
    this.racesUpdated = typeof j.updated === "string" ? j.updated : "";
    this.racesAt = Date.now();
    this.racesDay = sgDay(this.racesAt);
    return this.races;
  }

  // ---------- Agent loop ----------
  private setBusy(label: string | false): void {
    this.busy = label;
    this.render();
  }

  private async callCoach(): Promise<ChatMessage & { tool_calls?: ToolCall[] }> {
    // The saved profile and plan go with every request, so even a new chat starts with context.
    // Registered providers (e.g. Garmin training data) are appended as `context.training`.
    const context = await buildCoachContext(L.coachContext(this.s.profile, this.s.plan, todaySG()));
    const r = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: this.s.messages, session: this.s.session, context }),
    });
    let j: { message?: ChatMessage & { tool_calls?: ToolCall[] }; error?: string } | null = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok || !j || !j.message) throw new Error((j && j.error) || `The coach service returned HTTP ${r.status}.`);
    return j.message;
  }

  /**
   * Send a message and run the agent loop. With `alert`, the message comes from the app (a live
   * ride alert): it's shown as a short note instead of a user bubble and never carries photos.
   */
  async send(text: string, alert: string | null = null): Promise<void> {
    const s = this.s;
    if (!this.url) {
      if (alert) return; // no coach on this site: the live panel's own proposal stands
      s.view.push({ type: "user", text }, { type: "error", text: "The AI Coach isn't connected on this site yet: config.js has no COACH_URL." });
      this.save(); this.render();
      return;
    }
    // Older photos become short notes; only this message's photos are sent in full.
    s.messages = L.stripImages(s.messages);
    const snapshot = s.messages.length;
    const sending = alert ? [] : this.photos;
    if (!alert) { this.photos = []; }
    const words = text || (sending.length ? "Here’s my activity. How did it go?" : "");
    s.messages.push({
      role: "user",
      content: sending.length
        ? [{ type: "text", text: words }, ...sending.map((p) => ({ type: "image_url" as const, image_url: { url: p.full } }))]
        : words,
    });
    s.view.push(alert ? { type: "live", text: alert } : { type: "user", text: words, ...(sending.length ? { thumbs: sending.map((p) => p.thumb) } : {}) });
    this.setBusy("Thinking…");
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await this.callCoach();
        s.messages.push(msg);
        const content = typeof msg.content === "string" ? msg.content : "";
        if (content.trim() && !(msg.tool_calls && msg.tool_calls.length)) {
          s.view.push({ type: "coach", text: content });
          if (alert) getService("live")?.note(firstSentences(content, 320)); // the rider sees it on the map panel
        }
        const calls = msg.tool_calls || [];
        if (!calls.length) break;
        for (const c of calls) {
          this.setBusy(TOOL_LABEL[c.function.name] || "Working…");
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(c.function.arguments || "{}"); } catch { /* keep {} */ }
          let result: unknown;
          try { result = await this.runTool(c.function.name, args); } catch (err) { result = { error: errMessage(err) }; }
          s.messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(result).slice(0, 11000) });
        }
        this.setBusy("Thinking…");
        if (round === MAX_ROUNDS - 1) s.view.push({ type: "error", text: "The coach took too many steps on that one. Try asking more simply." });
      }
    } catch (err) {
      s.messages.length = snapshot; // drop the half-finished turn so the conversation stays valid
      if (alert) {
        s.view.push({ type: "error", text: `${errMessage(err)} The coach couldn't look at this alert; the app's own proposal stands.` });
      } else {
        s.view.push({ type: "error", text: `${errMessage(err)} Your message wasn't answered; try again.` });
        this.draft = text;
        if (sending.length && !this.photos.length) { this.photos = sending; } // give the photos back to retry
      }
    }
    s.messages = L.stripImages(s.messages); // keep stored history small
    this.busy = false;
    this.save();
    this.render();
    if (this.pendingAlert) { const a = this.pendingAlert; this.pendingAlert = null; void this.send(a.text, a.short); }
  }

  // ---------- Live ride alerts ----------
  // The live session calls this once per new hazard on the route ahead. The model sees labels and
  // km, never coordinates. If the coach is busy, the latest alert waits for it.
  liveAlert(hazards: readonly Hazard[], status: LiveStatusForModel | null): void {
    if (!this.url || !hazards.length) return;
    const lines = hazards.map((h) => `${h.label}${h.aheadM === null || h.aheadM === undefined ? "" : `, ${(h.aheadM / 1000).toFixed(1)} km ahead`} (id ${h.id}, ${h.severity})`);
    const pending = (status as { pending_proposal?: { summary?: string } | null } | null)?.pending_proposal;
    const proposal = pending ? ` The app is proposing: "${pending.summary}"` : " The app hasn't proposed a reroute.";
    const text = `Live alert (sent by the app, not typed by the athlete). New on the route ahead: ${lines.join("; ")}.${proposal} Back the proposal or suggest a better plan, in one or two sentences for someone on the move.`;
    const short = `Live alert: ${hazards.map((h) => h.label).join(", ")}`;
    if (this.busy) { this.pendingAlert = { text, short }; return; }
    void this.send(text, short);
  }

  // ---------- Tools (run in the browser) ----------
  async runTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const s = this.s;
    switch (name) {
      case "get_app_context":
        return { ...appContext(), has_saved_plan: !!s.plan, saved_plan_title: s.plan ? s.plan.title : null };
      case "get_athlete_profile":
        return s.profile ? { saved: true, ...s.profile } : { saved: false };
      case "save_athlete_profile":
        s.profile = L.normalizeProfile(s.profile, args);
        this.save();
        return { ok: true, profile: s.profile };
      case "get_weather_outlook": {
        const conditions = getService("conditions");
        if (!conditions) return { error: "The weather service hasn't loaded.", note: "No forecast exists beyond the 4-day outlook." };
        return conditions.weatherOutlook();
      }
      case "find_facilities": {
        const kind = args.kind === "gym" ? "gym" : "pool";
        const planner = getService("planner");
        if (!planner) return { error: `The ${kind} list hasn't loaded.` };
        return planner.facilities(kind, Math.min(5, Math.max(1, +(args.limit as number) || 3)));
      }
      case "save_week_plan": {
        const { plan, warnings } = L.normalizePlan(args);
        if (!plan.sessions.length) return { ok: false, error: "The plan had no valid sessions. Each needs a date (YYYY-MM-DD) and a sport." };
        s.plan = plan;
        s.view.push({ type: "plan", plan });
        this.save();
        this.render();
        return { ok: true, shown_to_athlete: true, sessions: plan.sessions.length, warnings };
      }
      case "update_plan_sessions": {
        if (!s.plan) return { ok: false, error: "There's no saved plan yet. Write one with save_week_plan." };
        const { plan, changes, warnings } = L.mergePlanSessions(s.plan, args.sessions);
        if (!changes.length) return { ok: false, error: "No valid sessions to change. Each needs a date (YYYY-MM-DD) and a sport.", warnings };
        s.plan = plan;
        s.view.push({ type: "plan-update", reason: String(args.reason || "").slice(0, 200), changes });
        this.save();
        this.render();
        return { ok: true, shown_to_athlete: true, changes, warnings };
      }
      case "set_session_done": {
        const date = String(args.date ?? "");
        const next = L.setSessionDone(s.plan, date, args.done === true);
        if (!next) return { ok: false, error: `No training session on ${args.date} in the saved plan.` };
        s.plan = next;
        this.save();
        return { ok: true, date: args.date, done: args.done === true, progress: L.planProgress(s.plan) };
      }
      case "get_live_route_status": {
        const live = getService("live");
        return live ? live.status() : { active: false, note: "Live sessions aren't available here." };
      }
      case "propose_reroute": {
        const live = getService("live");
        if (!live) return { ok: false, error: "Live sessions aren't available here." };
        const strategy = (["auto", "detour", "shorten", "shelter"] as const).find((x) => x === args.strategy) ?? "auto";
        const summary = await live.propose(String(args.hazard_id || ""), strategy, String(args.note || "").slice(0, 200));
        return { ok: true, shown_to_athlete: true, summary, note: "Proposed only: the route changes when the athlete taps Accept." };
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  }

  // ---------- The coach service ----------
  /** Everything the coach keeps, for syncing to the athlete's account. */
  getState(): CoachState {
    const s = this.s;
    return { profile: s.profile, plan: s.plan, messages: s.messages, view: s.view, session: s.session };
  }
  /** Replace the coach's state (from the account), without reporting it back as a change. */
  setState(next: Partial<CoachState>): boolean {
    if (this.busy) return false;
    this.s = {
      profile: next.profile && Object.keys(next.profile).length ? next.profile : null,
      plan: next.plan || null,
      messages: Array.isArray(next.messages) ? next.messages : [],
      view: Array.isArray(next.view) ? (next.view as ViewItem[]) : [],
      session: next.session || newSession(),
    };
    this.save(false);
    this.render();
    if (this.tab === "profile") this.renderProfile();
    return true;
  }
  /** Forget everything, e.g. after signing out on a shared device. */
  reset(): void {
    this.s = { messages: [], view: [], profile: null, plan: null, session: newSession() };
    writeStorage(STORAGE_KEYS.coach, null);
    this.render();
    if (this.tab === "profile") this.renderProfile();
  }

  service(): CoachService {
    return {
      open: () => this.setOpen(true),
      liveAlert: (fresh, status) => this.liveAlert(fresh, status),
      getState: () => this.getState(),
      setState: (next) => this.setState(next),
      reset: () => this.reset(),
    };
  }
}

let engine: CoachEngine | null = null;
/** The page's one coach (created on first use, so StrictMode's double effects share it). */
export function getCoachEngine(): CoachEngine {
  if (!engine) engine = new CoachEngine();
  return engine;
}
