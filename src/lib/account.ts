// Accounts: Firebase errors and Firestore documents. Ported from lib.js (lines 995-1064).
import type { Plan, Profile } from "./coach.ts";

/** A short, human message for a Firebase Auth error code, or null when nothing should be shown. */
export function authErrorMessage(code: string | null | undefined): string | null {
  const m: Record<string, string> = {
    "auth/invalid-credential": "That email and password don’t match an account.",
    "auth/wrong-password": "That email and password don’t match an account.",
    "auth/user-not-found": "That email and password don’t match an account.",
    "auth/invalid-email": "That email address doesn’t look right.",
    "auth/missing-password": "Enter your password.",
    "auth/email-already-in-use": "There’s already an account with that email. Sign in instead.",
    "auth/weak-password": "Use a password of at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
    "auth/network-request-failed": "Can’t reach the sign-in service. Check your connection.",
    "auth/popup-blocked": "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.",
    "auth/account-exists-with-different-credential": "That email already signs in another way. Use email and password, or the method you used before.",
    "auth/operation-not-allowed": "This sign-in method isn’t turned on for the app yet.",
    "auth/unauthorized-domain": "This website isn’t on the app’s list of allowed sign-in domains yet.",
    "auth/user-disabled": "This account has been disabled.",
  };
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return null;
  return m[code as string] || "Sign-in didn’t work. Try again.";
}

const plain = <T,>(v: T): T | null => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

/** The users/{uid} fields a browser writes. Others (telegram, set by the coach Worker) are kept. */
export const USER_DOC_FIELDS = ["profile", "plan", "home", "updatedAt"] as const;

/** How long a Telegram link code works. firestore.rules allows at most 15 minutes. */
export const TELEGRAM_LINK_MINUTES = 14;

/** A one-time Telegram link code: 22 base64url characters (16 random bytes). */
export function telegramLinkCode(bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The saved home: a point and its label. */
export interface HomeDoc {
  p: [number, number];
  label: string;
}
export interface UserDoc {
  profile: Profile | Record<string, unknown>;
  plan: Plan | null;
  home: HomeDoc | null;
}

/** The users/{uid} document body (without updatedAt): only the synced fields, no undefined values. */
export function userDocData({ profile, plan, home }: { profile?: unknown; plan?: unknown; home?: { p?: unknown; label?: unknown } | null; [extra: string]: unknown } = {}): UserDoc {
  return {
    profile: profile && typeof profile === "object" ? (plain(profile) as Profile) : {},
    plan: plan && typeof plan === "object" ? (plain(plan) as Plan) : null,
    home: home && Array.isArray(home.p) && home.p.length === 2 ? { p: home.p.map(Number) as [number, number], label: String(home.label || "").slice(0, 200) } : null,
  };
}

export interface ChatDoc<M = unknown, V = unknown> {
  messages: M[];
  view: V[];
  session: string;
  /** The Singapore day (YYYY-MM-DD) of the chat's last message, so a new day starts a new chat. */
  day?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The coach chat as one JSON string for users/{uid}/coach/chat, kept under maxChars by dropping
 * the oldest turns (messages restart at a user message, like the coach itself does).
 */
export function chatDocData<M extends { role?: string }, V>({ messages = [], view = [], session = "", day }: Partial<ChatDoc<M, V>> = {}, maxChars = 800000): string {
  let m = messages.slice(), v = view.slice();
  const d = day && DAY.test(day) ? { day } : {};
  for (;;) {
    const data = JSON.stringify({ messages: m, view: v, session, ...d });
    if (data.length <= maxChars || (!m.length && !v.length)) return data.length <= maxChars ? data : JSON.stringify({ messages: [], view: [], session, ...d });
    m = m.slice(Math.ceil(m.length / 4));
    while (m.length && m[0].role !== "user") m.shift();
    v = v.slice(Math.ceil(v.length / 4));
  }
}

/** Read a chat document's string back; bad or missing data gives empty lists. */
export function parseChatDoc(data: string): ChatDoc<any, any> {
  try {
    const j = JSON.parse(data);
    const out: ChatDoc<any, any> = { messages: Array.isArray(j.messages) ? j.messages : [], view: Array.isArray(j.view) ? j.view : [], session: typeof j.session === "string" ? j.session : "" };
    if (typeof j.day === "string" && DAY.test(j.day)) out.day = j.day;
    return out;
  } catch {
    return { messages: [], view: [], session: "" };
  }
}
