// After a Garmin sync, has the coach look at training the athlete did on their own, with no tap
// needed. Each workout is handled once: ids are kept in this browser and, for other devices, with
// the plan. If the coach suggests changes, the Today card shows them with Accept and Reject: the
// plan only changes when the athlete accepts. If the coach can't be reached, the card offers the
// manual buttons instead.
import { getAppState, getService } from "../../app/store.ts";
import { allPlanSessions } from "../../lib/coach.ts";
import type { PlanChange, PlanSession } from "../../lib/coach.ts";
import { STORAGE_KEYS, readJson, writeStorage } from "../../shared/storage.ts";
import { getCoachEngine } from "../coach/coachEngine.ts";
import type { CoachEngine } from "../coach/coachEngine.ts";
import { todaySg } from "./coachData.ts";
import { getTrainingData, isStale } from "./garminSync.ts";
import { autoMessage, buildWorkoutLog, handledWorkouts, markHandled, workoutText, workoutsToAdapt } from "./workoutLog.ts";
import type { WorkoutEntry } from "./workoutLog.ts";

/** How long the note about a change stays on the Today card. */
const NOTICE_MS = 2 * 24 * 60 * 60 * 1000;

export interface AdaptNotice {
  at: number;
  workouts: { date: string; text: string }[];
  /** The coach's own explanation. */
  reply: string;
  /** The dates that changed, with their sessions before and after. All empty when nothing did. */
  dates: string[];
  before: PlanSession[];
  after: PlanSession[];
  /** The coach's suggestion, waiting for Accept or Reject (kept here too, in case its chat moves to History). */
  proposal?: { id: string; changes: PlanChange[]; sessions: PlanSession[]; status: "proposed" | "accepted" | "rejected" };
}

let running = false;
/** Workouts whose automatic run failed on this page: shown with buttons instead of retried. */
const failed = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of [...listeners]) l(); };
export const subscribeAutoAdapt = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const autoAdaptVersion = (): number => version;
export const isAdapting = (): boolean => running;

/** Recent training outside the plan that no one has adapted to yet, on this device or another. */
export function pendingWorkouts(engine: CoachEngine = getCoachEngine()): WorkoutEntry[] {
  if (!getAppState().garmin.connected && !getAppState().garmin.intervals) return [];
  const plan = engine.currentPlan;
  const sessions = allPlanSessions(plan);
  const today = todaySg();
  return workoutsToAdapt(buildWorkoutLog(getTrainingData().activities, sessions, today), sessions, today, [...handledWorkouts(), ...(plan?.adapted ?? [])]);
}
/** The ones to offer buttons for, because the automatic run failed. */
export const failedWorkouts = (): WorkoutEntry[] => (failed.size && !running ? pendingWorkouts().filter((e) => failed.has(e.id)) : []);

/** The athlete tapped Adapt or Keep: don't bring these workouts up again. */
export function settle(list: readonly WorkoutEntry[]): void {
  const ids = list.map((e) => e.id);
  markHandled(ids);
  getCoachEngine().markAdapted(ids);
  bump();
}

/** A session as compared for changes: its done tick isn't one. */
const key = (list: readonly PlanSession[]) => JSON.stringify(list.map(({ done: _done, ...s }) => Object.entries(s).sort(([a], [b]) => a.localeCompare(b))));
const on = (list: readonly PlanSession[], date: string) => list.filter((s) => s.date === date);

export function changedDates(before: readonly PlanSession[], after: readonly PlanSession[]): string[] {
  return [...new Set([...before, ...after].map((s) => s.date))].sort().filter((d) => key(on(before, d)) !== key(on(after, d)));
}

