// Past AI Coach conversations, kept in the signed-in athlete's account: users/{uid}/chats/{slot}.
// There are 20 slots, h00 to h19 (the database rules allow no others); when they're all used, the
// oldest conversation makes room. The current conversation stays in users/{uid}/coach/chat as
// before; a conversation moves here when a new one starts (New chat, or the first message on a new
// day), and moves back when it's reopened.
import { useSyncExternalStore } from "react";
import { getAppState } from "../../app/store.ts";
import { CFG } from "../../config.ts";
import * as L from "../../lib/index.ts";
import type { ChatMessage } from "../../lib/index.ts";
import { loadFirebase } from "../../services/firebase/firebase.ts";
import { sgDay } from "./races.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";

export const MAX_CHATS = 20;
export const MAX_TITLE = 80;
/** Characters of conversation kept per past chat (oldest turns are dropped to fit). */
export const MAX_CHAT_CHARS = 300_000;
const SLOTS = Array.from({ length: MAX_CHATS }, (_, i) => `h${String(i).padStart(2, "0")}`);

export interface PastChat {
  slot: string;
  session: string;
  title: string;
  /** Singapore day of its last message. */
  day: string;
  /** When it was put away (ms), for "oldest first" when the slots are full. */
  updatedAt: number;
}
/** A conversation as the coach keeps it. */
export interface ChatSnapshot {
  messages: ChatMessage[];
  view: { type: string; text?: string }[];
  session: string;
  day?: string;
}
interface State { uid: string | null; list: PastChat[]; loading: boolean; loaded: boolean; error: string | null; busy: string | null }

let state: State = { uid: null, list: [], loading: false, loaded: false, error: null, busy: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const l of [...listeners]) l(); };
export const subscribeChats = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getChats = () => state;
export function useChatHistory(): State { return useSyncExternalStore(subscribeChats, getChats, getChats); }

const fb = (): Promise<FirebaseHandles> => loadFirebase(CFG.FIREBASE_EMULATORS);
const col = (h: FirebaseHandles, uid: string) => h.F.collection(h.db, "users", uid, "chats");
const errText = (err: unknown) => {
  const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
  return code === "permission-denied" ? "Your account refused this. Sign out and in, then try again." : code === "unavailable" ? "You seem to be offline. Try again when you're connected." : "Couldn't reach your account. Try again.";
};
const ms = (v: unknown): number => (v && typeof v === "object" && "toMillis" in v ? (v as { toMillis(): number }).toMillis() : 0);
const newest = (a: PastChat, b: PastChat) => b.updatedAt - a.updatedAt || b.day.localeCompare(a.day);

/** A chat's title: its first message (an app check is named as one), cleaned and cut to fit. */
export function chatTitle(view: ChatSnapshot["view"]): string {
  const first = view.find((v) => (v.type === "user" || v.type === "auto" || v.type === "live") && v.text);
  const text = !first ? "Conversation" : first.type === "user" ? String(first.text) : `${first.type === "auto" ? "Workout check" : "Live alert"}: ${first.text}`;
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean || "Conversation";
}

/** Worth keeping: it has at least one message from the athlete or the app. */
export const hasConversation = (c: Pick<ChatSnapshot, "view">) => c.view.some((v) => v.type === "user" || v.type === "auto" || v.type === "live");

/**
 * Where a conversation goes: its own slot if it's been put away before, else a free slot, else
 * the oldest one (which it replaces).
 */
export function slotFor(list: readonly PastChat[], session: string): string {
  const own = list.find((c) => c.session === session);
  if (own) return own.slot;
  const used = new Set(list.map((c) => c.slot));
  const free = SLOTS.find((s) => !used.has(s));
  if (free) return free;
  return [...list].sort((a, b) => a.updatedAt - b.updatedAt)[0].slot;
}

/** Load the list for this account (or clear it when signed out). */
export async function syncChatHistory(uid: string | null): Promise<void> {
  if (uid === state.uid && (state.loaded || state.loading)) return;
  set({ uid, list: [], loaded: false, error: null, loading: !!uid });
  if (!uid) return;
  try {
    const h = await fb();
    const snap = await h.F.getDocs(col(h, uid));
    if (state.uid !== uid) return;
    const list: PastChat[] = [];
    snap.forEach((d) => {
      const x = d.data() as Record<string, unknown>;
      list.push({ slot: d.id, session: String(x.session || ""), title: String(x.title || "Conversation"), day: String(x.day || ""), updatedAt: ms(x.updatedAt) });
    });
    set({ list: list.sort(newest), loading: false, loaded: true });
  } catch (err) {
    if (state.uid === uid) set({ loading: false, error: errText(err) });
  }
}

/** Put a conversation away in the account. Does nothing signed out or for an empty chat. */
export async function archiveChat(c: ChatSnapshot): Promise<boolean> {
  const uid = getAppState().user?.uid;
  if (!uid || !hasConversation(c)) return false;
  try {
    if (state.uid !== uid || !state.loaded) await syncChatHistory(uid);
    const h = await fb();
    const slot = slotFor(state.list, c.session);
    const day = c.day && /^\d{4}-\d{2}-\d{2}$/.test(c.day) ? c.day : sgDay();
    const title = chatTitle(c.view).slice(0, MAX_TITLE);
    const data = L.chatDocData({ messages: L.stripImages(c.messages), view: c.view, session: c.session, day }, MAX_CHAT_CHARS);
    await h.F.setDoc(h.F.doc(col(h, uid), slot), { session: c.session.slice(0, 64), title, data, day, updatedAt: h.F.serverTimestamp() });
    if (state.uid === uid) {
      const entry: PastChat = { slot, session: c.session, title, day, updatedAt: Date.now() };
      set({ list: [entry, ...state.list.filter((x) => x.slot !== slot)].sort(newest), error: null });
    }
    return true;
  } catch (err) {
    if (state.uid === uid) set({ error: errText(err) });
    return false;
  }
}

/** Read a past conversation back. */
export async function loadChat(slot: string): Promise<ChatSnapshot | null> {
  const uid = state.uid;
  if (!uid) return null;
  set({ busy: slot, error: null });
  try {
    const h = await fb();
    const d = await h.F.getDoc(h.F.doc(col(h, uid), slot));
    if (!d.exists()) { set({ busy: null, list: state.list.filter((x) => x.slot !== slot) }); return null; }
    const x = d.data() as { data?: string; session?: string; day?: string };
    const c = L.parseChatDoc(String(x.data || ""));
    set({ busy: null });
    return { messages: c.messages, view: c.view, session: c.session || String(x.session || ""), day: c.day || x.day };
  } catch (err) {
    set({ busy: null, error: errText(err) });
    return null;
  }
}

/** Remove a past conversation for good. */
export async function deleteChat(slot: string): Promise<boolean> {
  const uid = state.uid;
  if (!uid) return false;
  set({ busy: slot, error: null });
  try {
    const h = await fb();
    await h.F.deleteDoc(h.F.doc(col(h, uid), slot));
    set({ busy: null, list: state.list.filter((x) => x.slot !== slot) });
    return true;
  } catch (err) {
    set({ busy: null, error: errText(err) });
    return false;
  }
}
