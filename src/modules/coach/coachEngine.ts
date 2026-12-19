// The AI Coach's logic, ported from coach.js: saved state, the browser-side agent loop, the tools
// (which run here against the app's own data) and live ride alerts. Each model call goes through
// the coach Worker at CFG.COACH_URL, which holds the model key.
//
// The state is kept mutable outside React, as in the original closure: the agent loop changes it
// across awaits and the coach service (used by the account and live modules) reads and replaces it
// synchronously. React components re-render from `version` (useCoachEngine in Coach.tsx).
import * as L from "../../lib/index.ts";
import type { ChatMessage, Hazard, LiveStatusForModel, Plan, PlanChange, PlanCheckContext, PlanIssue, PlanSession, Profile, Season, WeekPlan } from "../../lib/index.ts";
import { CFG } from "../../config.ts";
import { getService, setAppState } from "../../app/store.ts";
import { openView } from "../../app/views.ts";
import type { CoachService, CoachState } from "../../app/types.ts";
import { STORAGE_KEYS, readStorage, writeStorage } from "../../shared/storage.ts";
import { isPhone } from "../../shared/html.ts";
import { appContext, todaySG } from "./appContext.ts";
import { buildCoachContext } from "./coachContext.ts";
import { raceCacheFresh, sgDay } from "./races.ts";
import { archiveChat, deleteChat, hasConversation, loadChat } from "./chatHistory.ts";
import { KEEP_MESSAGES, KEEP_VIEW, MAX_FILE_BYTES, MAX_PHOTOS, MAX_ROUNDS, TOOL_LABEL, firstSentences } from "./labels.ts";

// ---------- Types ----------

/** The coach was asked while signed out (or the sign-in has lapsed). */
export class SignInNeeded extends Error {
  constructor() { super("Sign in to use the AI Coach."); this.name = "SignInNeeded"; }
}

/** What the chat log shows (coach.js s.view entries). */
export type ViewItem =
  | { type: "user"; text: string; thumbs?: string[] }
  | { type: "live"; text: string }
  /** An automatic check the app sent, e.g. after a synced workout. */
  | { type: "auto"; text: string }
  | { type: "coach"; text: string }
  | { type: "error"; text: string }
  /** The coach needs a signed-in account: shown with a Sign in button. */
  | { type: "signin" }
  | { type: "plan"; plan: Plan }
  | { type: "season"; season: Season }
  /**
   * Changes to the saved plan. With `status` "proposed" they wait for the athlete's Accept or
   * Reject (`sessions` is what accepting applies); without a status they were applied straight
   * away (chats from before proposals).
   */
  | { type: "plan-update"; reason: string; changes: PlanChange[]; id?: string; status?: ProposalStatus; sessions?: PlanSession[] };

export type ProposalStatus = "proposed" | "accepted" | "rejected";

export interface CoachData {
  profile: Profile | null;
  /** The saved plan: the current week at the top level, plus `weeks` and `season` (lib composePlan). */
  plan: Plan | null;
  messages: ChatMessage[];
  view: ViewItem[];
  session: string;
  /** The Singapore day of the chat's last message (a new day starts a new chat). */
  day?: string;
}

export interface Photo { full: string; thumb: string }
export type Tab = "chat" | "profile" | "history";
/** Where a plan card's plan comes from: a chat view index, the current week, or a stored week by its first date. */
export type PlanSource = number | "current" | `week:${string}`;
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

/** How many times a plan with check errors is sent back to the coach before it's saved anyway. */
export const MAX_PLAN_REJECTS = 2;
/** A race closer than this needs no season plan: it's nearly all taper. */
const MIN_SEASON_DAYS = 21;
const RECOVERY_TITLE = /recovery|deload|easy week|lighter week/i;
const issueText = (list: readonly PlanIssue[]) => list.map((x) => x.message);

/** "Friday": the model gets weekdays wrong when it works them out from a date. */
const weekday = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en", { weekday: "long", timeZone: "UTC" });

