// Accounts: Firebase Auth (email and password, or Google) and Firestore sync of the athlete's data.
// Port of account.js plus app.js's initAccount wiring (lines 1794-1818). The SDK is loaded on
// demand (src/services/firebase), so the rest of the app works without it.
//
// Firestore layout (see firestore.rules), unchanged:
//   users/{uid}             { profile, plan, home, updatedAt }   coach profile, latest plan, home
//   users/{uid}/coach/chat  { data, updatedAt }                  the coach conversation as JSON
//   users/{uid}.telegram    { chat_id, username, linkedAt }      set by the coach Worker when linked
//   users/{uid}/telegram/link { code, expiresAt, updatedAt }     one-time code for the bot's /start
//
// First sign-in with nothing in the cloud: this browser's data is uploaded. After that the cloud
// copy wins and is applied here. Signing out clears the synced data from this browser.
// One exception: a training plan cleared here stays cleared, even if the account hadn't finished
// (or had failed) syncing at the time. See planCleared().
import type { User } from "firebase/auth";
import * as L from "../../lib/index.ts";
import { CFG } from "../../config.ts";
import { getAppState, getService, setAppState } from "../../app/store.ts";
import { openView } from "../../app/views.ts";
import { STORAGE_KEYS, readJson, readStorage, writeStorage } from "../../shared/storage.ts";
import { todaySG } from "../coach/appContext.ts";
import type { AccountService, CoachState, Place, ServiceName } from "../../app/types.ts";
import { loadFirebase } from "../../services/firebase/firebase.ts";
import type { FirebaseHandles } from "../../services/firebase/firebase.ts";

const DEBOUNCE_MS = 1500;

export interface Notice { text: string; error: boolean }
export interface TelegramLink { chat_id?: number | string; username?: string; [extra: string]: unknown }
/** What gets synced (app.js initAccount getData()). */
export interface SyncData {
  profile: CoachState["profile"];
  plan: CoachState["plan"];
  home: Place | null;
  chat: { messages: CoachState["messages"]; view: CoachState["view"]; session: string };
}

/** A plan cleared here that the account hasn't saved yet. */
interface Cleared { at: number; /** The weekly plans (missing in older saves: true). */ plan?: boolean; /** The race, its goal and the season plan. */ race?: boolean }
interface PendingClear extends Cleared { uid: string }

const errCode = (err: unknown): string | undefined =>
  err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : undefined;
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A Firestore timestamp as Unix ms (0 when missing). */
const millis = (t: unknown): number =>
  t && typeof t === "object" && "toMillis" in t ? (t as { toMillis(): number }).toMillis() : 0;

/** Wait (briefly) for a module's service to register: the account may load before it. */
async function waitForService(name: ServiceName, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!getService(name) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
}

/** The dialog element's controls, provided by the component. */
export interface DialogHandle {
  isOpen(): boolean;
  show(): void;
  close(): void;
}

export class AccountEngine {
  fb: FirebaseHandles | null = null;
  loadError: string | null = null;
  user: User | null = null;
  /** The first sync after sign-in has finished. */
  ready = false;
  mode: "signin" | "signup" = "signin";
  busy = false;
  notice: Notice | null = null;
  /** The email box (kept when the form re-renders, e.g. after a wrong password). */
  email = "";
  lastSync: Date | null = null;
  syncError: string | null = null;
  telegram: TelegramLink | null = null;
  /** While a link code is waiting to be used. */
  tgLink: { url: string; expires: number } | null = null;
  /** Bumped whenever the original rebuilt the dialog (clears the password box). */
  formKey = 0;
  version = 0;
  dialog: DialogHandle | null = null;

  private readonly emulators: boolean;
  private readonly telegramBot: string;
  private signingOut = false;
  /** Firebase has said whether someone is signed in (it takes a moment after the page opens). */
  private authKnown = false;
  /** When the plan was cleared before `authKnown`: whose plan it was isn't known yet. */
  private clearedBeforeAuth: Cleared | null = null;
  private readonly dirty = new Set<"user" | "chat">();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tgPoll: ReturnType<typeof setInterval> | undefined;
  private started = false;
  private listeners = new Set<() => void>();

  constructor(opts: { emulators?: boolean; telegramBot?: string } = {}) {
    this.emulators = opts.emulators ?? CFG.FIREBASE_EMULATORS;
    this.telegramBot = opts.telegramBot ?? CFG.TELEGRAM_BOT;
  }

