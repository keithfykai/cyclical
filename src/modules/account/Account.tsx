// Account module: port of account.js (Firebase Auth + Firestore sync, Telegram link) plus app.js's
// initAccount wiring. Owns slots topbar.account and account.dialog, and registers "account".
// The logic lives in accountEngine.ts.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { InSlot } from "../../app/slots.tsx";
import { openView } from "../../app/views.ts";
import { registerService } from "../../app/store.ts";
import * as L from "../../lib/index.ts";
import { AccountEngine, getAccountEngine } from "./accountEngine.ts";
import { GarminKeyCard } from "../training/GarminKeyCard.tsx";
import { IntervalsCard } from "../training/IntervalsCard.tsx";
import { HomeField } from "../conditions/HomeField.tsx";

function useAccountEngine(): AccountEngine {
  const engine = getAccountEngine();
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  return engine;
}

export function Account() {
  const engine = useAccountEngine();
  const dlgRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const e = getAccountEngine();
    e.dialog = {
      isOpen: () => !!dlgRef.current?.open,
      show: () => {
        const dlg = dlgRef.current;
        if (!dlg) return;
        if (!dlg.open) dlg.showModal();
        // Focus after React has rendered the dialog's new content.
        setTimeout(() => {
          const first = dlg.querySelector<HTMLElement>(e.user ? "[data-act=signout]" : e.email ? "#authPassword" : "#authEmail");
          first?.focus();
        }, 0);
      },
      close: () => dlgRef.current?.close(),
    };
    e.start();
    const unregister = registerService("account", e.service());
    const onVisibility = () => { if (document.hidden) void e.flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unregister();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const u = engine.user;
  return (
    <>
      <InSlot name="topbar.account">
        <button
          type="button" id="accountBtn" aria-haspopup="dialog"
          className={u ? "account-btn signed-in" : "account-btn"}
          aria-label={u ? `Account: ${u.email || u.displayName || "signed in"}` : "Sign in"}
          title={u ? u.email || "" : ""}
          onClick={() => (u ? openView("profile") : engine.openDialog())}
        >
          {u ? (u.photoURL ? <img src={u.photoURL} alt="" referrerPolicy="no-referrer" /> : <span className="avatar" aria-hidden="true">{engine.initial()}</span>) : "Sign in"}
        </button>
      </InSlot>
      {/* Profile › Personal details and account; Profile › Connected apps. */}
      <InSlot name="profile.account"><AccountCard engine={engine} /></InSlot>
      <InSlot name="profile.connections"><Connections engine={engine} /></InSlot>
      <InSlot name="account.dialog">
        <dialog
          className="auth-dialog" id="authDialog" aria-labelledby="authTitle" ref={dlgRef}
          onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} // a click on the backdrop
        >
          <button type="button" className="icon-btn auth-close" id="authClose" aria-label="Close" onClick={() => dlgRef.current?.close()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          <div id="authBody"><AuthBody engine={engine} /></div>

        </dialog>
      </InSlot>
    </>
  );
}

function Note({ engine }: { engine: AccountEngine }) {
  const n = engine.notice;
  return n ? <p className={`auth-note${n.error ? " error" : ""}`} role={n.error ? "alert" : "status"}>{n.text}</p> : null;
}

function AuthBody({ engine }: { engine: AccountEngine }) {
  const pwRef = useRef<HTMLInputElement>(null);
  const { busy, user, fb } = engine;

  if (engine.loadError) {
    return (
      <>
        <h2 id="authTitle">Sign in</h2>
        <p className="auth-note error" role="alert">Sign-in isn’t available right now: the sign-in service didn’t load. Check your connection and reload the page.</p>
      </>
    );
  }
  if (!fb) {
    return <><h2 id="authTitle">Sign in</h2><p className="hint">Loading…</p></>;
  }
  if (user) {
    // Signed in: the account lives on the Profile page now.
    return (
      <>
        <h2 id="authTitle">You’re signed in</h2>
        <p className="hint">Your details, preferences, race, gear and connected apps are on your Profile page.</p>
        <button type="button" className="primary" data-act="signout" onClick={() => { engine.closeDialog?.(); openView("profile"); }}>Open my profile</button>
      </>
    );
  }
  const up = engine.mode === "signup";
  return (
    <>
      <h2 id="authTitle">{up ? "Create your account" : "Sign in"}</h2>
      <p className="hint">Save your coach profile, training plan, coach chat and home, and pick them up on any device.</p>
      <button type="button" className="google-btn" data-act="google" disabled={busy} onClick={() => { if (!busy) void engine.signInGoogle(); }}>
        <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
        Continue with Google
      </button>
      <div className="auth-or"><span>or</span></div>
      <form
        id="authForm" className="auth-form" noValidate
        onSubmit={(e) => { e.preventDefault(); void engine.submitEmail(engine.email.trim(), pwRef.current?.value || ""); }}
      >
        <label htmlFor="authEmail">Email</label>
        <input id="authEmail" type="email" autoComplete="email" required value={engine.email} onChange={(e) => engine.setEmail(e.target.value)} />
        <label htmlFor="authPassword">Password</label>
        <input id="authPassword" key={engine.formKey} ref={pwRef} type="password" minLength={6} autoComplete={up ? "new-password" : "current-password"} required />
        {up ? <p className="hint small">At least 6 characters.</p> : null}
        <button type="submit" className="primary" disabled={busy}>{busy ? "Please wait…" : up ? "Create account" : "Sign in"}</button>
      </form>
      <Note engine={engine} />
      <div className="auth-links">
        {up ? null : <button type="button" className="link-btn" data-act="forgot" onClick={() => { if (!busy) void engine.resetPassword(engine.email.trim()); }}>Forgot password?</button>}
        <span>{up ? "Already have an account?" : "New here?"} <button type="button" className="link-btn" data-act="toggle" onClick={() => { if (busy) return; engine.toggleMode(); document.getElementById("authEmail")?.focus(); }}>{up ? "Sign in" : "Create an account"}</button></span>
      </div>
    </>
  );
}

function TelegramSection({ engine }: { engine: AccountEngine }) {
  if (!engine.hasTelegram) return null;
  const { telegram, tgLink, busy } = engine;
  let inner;
  if (telegram && telegram.chat_id) {
    inner = (
      <>
        <p className="hint">Connected{telegram.username ? ` as @${telegram.username}` : ""}. Your session arrives every morning at about 5:30. Send /today or /tomorrow to the bot any time.</p>
        <button type="button" className="link-btn" data-act="tg-disconnect" disabled={busy} onClick={() => { if (!busy) void engine.disconnectTelegram(); }}>Disconnect Telegram</button>
      </>
    );
  } else if (tgLink) {
    inner = (
      <>
        <p className="hint">Open the bot and tap <b>Start</b>. The link works once and expires in {L.TELEGRAM_LINK_MINUTES} minutes.</p>
        <a className="tg-btn" href={tgLink.url} target="_blank" rel="noopener">Open Telegram</a>
        <p className="hint small" role="status">Waiting for Telegram…</p>
      </>
    );
  } else {
    inner = (
      <>
        <p className="hint">Get the day's session from your plan in Telegram every morning at about 5:30.</p>
        <button type="button" className="secondary" data-act="tg-connect" disabled={busy} onClick={() => { if (!busy) void engine.connectTelegram(); }}>Connect Telegram</button>
      </>
    );
  }
  return <div className="auth-telegram"><h3>Morning messages</h3>{inner}</div>;
}

/** Profile › Personal details and account: who's signed in, sync, home, sign out (or sign in). */
function AccountCard({ engine }: { engine: AccountEngine }) {
  const { user, busy } = engine;
  if (!user) {
    return (
      <div className="pf-account signed-out">
        <p><b>Sign in</b> to save your profile, plan and coach chat to your account, use the AI Coach, and connect your devices.</p>
        <button type="button" className="primary" onClick={() => engine.openDialog()}>Sign in or create an account</button>
      </div>
    );
  }
  return (
    <div className="pf-account">
      <div className="auth-user">
        {user.photoURL ? <img className="avatar big" src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : <span className="avatar big" aria-hidden="true">{engine.initial()}</span>}
        <div>
          <strong>{user.displayName || user.email || "Signed in"}</strong>
          {user.displayName && user.email ? <span>{user.email}</span> : null}
          <span className={engine.syncError ? "auth-status error" : "auth-status"}>{engine.statusText()}</span>
        </div>
        <button type="button" className="secondary small-btn pf-signout" disabled={busy} onClick={() => { if (!busy) void engine.signOut(); }}>Sign out</button>
      </div>
      <Note engine={engine} />
      <HomeField />
    </div>
  );
}

/** Profile › Connected apps and devices. */
function Connections({ engine }: { engine: AccountEngine }) {
  const uid = engine.user?.uid;
  useEffect(() => { if (uid) void engine.refreshTelegram(); }, [uid, engine]);
  if (!engine.user) return <p className="hint">Sign in to connect Garmin, Intervals.icu and Telegram.</p>;
  return (
    <div className="pf-apps">
      <div className="pf-app"><GarminKeyCard /></div>
      <div className="pf-app"><IntervalsCard /></div>
      <div className="pf-app"><TelegramSection engine={engine} /></div>
    </div>
  );
}