/** Adds the weekday to every row with a date, at any depth of a tool result. */
export function withWeekdays(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withWeekdays);
  if (!v || typeof v !== "object") return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withWeekdays(x)]));
  return typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? { day: weekday(o.date), ...o } : o;
}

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
  /** Plans the checks sent back this turn (reset when a plan is saved or a new message is sent). */
  private planRejects = 0;
  /** An automatic check is running: no one asked for it, so it may only make real changes. */
  private autoRun = false;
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
    this.syncProfileForms();
  }
  /** The profile as the Profile page's forms last showed it. */
  private profileJson = "";
  /**
   * When the profile changed from outside the forms (the coach, another device, a cleared race),
   * remount them so they show it. A form's own save doesn't, so typing in another section stays.
   */
  private syncProfileForms(): void {
    const j = JSON.stringify(this.s.profile || {});
    if (j === this.profileJson) return;
    this.profileJson = j;
    this.renderProfile();
  }

  // ---------- Panel and tabs ----------
  setOpen(open: boolean): void {
    setAppState({ coachOpen: open });
    if (open) {
      this.freshForToday();
      this.focusInputSeq++;
      this.render();
    }
  }
  setTab(next: Tab): void {
    // The profile moved to its own page; the plan to the Training page.
    if (next === "profile") { setAppState({ coachOpen: false }); openView("training"); return; }
    this.tab = next;
    this.render();
  }
  setDraft(text: string): void {
    this.draft = text;
    this.bump();
  }
  /**
   * New conversation: keeps the profile and plan, and puts the current conversation away in the
   * account's chat history (signed in) so it can be reopened from Chats.
   */
  newChat(): void {
    if (this.busy) return;
    void archiveChat(this.snapshot());
    const keep = { profile: this.s.profile, plan: this.s.plan };
    this.s = { messages: [], view: [], session: newSession(), ...keep };
    this.tab = "chat";
    this.save();
    this.render();
  }
  /** The current conversation, for the chat history. */
  private snapshot() {
    const s = this.s;
    return { messages: s.messages.slice(), view: s.view.slice() as { type: string; text?: string }[], session: s.session, ...(s.day ? { day: s.day } : {}) };
  }
  /**
   * A conversation from an earlier day is put away and a fresh one starts: the coach still knows
   * the athlete from the profile, plan and training data sent with every message.
   */
  freshForToday(): void {
    const s = this.s;
    if (this.busy || !s.day || s.day >= sgDay() || !hasConversation(s)) return;
    const tab = this.tab; // stay on the tab the athlete was on
    this.newChat();
    this.tab = tab;
  }
  /** Reopen a past conversation from Chats: the current one is put away first. */
  async openPast(slot: string): Promise<boolean> {
    if (this.busy) return false;
    const past = await loadChat(slot);
    if (!past || this.busy) return false;
    if (hasConversation(this.s) && this.s.session !== past.session) await archiveChat(this.snapshot());
    this.s = {
      profile: this.s.profile, plan: this.s.plan,
      messages: past.messages, view: past.view as ViewItem[], session: past.session || newSession(),
      // Reopened today: it carries on as today's conversation.
      day: sgDay(),
    };
    await deleteChat(slot); // it's the current conversation again
    this.tab = "chat";
    this.save();
    this.render();
    return true;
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
  planAction(source: PlanSource, session: number, act: number): void {
    const plan = source === "current" ? this.currentPlan
      : typeof source === "string" ? this.weeks.find((w) => `week:${L.weekRange(w)[0]}` === source)
      : (this.s.view[source] as { plan?: Plan } | undefined)?.plan;
    const x = plan && plan.sessions[session];
    const a = x && L.sessionActions(x, !!this.s.profile?.indoor_trainer)[act];
    if (!a) return;
    if (isPhone()) this.setOpen(false); // the panel covers the map on phones
    const planner = getService("planner");
    if (!planner) return;
    if (a.action === "route") planner.buildRoute(a.mode, a.km, a.gain);
    else if (a.action === "pools") planner.showPools();
    else if (a.action === "gyms") planner.showGyms();
  }
  /** Every stored week, sorted. */
  get weeks(): WeekPlan[] { return L.planWeeks(this.s.plan); }
  get season(): Season | null { return (this.s.plan && this.s.plan.season) || null; }
  /** The saved plan with today's week at the top level (what My profile, Today and the calendar show). */
  get currentPlan(): Plan | null {
    return this.s.plan ? this.withAdapted(L.composePlan(this.weeks, this.season, todaySG())) : null;
  }
  /** Store weeks (and the season) as the saved plan. */
  private storePlan(weeks: WeekPlan[], season: Season | null = this.season): void {
    this.s.plan = this.withAdapted(L.composePlan(weeks, season, todaySG()));
  }
  private withAdapted(plan: Plan | null): Plan | null {
    const ids = this.s.plan?.adapted;
    return plan && ids && ids.length ? { ...plan, adapted: ids } : plan;
  }
  /** The plan now takes these synced workouts into account (saved with it, for other devices). */
  markAdapted(ids: readonly string[], save = true): void {
    if (!this.s.plan || !ids.length) return;
    this.s.plan = { ...this.s.plan, adapted: [...new Set([...(this.s.plan.adapted || []), ...ids])].slice(-30) };
    if (save) { this.save(); this.bump(); }
  }
  /**
   * What sending `sessions` to update_plan_sessions would do to the saved weeks: the new weeks,
   * the day-by-day changes, and the plan-check results (newErrors are the errors the change adds;
   * errors already in a week don't count against it).
   */
  private computeUpdate(sessions: readonly PlanSession[]) {
    const profile = this.s.profile;
    const weeks = this.weeks;
    const cur = L.currentWeekIndex(weeks, todaySG());
    const groups = new Map<number, unknown[]>();
    for (const u of sessions) {
      let i = weeks.findIndex((w) => { const [a, b] = L.weekRange(w); return a <= u.date && u.date <= b; });
      if (i < 0) i = cur;
      groups.set(i, [...(groups.get(i) || []), u]);
    }
    const next = weeks.slice();
    const changes: PlanChange[] = [];
    const issues: PlanIssue[] = [];
    const warnings: string[] = [];
    const newErrors: PlanIssue[] = [];
    for (const [i, list] of groups) {
      const before = next[i] ? new Set(L.validatePlan(next[i], profile, this.checkContext(next[i], next, true)).filter((x) => x.level === "error").map((x) => x.code)) : new Set<string>();
      const merged = L.mergePlanSessions(next[i] as Plan, list);
      next[i] = merged.plan;
      changes.push(...merged.changes);
      warnings.push(...merged.warnings);
      const after = L.validatePlan(merged.plan, profile, this.checkContext(merged.plan, next, true));
      issues.push(...after);
      newErrors.push(...after.filter((x) => x.level === "error" && !before.has(x.code)));
    }
    for (const i of groups.keys()) {
      const own = L.validatePlan(next[i], profile, this.checkContext(next[i], next, true));
      next[i] = { ...next[i] };
      if (own.length) next[i].issues = issueText(own); else delete next[i].issues;
    }
    changes.sort((a, b) => a.date.localeCompare(b.date));
    return { next, changes, issues, warnings, newErrors };
  }

  /** The id of the newest proposal made in this page (auto-adapt reads it after a run). */
  lastProposal: string | null = null;

  /** Where a proposal stands: its chat card's status, or null when the card isn't in this chat. */
  proposalStatus(id: string): ProposalStatus | null {
    const v = this.s.view.find((x): x is Extract<ViewItem, { type: "plan-update" }> => x.type === "plan-update" && x.id === id);
    return v ? v.status ?? "accepted" : null;
  }

  /**
   * The athlete accepted a proposal: apply it to the plan as it is now. `fallback` is the
   * proposal's sessions when its chat card is gone (the chat moved to History). Returns the
   * changes made, or null if there was nothing to apply.
   */
  acceptProposal(id: string, fallback?: readonly PlanSession[]): PlanChange[] | null {
    if (this.busy) return null;
    const v = this.s.view.find((x): x is Extract<ViewItem, { type: "plan-update" }> => x.type === "plan-update" && x.id === id);
    if (v && v.status !== "proposed") return null;
    const sessions = v?.sessions ?? fallback;
    if (!sessions || !sessions.length || !this.weeks.length) return null;
    const u = this.computeUpdate(sessions);
    this.storePlan(u.next);
    this.markAdapted(getService("training")?.planAdapted?.() ?? [], false);
    if (v) { v.status = "accepted"; v.changes = u.changes; }
    this.save();
    this.render();
    return u.changes;
  }

  /** The athlete rejected a proposal: the plan stays as it is. */
  rejectProposal(id: string): void {
    const v = this.s.view.find((x): x is Extract<ViewItem, { type: "plan-update" }> => x.type === "plan-update" && x.id === id);
    if (v && v.status === "proposed") v.status = "rejected";
    this.save();
    this.render();
  }

  /** Undo a change: put `sessions` back on `dates`, leaving every other day alone. */
  restoreSessions(dates: readonly string[], sessions: readonly PlanSession[]): void {
    const weeks = this.weeks;
    if (!weeks.length) return;
    const homes = dates.map((d) => {
      const i = weeks.findIndex((w) => { const [a, b] = L.weekRange(w); return a <= d && d <= b; });
      return i < 0 ? L.currentWeekIndex(weeks, todaySG()) : i;
    });
    const next = weeks.map((w, i) => {
      const mine = dates.filter((_, k) => homes[k] === i);
      if (!mine.length) return w;
      const list = [...w.sessions.filter((x) => !mine.includes(x.date)), ...sessions.filter((x) => mine.includes(x.date))];
      const { issues: _old, ...rest } = w;
      return { ...rest, sessions: list.sort((a, b) => a.date.localeCompare(b.date)) };
    });
    this.storePlan(next);
    this.save();
    this.bump();
  }
  /** Tick a session of the current week (My profile's plan card). */
  setDone(index: number, done: boolean): void {
    const weeks = this.weeks;
    const i = L.currentWeekIndex(weeks, todaySG());
    const w = weeks[i];
    if (!w || !w.sessions[index]) return;
    const sessions = w.sessions.map((x, j) => {
      if (j !== index) return x;
      const y = { ...x };
      if (done) y.done = true; else delete y.done;
      return y;
    });
    weeks[i] = { ...w, sessions };
    this.storePlan(weeks);
    this.save();
    this.bump(); // tell every subscriber (the home page's Today card and calendar), not just the open tab
  }
  /**
   * My profile's "Clear training plan": removes the saved weeks together with the target race, goal
   * and season plan. Plans already shown in the chat history stay there as a record; the home page,
   * calendar and coach no longer use them.
   */
  clearPlan(): void {
    if (!this.weeks.length) return;
    this.s.profile = L.withoutRace(this.s.profile);
    this.storePlan([], null);
    getService("account")?.planCleared?.({ plan: true, race: true });
    this.save();
    this.bump(); // the Today card and calendar update at once
  }
  /** Remove the target race, its goal and the season plan built for it. The weekly plans stay. */
  removeRace(): void {
    this.s.profile = L.withoutRace(this.s.profile);
    this.storePlan(this.weeks, null);
    getService("account")?.planCleared?.({ plan: false, race: true });
    this.save();
    this.bump();
  }
  /** Remove the season plan (the weekly plans stay). */
  clearSeason(): void {
    if (!this.season) return;
    this.storePlan(this.weeks, null);
    this.save();
    this.bump();
  }
  /** The indoor/outdoor choices at the top of My profile: saved at once, leaving unsaved form edits alone. */
  setSettings(update: { ride_setting?: string; run_setting?: string; indoor_trainer?: boolean }): void {
    const was = this.s.profile;
    const next = L.normalizeProfile(was, update);
    this.noteSettingChange(was, next);
    this.s.profile = next;
    this.profileJson = JSON.stringify(next); // don't reset the preferences form being filled in
    this.save();
    this.bump();
  }
  private noteSettingChange(was: Profile | null, next: Profile): void {
    const moved = was?.ride_setting !== next.ride_setting || was?.run_setting !== next.run_setting;
    this.settingChanged = (moved || this.settingChanged) && this.weeks.some((w) => w.sessions.some((x) => x.date >= todaySG() && L.sessionSetting(x) && !x.done));
  }
  /** Indoor/outdoor preferences were just changed and the saved plan has sessions they affect. */
  settingChanged = false;
  /** Move the coming sessions to match the new preferences. */
  applySettings(): void {
    if (this.busy) return;
    this.settingChanged = false;
    const p = this.s.profile || {};
    const say = (v: string | undefined) => (v === "indoor" ? "indoors" : v === "outdoor" ? "outdoors" : "outdoors or indoors, whichever suits the weather");
    this.ask(`I'd now rather do my rides ${say(p.ride_setting)} and my runs ${say(p.run_setting)}. Please update the coming sessions in my plan to match.`);
  }
  /**
   * The one "Plan my training" button (My profile and the Today card): the season to race day when
   * there's a race far enough off and none is saved, and the next training week.
   */
  planTraining(): void {
    const race = this.s.profile?.race_date;
    const season = !this.season && !!race && L.daysBetween(todaySG(), race) >= MIN_SEASON_DAYS;
    const last = this.weeks.length ? L.weekRange(this.weeks[this.weeks.length - 1])[1] : "";
    const week = last >= todaySG() ? "my next training week, after the one I have" : "my training week";
    this.ask(season ? `Plan my training: map out my season to race day, then plan ${week}` : `Plan ${week}`);
  }
  /** Opens a tap-to-ask request in the chat. */
  ask(text: string): void {
    if (this.busy) return;
    this.setTab("chat");
    void this.send(text);
  }

  // ---------- My profile ----------
  /** Save part of the profile (one section's fields); returns the message for that section. */
  saveProfile(update: Record<string, unknown>): string {
    const was = this.s.profile;
    const next = L.normalizeProfile(was, update);
    this.noteSettingChange(was, next);
    const skipped = (["run_threshold_pace", "swim_css_per_100m"] as const).filter((k) => {
      const u = update[k];
      return typeof u === "string" && u && next[k] !== u.replace(/^0(\d)/, "$1");
    });
    this.s.profile = next;
    this.profileJson = JSON.stringify(next); // the saving form already shows it: don't remount
    this.save();
    this.bump();
    return skipped.length ? "Saved. Paces need the form min:sec, e.g. 5:00, so those weren’t changed." : "Saved ✓";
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

  /** The signed-in account's Firebase ID token, or null when signed out. */
  private async idToken(force = false): Promise<string | null> {
    try { return (await getService("account")?.getIdToken?.(force)) ?? null; } catch { return null; }
  }

  private async callCoach(): Promise<ChatMessage & { tool_calls?: ToolCall[] }> {
    // The saved profile and plan go with every request, so even a new chat starts with context.
    // Registered providers (e.g. Garmin training data) are appended as `context.training`.
    const context = await buildCoachContext(L.coachContext(this.s.profile, this.s.plan, todaySG(), getService("training")?.actual?.()));
    const body = JSON.stringify({ messages: this.s.messages, session: this.s.session, context });
    // The coach is for signed-in accounts: the Worker checks the Firebase sign-in on every call.
    // A 401 is retried once with a fresh token (an expired one), then means "sign in".
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.idToken(attempt > 0);
      if (!token) throw new SignInNeeded();
      const r = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Firebase ${token}` },
        body,
      });
      if (r.status === 401) continue;
      let j: { message?: ChatMessage & { tool_calls?: ToolCall[] }; error?: string } | null = null;
      try { j = await r.json(); } catch { /* not JSON */ }
      if (!r.ok || !j || !j.message) throw new Error((j && j.error) || `The coach service returned HTTP ${r.status}.`);
      return j.message;
    }
    throw new SignInNeeded();
  }

  /**
   * Send a message and run the agent loop. With `alert`, the message comes from the app (a live
   * ride alert, or with kind "auto" a check after a synced workout): it's shown as a short note
   * instead of a user bubble and never carries photos. Resolves false when it wasn't answered.
   */
  async send(text: string, alert: string | null = null, kind: "live" | "auto" = "live"): Promise<boolean> {
    // A conversation from an earlier day is put away first, so this message starts a fresh one.
    this.freshForToday();
    const s = this.s;
    if (!this.url) {
      if (alert) return false; // no coach on this site: the live panel's own proposal stands
      s.view.push({ type: "user", text }, { type: "error", text: "The AI Coach isn't connected on this site yet: config.js has no COACH_URL." });
      this.save(); this.render();
      return false;
    }
    // Signed out: no automatic checks, and a message gets a sign-in prompt instead of an answer.
    if (!(await this.idToken())) {
      if (alert) return false;
      s.view.push({ type: "user", text: text || "Here’s my activity. How did it go?" }, { type: "signin" });
      this.draft = text;
      this.save(); this.render();
      return false;
    }
    s.day = sgDay();
    // Older photos become short notes; only this message's photos are sent in full.
    s.messages = L.stripImages(s.messages);
    this.planRejects = 0;
    this.autoRun = !!alert && kind === "auto";
    let ok = true;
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
    s.view.push(alert ? { type: kind, text: alert } : { type: "user", text: words, ...(sending.length ? { thumbs: sending.map((p) => p.thumb) } : {}) });
    this.setBusy("Thinking…");
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await this.callCoach();
        s.messages.push(msg);
        const content = typeof msg.content === "string" ? msg.content : "";
        if (content.trim() && !(msg.tool_calls && msg.tool_calls.length)) {
          s.view.push({ type: "coach", text: content });
          if (alert && kind === "live") getService("live")?.note(firstSentences(content, 320)); // the rider sees it on the map panel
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
      ok = false;
      if (err instanceof SignInNeeded) {
        if (!alert) {
          s.view.push({ type: "signin" });
          this.draft = text;
          if (sending.length && !this.photos.length) { this.photos = sending; }
        }
      } else if (alert && kind === "auto") {
        s.view.push({ type: "error", text: `${errMessage(err)} The coach couldn't check this workout.` });
      } else if (alert) {
        s.view.push({ type: "error", text: `${errMessage(err)} The coach couldn't look at this alert; the app's own proposal stands.` });
      } else {
        s.view.push({ type: "error", text: `${errMessage(err)} Your message wasn't answered; try again.` });
        this.draft = text;
        if (sending.length && !this.photos.length) { this.photos = sending; } // give the photos back to retry
      }
    }
    s.messages = L.stripImages(s.messages); // keep stored history small
    this.busy = false;
    this.autoRun = false;
    this.save();
    this.render();
    if (this.pendingAlert) { const a = this.pendingAlert; this.pendingAlert = null; void this.send(a.text, a.short); }
    return ok;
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
      case "get_app_context": {
        const cur = this.currentPlan;
        const weeks = this.weeks;
        return {
          ...appContext(),
          has_saved_plan: weeks.length > 0,
          saved_plan_title: cur && cur.sessions.length ? cur.title : null,
          stored_weeks: weeks.map((w) => L.weekRange(w)[0]),
          has_season_plan: !!this.season,
        };
      }
      case "get_athlete_profile":
        return s.profile ? { saved: true, ...s.profile } : { saved: false };
      case "save_athlete_profile":
        s.profile = L.normalizeProfile(s.profile, args);
        this.save();
        return { ok: true, profile: s.profile };
      case "get_weather_outlook": {
        const conditions = getService("conditions");
        if (!conditions) return { error: "The weather service hasn't loaded.", note: "No forecast exists beyond the 4-day outlook." };
        return withWeekdays(await conditions.weatherOutlook());
      }
      case "find_facilities": {
        const kind = args.kind === "gym" ? "gym" : "pool";
        const planner = getService("planner");
        if (!planner) return { error: `The ${kind} list hasn't loaded.` };
        return planner.facilities(kind, Math.min(5, Math.max(1, +(args.limit as number) || 3)));
      }
      case "save_week_plan": {
        const { plan, warnings } = L.normalizePlan({ ...args, sessions: L.withSettings(args.sessions, s.profile) });
        if (!plan.sessions.length) return { ok: false, error: "The plan had no valid sessions. Each needs a date (YYYY-MM-DD) and a sport." };
        const weeks = L.addWeek(this.weeks, plan);
        const issues = L.validatePlan(plan, s.profile, this.checkContext(plan, weeks));
        const errors = issues.filter((x) => x.level === "error");
        if (errors.length && this.planRejects < MAX_PLAN_REJECTS) {
          this.planRejects++;
          return { ok: false, saved: false, issues, hint: L.PLAN_FIX_HINT };
        }
        this.planRejects = 0;
        if (issues.length) plan.issues = issueText(issues); else delete plan.issues;
        this.storePlan(weeks);
        const cur = this.currentPlan;
        this.markAdapted(getService("training")?.planAdapted?.() ?? [], false);
        s.view.push({ type: "plan", plan });
        this.save();
        this.render();
        const first = L.weekRange(plan)[0];
        return {
          ok: true, saved: true, shown_to_athlete: true, sessions: plan.sessions.length, days: plan.sessions.map((x) => `${weekday(x.date)}: ${x.title}`), warnings,
          issues, is_current_week: !!cur && cur.sessions.length > 0 && L.weekRange(cur)[0] === first,
        };
      }
      case "update_plan_sessions": {
        const weeks = this.weeks;
        if (!weeks.length) return { ok: false, error: "There's no saved plan yet. Write one with save_week_plan." };
        const { plan: clean, warnings } = L.normalizePlan({ sessions: L.withSettings(args.sessions, s.profile) });
        if (!clean.sessions.length) return { ok: false, error: "No valid sessions to change. Each needs a date (YYYY-MM-DD) and a sport.", warnings };
        if (this.autoRun) {
          const planned = weeks.flatMap((w) => w.sessions);
          clean.sessions = clean.sessions.filter((u) => u.date >= todaySG() && !planned.some((x) => x.date === u.date && L.sameTraining(x, u)));
          if (!clean.sessions.length) return { ok: true, saved: false, changes: [], note: "Nothing changed: those sessions are already in the plan." };
        }
        const u = this.computeUpdate(clean.sessions);
        warnings.push(...u.warnings);
        if (u.newErrors.length && this.planRejects < MAX_PLAN_REJECTS) {
          this.planRejects++;
          return { ok: false, saved: false, issues: u.newErrors, hint: L.PLAN_UPDATE_FIX_HINT };
        }
        this.planRejects = 0;
        if (!u.changes.length) return { ok: true, saved: false, changes: [], note: "Nothing changed: those sessions are already in the plan." };
        // A proposal: nothing changes until the athlete taps Accept on the card.
        const id = crypto.randomUUID().slice(0, 8);
        s.view.push({ type: "plan-update", id, status: "proposed", reason: String(args.reason || "").slice(0, 200), changes: u.changes, sessions: clean.sessions });
        this.lastProposal = id;
        this.save();
        this.render();
        return {
          ok: true, saved: false, proposed: true, shown_to_athlete: true,
          changes: u.changes.map((c) => ({ day: weekday(c.date), ...c })), warnings, issues: u.issues,
          note: "Shown to the athlete as a suggestion with Accept and Reject buttons: the plan only changes if they accept. Say what you suggest and why; don't say it's already changed.",
        };
      }
      case "set_session_done": {
        const date = String(args.date ?? "");
        const weeks = this.weeks;
        const i = weeks.findIndex((w) => L.setSessionDone(w, date, args.done === true));
        if (i < 0) return { ok: false, error: `No training session on ${args.date} in the saved plan.` };
        weeks[i] = L.setSessionDone(weeks[i], date, args.done === true) as WeekPlan;
        this.storePlan(weeks);
        this.save();
        this.bump();
        return { ok: true, date: args.date, done: args.done === true, progress: L.planProgress(weeks[i]) };
      }
      case "save_season_plan": {
        const { season, warnings } = L.normalizeSeason(args, todaySG());
        if (!season) return { ok: false, error: "The season plan needs phases, each with a phase name and start and end dates (YYYY-MM-DD).", warnings };
        this.storePlan(this.weeks, season);
        s.view.push({ type: "season", season });
        this.save();
        this.render();
        return { ok: true, saved: true, shown_to_athlete: true, phases: season.phases.length, weeks: season.weeks.length, milestones: season.milestones.length, warnings, this_week: L.seasonWeek(season, todaySG()) };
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

  /** What the plan checks need to know about a week: its season phase and target, and last week's load. */
  private checkContext(week: WeekPlan, weeks: readonly WeekPlan[], partial = false): PlanCheckContext {
    const season = this.season;
    const first = L.weekRange(week)[0];
    const ctx: PlanCheckContext = {};
    if (partial) ctx.partial = true;
    const ahead = Math.floor(L.daysBetween(todaySG(), first) / 7);
    if (ahead > 0) ctx.weeks_ahead = ahead;
    const sw = L.seasonWeek(season, first);
    if (sw) {
      ctx.phase = sw.phase;
      if (sw.recovery) ctx.recovery = true;
      if (sw.hours !== undefined) ctx.target_hours = sw.hours;
    }
    if (!ctx.recovery && RECOVERY_TITLE.test(week.title)) ctx.recovery = true;
    const prev = L.previousWeekLoad(weeks.filter((w) => w !== week), first);
    if (prev) {
      // Extra training the athlete did on their own is real load to build from. It only ever raises
      // the base (by up to 30%): a missed week is the coach's call, not a reason to reject the plan.
      const did = getService("training")?.actual?.()?.hours(L.addDaysIso(first, -7), L.addDaysIso(first, -1)) ?? 0;
      ctx.previous_hours = Math.max(prev.hours, Math.min(did, prev.hours * 1.3));
      const before = weeks.find((w) => { const [a, b] = L.weekRange(w); return a < first && b >= L.addDaysIso(first, -7) && w !== week; });
      if (L.seasonWeek(season, L.addDaysIso(first, -7))?.recovery || (before && RECOVERY_TITLE.test(before.title))) ctx.previous_recovery = true;
    }
    return ctx;
  }

  // ---------- The coach service ----------
  /** Everything the coach keeps, for syncing to the athlete's account. */
  getState(): CoachState {
    const s = this.s;
    return { profile: s.profile, plan: this.currentPlan, messages: s.messages, view: s.view, session: s.session, ...(s.day ? { day: s.day } : {}) };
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
      ...(next.day ? { day: next.day } : {}),
    };
    this.save(false);
    this.render();
    this.syncProfileForms();
    return true;
  }
  /** Forget everything, e.g. after signing out on a shared device. */
  reset(): void {
    this.s = { messages: [], view: [], profile: null, plan: null, session: newSession() };
    writeStorage(STORAGE_KEYS.coach, null);
    writeStorage(STORAGE_KEYS.autoAdapted, null);
    this.render();
    this.syncProfileForms();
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