  get hasTelegram(): boolean { return !!this.telegramBot; }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };
  getVersion = (): number => this.version;
  private bump(): void {
    this.version++;
    for (const l of [...this.listeners]) l();
  }
  private dialogOpen(): boolean { return !!this.dialog && this.dialog.isOpen(); }
  /** The account is on screen: the sign-in dialog, or the Profile page. */
  private accountShown(): boolean { return this.dialogOpen() || getAppState().view === "profile"; }
  /** account.js renderDialog(): rebuilds the form. */
  private renderDialog(): void { this.formKey++; this.bump(); }
  private renderAll(): void {
    setAppState({
      user: this.user ? { uid: this.user.uid, email: this.user.email, displayName: this.user.displayName, photoURL: this.user.photoURL } : null,
      accountReady: !!this.user && this.ready,
    });
    if (this.dialogOpen()) this.renderDialog(); else this.bump();
  }

  // ---------- Firebase ----------
  start(): void {
    if (this.started) return;
    this.started = true;
    void this.load();
  }
  private async load(): Promise<void> {
    try {
      const fb = await loadFirebase(this.emulators);
      this.fb = fb;
      fb.A.onAuthStateChanged(fb.auth, (u) => { void this.onUser(u); });
      this.bump();
    } catch (err) {
      this.loadError = errMessage(err);
      this.bump();
    }
  }

  private userRef() { const fb = this.fb as FirebaseHandles; return fb.F.doc(fb.db, "users", (this.user as User).uid); }
  private chatRef() { const fb = this.fb as FirebaseHandles; return fb.F.doc(fb.db, "users", (this.user as User).uid, "coach", "chat"); }
  private linkRef() { const fb = this.fb as FirebaseHandles; return fb.F.doc(fb.db, "users", (this.user as User).uid, "telegram", "link"); }

  private async onUser(u: User | null): Promise<void> {
    this.user = u;
    this.authKnown = true;
    if (u && this.clearedBeforeAuth) this.setPendingClear({ ...this.clearedBeforeAuth, uid: u.uid });
    this.clearedBeforeAuth = null;
    this.ready = false;
    clearTimeout(this.timer);
    this.dirty.clear();
    this.telegram = null; this.tgLink = null; clearInterval(this.tgPoll);
    if (!u) {
      if (this.signingOut) { this.clearData(); this.setPendingClear(null); this.signingOut = false; }
      // Signed out some other way (another tab, a revoked or expired sign-in): this browser still
      // holds an account's coach data, so clear it here too. It's safe in the account.
      else if (readStorage(STORAGE_KEYS.coachOwner)) { await waitForService("coach", 2000); this.clearData(); }
      writeStorage(STORAGE_KEYS.coachOwner, null);
      this.lastSync = null; this.syncError = null;
      this.renderAll();
      return;
    }
    this.renderAll();
    const F = (this.fb as FirebaseHandles).F;
    try {
      const [us, cs] = await Promise.all([F.getDoc(this.userRef()), F.getDoc(this.chatRef())]);
      if (this.user !== u) return; // signed out or switched meanwhile
      await waitForService("coach");
      // Coach data another account left in this browser is never adopted by this one.
      const owner = readStorage(STORAGE_KEYS.coachOwner);
      if (owner && owner !== u.uid) this.clearData();
      writeStorage(STORAGE_KEYS.coachOwner, u.uid);
      if (!us.exists() && !cs.exists()) {
        await this.write(["user", "chat"]); // first sign-in: keep what this browser already has
      } else {
        const d = (us.exists() ? us.data() : {}) as { profile?: CoachState["profile"]; plan?: CoachState["plan"]; home?: { p?: unknown; label?: string } | null; telegram?: TelegramLink; updatedAt?: unknown };
        this.telegram = d.telegram || null;
        const chat = cs.exists() ? L.parseChatDoc((cs.data() as { data: string }).data) : { messages: [], view: [], session: "" };
        await waitForService("conditions", 2000);
        // Read after the waits above, so a clear made meanwhile counts too.
        const cleared = this.pendingClear();
        const newer = !!cleared && cleared.at > millis(d.updatedAt);
        const dropPlan = newer && cleared.plan !== false && L.planWeeks(d.plan).length > 0;
        const dropRace = newer && !!cleared.race && (L.hasRace(d.profile) || !!d.plan?.season);
        if (cleared && !dropPlan && !dropRace) this.setPendingClear(null); // already gone, or the account has something newer
        const plan = dropPlan || dropRace ? L.composePlan(dropPlan ? [] : L.planWeeks(d.plan), dropRace ? null : d.plan?.season, todaySG()) : d.plan;
        // The race link from the account is shown as a link: only https.
        const profile = d.profile && typeof d.profile.race_url === "string" && !/^https:\/\//i.test(d.profile.race_url) ? { ...d.profile, race_url: undefined } : d.profile;
        this.applyData({ profile: dropRace ? L.withoutRace(profile) : profile, plan, home: d.home, chat });
        if (dropPlan || dropRace) this.dirty.add("user");
      }
      this.ready = true;
      this.lastSync = new Date();
      this.syncError = null;
      await this.flush(); // only writes when a cleared plan has to be removed from the account
    } catch (err) {
      this.syncError = errCode(err) === "permission-denied" ? "The database refused access." : errMessage(err);
    }
    this.renderAll();
  }

  // ---------- What syncs: the coach (profile, plan, chat) and home ----------
  getData(): SyncData {
    const coach = getService("coach");
    const c = coach ? coach.getState() : { profile: null, plan: null, messages: [], view: [], session: "" };
    return { profile: c.profile, plan: c.plan, home: getAppState().home, chat: { messages: c.messages, view: c.view, session: c.session, ...(c.day ? { day: c.day } : {}) } };
  }
  /** Apply the cloud copy here, without reporting it back as a local change. */
  applyData({ profile, plan, home, chat }: { profile?: CoachState["profile"]; plan?: CoachState["plan"]; home?: { p?: unknown; label?: string } | null; chat?: Partial<CoachState> }): void {
    const conditions = getService("conditions");
    if (home && Array.isArray(home.p)) conditions?.setHome(home.p as [number, number], home.label, { remote: true });
    else conditions?.setHome(null, undefined, { remote: true });
    getService("coach")?.setState({ profile: profile ?? null, plan: plan ?? null, ...(chat || {}) }, { remote: true });
  }
  clearData(): void {
    getService("conditions")?.setHome(null, undefined, { remote: true });
    getService("coach")?.reset();
  }

  private async write(kinds: ("user" | "chat")[]): Promise<void> {
    const { F } = this.fb as FirebaseHandles;
    const d = this.getData();
    const cleared = this.pendingClear();
    const jobs: Promise<void>[] = [];
    if (kinds.includes("user")) jobs.push(F.setDoc(this.userRef(), { ...L.userDocData({ profile: d.profile, plan: d.plan, home: d.home }), updatedAt: F.serverTimestamp() }, { mergeFields: [...L.USER_DOC_FIELDS] }));
    if (kinds.includes("chat")) jobs.push(F.setDoc(this.chatRef(), { data: L.chatDocData(d.chat as { messages: { role?: string }[]; view: unknown[]; session: string }), updatedAt: F.serverTimestamp() }));
    await Promise.all(jobs);
    // The account now has what was here, unless the plan was cleared again during the write.
    if (cleared && kinds.includes("user") && this.pendingClear()?.at === cleared.at) this.setPendingClear(null);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.user || !this.ready || !this.dirty.size) return;
    const kinds = [...this.dirty];
    this.dirty.clear();
    try {
      await this.write(kinds);
      this.lastSync = new Date();
      this.syncError = null;
    } catch (err) {
      kinds.forEach((k) => this.dirty.add(k));
      this.syncError = errMessage(err);
    }
    this.bump();
  }

  /** Bring in what another device saved since this page synced. Unsaved local changes go up first. */
  async refresh(): Promise<boolean> {
    const u = this.user;
    if (!u || !this.ready) return false;
    if (this.dirty.size) { await this.flush(); return !this.syncError; }
    const F = (this.fb as FirebaseHandles).F;
    try {
      const [us, cs] = await Promise.all([F.getDoc(this.userRef()), F.getDoc(this.chatRef())]);
      if (this.user !== u) return false;
      if (this.dirty.size || !us.exists()) return true; // something changed here meanwhile: keep it
      const d = us.data() as { profile?: CoachState["profile"]; plan?: CoachState["plan"]; home?: { p?: unknown; label?: string } | null };
      const chat = cs.exists() ? L.parseChatDoc((cs.data() as { data: string }).data) : { messages: [], view: [], session: "" };
      this.applyData({ profile: d.profile, plan: d.plan, home: d.home, chat });
      return true;
    } catch {
      return false;
    }
  }

  /** Called when synced data changes locally: "coach" or "home". */
  changed(kind: "coach" | "home"): void {
    if (!this.user || !this.ready) return;
    this.dirty.add("user");
    if (kind === "coach") this.dirty.add("chat");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, DEBOUNCE_MS);
    this.bump();
  }

  // ---------- A cleared training plan ----------
  planCleared({ plan = true, race = false }: { plan?: boolean; race?: boolean } = {}): void {
    const was = this.user ? this.pendingClear() : this.clearedBeforeAuth; // two clears in a row add up
    const now: Cleared = { at: Date.now(), plan: plan || (!!was && was.plan !== false), race: race || !!was?.race };
    if (this.user) this.setPendingClear({ ...now, uid: this.user.uid });
    else if (!this.authKnown) this.clearedBeforeAuth = now;
  }
  /** The signed-in user's unsaved clear. Another account's is ignored. */
  private pendingClear(): PendingClear | null {
    const c = readJson<PendingClear>(STORAGE_KEYS.planCleared);
    return c && typeof c.at === "number" && this.user && c.uid === this.user.uid ? c : null;
  }
  private setPendingClear(c: PendingClear | null): void {
    writeStorage(STORAGE_KEYS.planCleared, c ? JSON.stringify(c) : null);
  }

  // ---------- Actions ----------
  private async run(fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.notice = null; this.renderDialog();
    try {
      await fn();
    } catch (err) {
      const text = L.authErrorMessage(errCode(err));
      if (text) this.notice = { text, error: true };
    }
    this.busy = false;
    this.renderDialog();
  }

  signInGoogle(): Promise<void> {
    return this.run(async () => {
      const { A, auth } = this.fb as FirebaseHandles;
      const provider = new A.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await A.signInWithPopup(auth, provider);
      this.dialog?.close();
    });
  }

  submitEmail(email: string, password: string): Promise<void> | void {
    if (this.busy || !this.fb) return;
    this.email = email;
    if (!email || !password) { this.notice = { text: "Enter your email and password.", error: true }; this.renderDialog(); return; }
    return this.run(async () => {
      const { A, auth } = this.fb as FirebaseHandles;
      if (this.mode === "signup") await A.createUserWithEmailAndPassword(auth, email, password);
      else await A.signInWithEmailAndPassword(auth, email, password);
      this.dialog?.close();
    });
  }

  resetPassword(email: string): Promise<void> {
    return this.run(async () => {
      if (!email) { this.notice = { text: "Type your email above first, then tap Forgot password.", error: true }; return; }
      const { A, auth } = this.fb as FirebaseHandles;
      await A.sendPasswordResetEmail(auth, email);
      this.notice = { text: `If there’s an account for ${email}, a link to reset the password is on its way.`, error: false };
    });
  }

  setEmail(email: string): void {
    this.email = email;
    this.bump();
  }

  toggleMode(): void {
    this.mode = this.mode === "signup" ? "signin" : "signup";
    this.notice = null;
    this.renderDialog();
  }

  // Telegram: write a one-time code, then show a link that opens the bot with /start <uid>_<code>.
  // The bot checks the code and saves the chat on users/{uid}; we poll for that while the dialog is open.
  connectTelegram(): Promise<void> {
    return this.run(async () => {
      const { F } = this.fb as FirebaseHandles;
      const code = L.telegramLinkCode();
      const expires = Date.now() + L.TELEGRAM_LINK_MINUTES * 60 * 1000;
      try {
        await F.setDoc(this.linkRef(), { code, expiresAt: F.Timestamp.fromMillis(expires), updatedAt: F.serverTimestamp() });
      } catch (err) {
        this.notice = { text: `Couldn’t start linking Telegram: ${errCode(err) === "permission-denied" ? "check that this device’s clock is right" : errMessage(err)}.`, error: true };
        return;
      }
      this.tgLink = { url: `https://t.me/${encodeURIComponent(this.telegramBot)}?start=${(this.user as User).uid}_${code}`, expires };
      clearInterval(this.tgPoll);
      this.tgPoll = setInterval(() => { void this.checkTelegram(); }, 3000);
    });
  }

  private async checkTelegram(): Promise<void> {
    if (!this.user || !this.tgLink || !this.accountShown() || Date.now() > this.tgLink.expires) {
      clearInterval(this.tgPoll);
      if (this.tgLink && Date.now() > this.tgLink.expires) { this.tgLink = null; this.renderDialog(); }
      return;
    }
    try {
      const us = await (this.fb as FirebaseHandles).F.getDoc(this.userRef());
      const t = us.exists() ? (us.data() as { telegram?: TelegramLink }).telegram : null;
      if (t && t.chat_id) {
        this.telegram = t; this.tgLink = null; clearInterval(this.tgPoll);
        this.notice = { text: "Telegram is connected. Your first message comes tomorrow at about 5:30.", error: false };
        this.renderDialog();
      }
    } catch { /* try again on the next tick */ }
  }

  disconnectTelegram(): Promise<void> {
    return this.run(async () => {
      const { F } = this.fb as FirebaseHandles;
      try {
        await F.updateDoc(this.userRef(), { telegram: F.deleteField(), updatedAt: F.serverTimestamp() });
      } catch (err) {
        this.notice = { text: `Couldn’t disconnect Telegram: ${errMessage(err)}`, error: true };
        return;
      }
      this.telegram = null;
      this.notice = { text: "Telegram is disconnected. No more morning messages.", error: false };
    });
  }

  signOut(): Promise<void> {
    return this.run(async () => {
      await this.flush();
      this.signingOut = true;
      const { A, auth } = this.fb as FirebaseHandles;
      await A.signOut(auth);
      this.dialog?.close();
    });
  }

  // ---------- UI helpers ----------
  initial(): string {
    const u = this.user;
    const name = (u && (u.displayName || u.email)) || "?";
    return name.trim()[0].toUpperCase();
  }

  statusText(): string {
    if (!this.user) return "";
    if (this.syncError) return `Not synced: ${this.syncError}`;
    if (!this.ready) return "Syncing…";
    if (this.dirty.size) return "Saving changes…";
    return this.lastSync ? `Synced ${this.lastSync.toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}` : "Synced";
  }

  // Reopening the dialog picks up a link made while it was closed, and resumes waiting for one.
  async refreshTelegram(): Promise<void> {
    if (!this.user || !this.ready || !this.telegramBot || !this.fb) return;
    if (this.tgLink && Date.now() < this.tgLink.expires) {
      clearInterval(this.tgPoll);
      this.tgPoll = setInterval(() => { void this.checkTelegram(); }, 3000);
    }
    try {
      const us = await this.fb.F.getDoc(this.userRef());
      const t = us.exists() ? (us.data() as { telegram?: TelegramLink }).telegram || null : null;
      if (!!(t && t.chat_id) !== !!(this.telegram && this.telegram.chat_id)) {
        this.telegram = t;
        if (t) { this.tgLink = null; clearInterval(this.tgPoll); }
        if (this.dialogOpen() && !this.busy) this.renderDialog();
      }
    } catch { /* keep what we have */ }
  }

  closeDialog(): void { this.dialog?.close(); }

  openDialog(): void {
    this.notice = null;
    void this.refreshTelegram();
    this.renderDialog();
    this.dialog?.show();
  }

  /** The signed-in user's Firebase ID token, or null when signed out. Never stored or logged. */
  async getIdToken(forceRefresh = false): Promise<string | null> {
    const u = this.user;
    if (!u) return null;
    return u.getIdToken(forceRefresh);
  }

  service(): AccountService {
    return {
      changed: (kind) => this.changed(kind),
      planCleared: (what) => this.planCleared(what),
      refresh: () => this.refresh(),
      // Signed in, "your account" is the Profile page; signed out, the sign-in dialog.
      open: () => (this.user ? openView("profile") : this.openDialog()),
      getIdToken: (forceRefresh) => this.getIdToken(forceRefresh),
    };
  }
}

let engine: AccountEngine | null = null;
/** The page's one account handler (shared by StrictMode's double effects). */
export function getAccountEngine(): AccountEngine {
  if (!engine) engine = new AccountEngine();
  return engine;
}