/** The note to show: recent, and the plan still is as the automatic change left it. */
export function currentNotice(engine: CoachEngine = getCoachEngine()): AdaptNotice | null {
  const n = readJson<AdaptNotice>(STORAGE_KEYS.autoAdapted);
  if (!n || !Array.isArray(n.dates) || !Array.isArray(n.after) || !Array.isArray(n.workouts) || Date.now() - n.at > NOTICE_MS) return null;
  if (n.proposal) {
    // Accepted or rejected in the chat card counts too.
    const there = engine.proposalStatus(n.proposal.id);
    const status = there && there !== "proposed" ? there : n.proposal.status;
    return status === "rejected" ? null : { ...n, proposal: { ...n.proposal, status } };
  }
  const now = allPlanSessions(engine.currentPlan);
  return now.length && n.dates.every((d) => key(on(now, d)) === key(on(n.after, d))) ? n : null;
}
export function dismissNotice(): void {
  writeStorage(STORAGE_KEYS.autoAdapted, null);
  bump();
}
/** Accept the coach's suggestion from the Today card. */
export function acceptAdapt(engine: CoachEngine = getCoachEngine()): void {
  const n = currentNotice(engine);
  if (!n || !n.proposal || n.proposal.status !== "proposed") return;
  const changes = engine.acceptProposal(n.proposal.id, n.proposal.sessions);
  if (!changes) return;
  writeStorage(STORAGE_KEYS.autoAdapted, JSON.stringify({ ...n, proposal: { ...n.proposal, status: "accepted", changes } }));
  bump();
}
/** Reject it: the plan stays as it is. */
export function rejectAdapt(engine: CoachEngine = getCoachEngine()): void {
  const n = currentNotice(engine);
  if (n && n.proposal) engine.rejectProposal(n.proposal.id);
  dismissNotice();
}
export function undoAdapt(engine: CoachEngine = getCoachEngine()): void {
  const n = currentNotice(engine);
  if (n && n.dates.length) engine.restoreSessions(n.dates, n.before);
  dismissNotice();
}

/** Nothing else is going on, and what's on screen is up to date. */
function clear(engine: CoachEngine): boolean {
  const s = getAppState();
  return !!engine.url && !engine.busy && s.accountReady && !s.coachOpen // don't cut into a chat or the profile form
    && (s.garmin.connected || !!s.garmin.intervals) && !s.garmin.syncing && !isStale()
    && document.visibilityState === "visible"
    && !(getService("live")?.status() as { active?: boolean } | undefined)?.active;
}

/** One tab at a time (the browser frees the lock if the tab closes). */
async function oneTab(fn: () => Promise<void>): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks) return fn();
  await navigator.locks.request("cyclical-auto-adapt", { ifAvailable: true }, (lock) => (lock ? fn() : undefined));
}

/** Adapt the plan if there's training to adapt to. Safe to call at any time. */
export async function autoAdapt(engine: CoachEngine = getCoachEngine()): Promise<void> {
  const todo = () => pendingWorkouts(engine).filter((e) => !failed.has(e.id));
  if (running || !clear(engine) || !todo().length) return;
  running = true;
  try {
    await oneTab(async () => {
      // Another device may have adapted (or replaced) the plan since this page loaded.
      const refresh = getService("account")?.refresh;
      if (refresh && !(await refresh())) return;
      const list = todo();
      if (!list.length || !clear(engine)) return;
      bump(); // show "Adapting…"
      const before = structuredClone(allPlanSessions(engine.currentPlan));
      const { text, short } = autoMessage(list);
      engine.lastProposal = null;
      const ok = await engine.send(text, short, "auto");
      const id = engine.lastProposal as string | null;
      const card = id ? engine.s.view.find((v) => v.type === "plan-update" && v.id === id) : undefined;
      const after = structuredClone(allPlanSessions(engine.currentPlan));
      const dates = changedDates(before, after);
      const ids = list.map((e) => e.id);
      if (!ok && !dates.length) { ids.forEach((id) => failed.add(id)); return; }
      markHandled(ids);
      engine.markAdapted(ids);
      const last = engine.s.view[engine.s.view.length - 1];
      const notice: AdaptNotice = {
        at: Date.now(), workouts: list.map((e) => ({ date: e.date, text: workoutText(e) })),
        reply: last && last.type === "coach" ? last.text.slice(0, 600) : "",
        dates, before: before.filter((s) => dates.includes(s.date)), after: after.filter((s) => dates.includes(s.date)),
        ...(card && card.type === "plan-update" && card.sessions ? { proposal: { id: card.id as string, changes: card.changes, sessions: card.sessions, status: "proposed" as const } } : {}),
      };
      writeStorage(STORAGE_KEYS.autoAdapted, JSON.stringify(notice));
    });
  } finally {
    running = false;
    bump();
  }
}

/** Test helper. */
export function resetAutoAdapt(): void { running = false; failed.clear(); }
