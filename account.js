// Accounts: Firebase Auth (email and password, or Google) and Firestore sync of the athlete's data.
// The SDK is loaded on demand from Google's CDN, so the rest of the app works without it.
//
// Firestore layout (see firestore.rules):
//   users/{uid}             { profile, plan, home, updatedAt }   coach profile, latest plan, home
//   users/{uid}/coach/chat  { data, updatedAt }                  the coach conversation as JSON
//   users/{uid}.telegram    { chat_id, username, linkedAt }      set by the coach Worker when linked
//   users/{uid}/telegram/link { code, expiresAt, updatedAt }     one-time code for the bot's /start
//
// First sign-in with nothing in the cloud: this browser's data is uploaded. After that the cloud
// copy wins and is applied here. Signing out clears the synced data from this browser.
import * as L from "./lib.js";
import { firebaseConfig, emulatorConfig } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/12.19.0";
const DEBOUNCE_MS = 1500;

export function initAccount(opts) {
  const $ = (s) => document.querySelector(s);
  const esc = opts.escapeHtml;
  const btn = $("#accountBtn"), dlg = $("#authDialog"), body = $("#authBody");

  let fb = null;            // { auth, db, A: auth module, F: firestore module }
  let loadError = null;
  let user = null;
  let ready = false;        // the first sync after sign-in has finished
  let signingOut = false;
  let mode = "signin";      // or "signup"
  let busy = false;
  let notice = null;        // { text, error }
  let lastEmail = "";       // kept when the form re-renders, e.g. after a wrong password
  let lastSync = null, syncError = null;
  const dirty = new Set();  // "user" and/or "chat"
  let timer = 0;
  let telegram = null;      // the users/{uid}.telegram field once the bot has linked a chat
  let tgLink = null;        // { url, expires } while a link code is waiting to be used
  let tgPoll = 0;

  // ---------- Firebase ----------
  async function load() {
    try {
      const [appM, A, F] = await Promise.all([
        import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
      ]);
      const cfg = opts.emulators ? { ...firebaseConfig, projectId: emulatorConfig.projectId } : firebaseConfig;
      const app = appM.initializeApp(cfg);
      const auth = A.getAuth(app);
      const db = F.getFirestore(app);
      if (opts.emulators) {
        A.connectAuthEmulator(auth, emulatorConfig.auth, { disableWarnings: true });
        F.connectFirestoreEmulator(db, emulatorConfig.firestore.host, emulatorConfig.firestore.port);
      }
      fb = { auth, db, A, F };
      A.onAuthStateChanged(auth, onUser);
    } catch (err) {
      loadError = err.message;
      renderButton();
      if (dlg.open) renderDialog();
    }
  }

  const userRef = () => fb.F.doc(fb.db, "users", user.uid);
  const chatRef = () => fb.F.doc(fb.db, "users", user.uid, "coach", "chat");
  const linkRef = () => fb.F.doc(fb.db, "users", user.uid, "telegram", "link");

  async function onUser(u) {
    user = u;
    ready = false;
    clearTimeout(timer);
    dirty.clear();
    telegram = null; tgLink = null; clearInterval(tgPoll);
    if (!u) {
      if (signingOut) { opts.clearData(); signingOut = false; }
      lastSync = null; syncError = null;
      renderAll();
      return;
    }
    renderAll();
    try {
      const [us, cs] = await Promise.all([fb.F.getDoc(userRef()), fb.F.getDoc(chatRef())]);
      if (!us.exists() && !cs.exists()) {
        await write(["user", "chat"]); // first sign-in: keep what this browser already has
      } else {
        const d = us.exists() ? us.data() : {};
        telegram = d.telegram || null;
        const chat = cs.exists() ? L.parseChatDoc(cs.data().data) : { messages: [], view: [], session: "" };
        opts.applyData({ profile: d.profile, plan: d.plan, home: d.home, chat });
      }
      ready = true;
      lastSync = new Date();
      syncError = null;
    } catch (err) {
      syncError = err.code === "permission-denied" ? "The database refused access." : err.message;
    }
    renderAll();
  }

  async function write(kinds) {
    const d = opts.getData();
    const jobs = [];
    if (kinds.includes("user")) jobs.push(fb.F.setDoc(userRef(), { ...L.userDocData(d), updatedAt: fb.F.serverTimestamp() }, { mergeFields: L.USER_DOC_FIELDS }));
    if (kinds.includes("chat")) jobs.push(fb.F.setDoc(chatRef(), { data: L.chatDocData(d.chat), updatedAt: fb.F.serverTimestamp() }));
    await Promise.all(jobs);
  }

  async function flush() {
    clearTimeout(timer);
    if (!user || !ready || !dirty.size) return;
    const kinds = [...dirty];
    dirty.clear();
    try {
      await write(kinds);
      lastSync = new Date();
      syncError = null;
    } catch (err) {
      kinds.forEach((k) => dirty.add(k));
      syncError = err.message;
    }
    renderStatus();
  }

  /** Called by the app when synced data changes locally: "coach" or "home". */
  function changed(kind) {
    if (!user || !ready) return;
    dirty.add("user");
    if (kind === "coach") dirty.add("chat");
    clearTimeout(timer);
    timer = setTimeout(flush, DEBOUNCE_MS);
    renderStatus();
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  // ---------- Actions ----------
  async function run(fn) {
    if (busy) return;
    busy = true; notice = null; renderDialog();
    try {
      await fn();
    } catch (err) {
      const text = L.authErrorMessage(err.code);
      if (text) notice = { text, error: true };
    }
    busy = false;
    renderDialog();
  }

  const signInGoogle = () => run(async () => {
    const provider = new fb.A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await fb.A.signInWithPopup(fb.auth, provider);
    dlg.close();
  });

  const submitEmail = (email, password) => run(async () => {
    if (mode === "signup") await fb.A.createUserWithEmailAndPassword(fb.auth, email, password);
    else await fb.A.signInWithEmailAndPassword(fb.auth, email, password);
    dlg.close();
  });

  const resetPassword = (email) => run(async () => {
    if (!email) { notice = { text: "Type your email above first, then tap Forgot password.", error: true }; return; }
    await fb.A.sendPasswordResetEmail(fb.auth, email);
    notice = { text: `If there’s an account for ${email}, a link to reset the password is on its way.`, error: false };
  });

  // Telegram: write a one-time code, then show a link that opens the bot with /start <uid>_<code>.
  // The bot checks the code and saves the chat on users/{uid}; we poll for that while the dialog is open.
  const connectTelegram = () => run(async () => {
    const code = L.telegramLinkCode();
    const expires = Date.now() + L.TELEGRAM_LINK_MINUTES * 60 * 1000;
    try {
      await fb.F.setDoc(linkRef(), { code, expiresAt: fb.F.Timestamp.fromMillis(expires), updatedAt: fb.F.serverTimestamp() });
    } catch (err) {
      notice = { text: `Couldn’t start linking Telegram: ${err.code === "permission-denied" ? "check that this device’s clock is right" : err.message}.`, error: true };
      return;
    }
    tgLink = { url: `https://t.me/${encodeURIComponent(opts.telegramBot)}?start=${user.uid}_${code}`, expires };
    clearInterval(tgPoll);
    tgPoll = setInterval(checkTelegram, 3000);
  });

  async function checkTelegram() {
    if (!user || !tgLink || !dlg.open || Date.now() > tgLink.expires) {
      clearInterval(tgPoll);
      if (tgLink && Date.now() > tgLink.expires) { tgLink = null; if (dlg.open) renderDialog(); }
      return;
    }
    try {
      const us = await fb.F.getDoc(userRef());
      const t = us.exists() ? us.data().telegram : null;
      if (t && t.chat_id) {
        telegram = t; tgLink = null; clearInterval(tgPoll);
        notice = { text: "Telegram is connected. Your first message comes tomorrow at about 5:30.", error: false };
        renderDialog();
      }
    } catch { /* try again on the next tick */ }
  }

  const disconnectTelegram = () => run(async () => {
    try {
      await fb.F.updateDoc(userRef(), { telegram: fb.F.deleteField(), updatedAt: fb.F.serverTimestamp() });
    } catch (err) {
      notice = { text: `Couldn’t disconnect Telegram: ${err.message}`, error: true };
      return;
    }
    telegram = null;
    notice = { text: "Telegram is disconnected. No more morning messages.", error: false };
  });

  function telegramSection() {
    if (!opts.telegramBot) return "";
    let inner;
    if (telegram && telegram.chat_id) {
      inner = `<p class="hint">Connected${telegram.username ? ` as @${esc(telegram.username)}` : ""}. Your session arrives every morning at about 5:30. Send /today or /tomorrow to the bot any time.</p>` +
        `<button type="button" class="link-btn" data-act="tg-disconnect"${busy ? " disabled" : ""}>Disconnect Telegram</button>`;
    } else if (tgLink) {
      inner = `<p class="hint">Open the bot and tap <b>Start</b>. The link works once and expires in ${L.TELEGRAM_LINK_MINUTES} minutes.</p>` +
        `<a class="tg-btn" href="${esc(tgLink.url)}" target="_blank" rel="noopener">Open Telegram</a>` +
        `<p class="hint small" role="status">Waiting for Telegram…</p>`;
    } else {
      inner = `<p class="hint">Get the day's session from your plan in Telegram every morning at about 5:30.</p>` +
        `<button type="button" class="secondary" data-act="tg-connect"${busy ? " disabled" : ""}>Connect Telegram</button>`;
    }
    return `<div class="auth-telegram"><h3>Morning messages</h3>${inner}</div>`;
  }

  const signOutNow = () => run(async () => {
    await flush();
    signingOut = true;
    await fb.A.signOut(fb.auth);
    dlg.close();
  });

  // ---------- UI ----------
  function initial() {
    const name = (user && (user.displayName || user.email)) || "?";
    return name.trim()[0].toUpperCase();
  }

  function renderButton() {
    if (user) {
      btn.innerHTML = user.photoURL
        ? `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">`
        : `<span class="avatar" aria-hidden="true">${esc(initial())}</span>`;
      btn.classList.add("signed-in");
      btn.setAttribute("aria-label", `Account: ${user.email || user.displayName || "signed in"}`);
      btn.title = user.email || "";
    } else {
      btn.textContent = "Sign in";
      btn.classList.remove("signed-in");
      btn.setAttribute("aria-label", "Sign in");
      btn.title = "";
    }
  }

  function statusText() {
    if (!user) return "";
    if (syncError) return `Not synced: ${syncError}`;
    if (!ready) return "Syncing…";
    if (dirty.size) return "Saving changes…";
    return lastSync ? `Synced ${lastSync.toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}` : "Synced";
  }
  function renderStatus() {
    const el = document.getElementById("authStatus");
    if (el) { el.textContent = statusText(); el.classList.toggle("error", !!syncError); }
  }

  function renderDialog() {
    const note = notice ? `<p class="auth-note${notice.error ? " error" : ""}" role="${notice.error ? "alert" : "status"}">${esc(notice.text)}</p>` : "";
    if (loadError) {
      body.innerHTML = `<h2 id="authTitle">Sign in</h2><p class="auth-note error" role="alert">Sign-in isn’t available right now: the sign-in service didn’t load. Check your connection and reload the page.</p>`;
      return;
    }
    if (!fb) {
      body.innerHTML = `<h2 id="authTitle">Sign in</h2><p class="hint">Loading…</p>`;
      return;
    }
    if (user) {
      body.innerHTML =
        `<h2 id="authTitle">Your account</h2>` +
        `<div class="auth-user"><span class="avatar big" aria-hidden="true">${esc(initial())}</span>` +
        `<div><strong>${esc(user.displayName || user.email || "Signed in")}</strong>${user.displayName && user.email ? `<span>${esc(user.email)}</span>` : ""}` +
        `<span id="authStatus" class="auth-status">${esc(statusText())}</span></div></div>` +
        `<p class="hint">Your coach profile, training plan, coach chat and home are saved to your account and follow you to any device you sign in on.</p>` +
        telegramSection() +
        note +
        `<button type="button" class="secondary" data-act="signout"${busy ? " disabled" : ""}>Sign out</button>` +
        `<p class="hint small">Signing out removes this data from this browser. It stays in your account.</p>`;
      renderStatus();
      return;
    }
    const up = mode === "signup";
    body.innerHTML =
      `<h2 id="authTitle">${up ? "Create your account" : "Sign in"}</h2>` +
      `<p class="hint">Save your coach profile, training plan, coach chat and home, and pick them up on any device.</p>` +
      `<button type="button" class="google-btn" data-act="google"${busy ? " disabled" : ""}>` +
      `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>` +
      `Continue with Google</button>` +
      `<div class="auth-or"><span>or</span></div>` +
      `<form id="authForm" class="auth-form" novalidate>` +
      `<label for="authEmail">Email</label><input id="authEmail" type="email" autocomplete="email" required value="${esc(lastEmail)}">` +
      `<label for="authPassword">Password</label><input id="authPassword" type="password" minlength="6" autocomplete="${up ? "new-password" : "current-password"}" required>` +
      (up ? `<p class="hint small">At least 6 characters.</p>` : "") +
      `<button type="submit" class="primary"${busy ? " disabled" : ""}>${busy ? "Please wait…" : up ? "Create account" : "Sign in"}</button>` +
      `</form>` +
      note +
      `<div class="auth-links">` +
      (up ? "" : `<button type="button" class="link-btn" data-act="forgot">Forgot password?</button>`) +
      `<span>${up ? "Already have an account?" : "New here?"} <button type="button" class="link-btn" data-act="toggle">${up ? "Sign in" : "Create an account"}</button></span>` +
      `</div>`;
  }

  function renderAll() { renderButton(); if (dlg.open) renderDialog(); }

  // Reopening the dialog picks up a link made while it was closed, and resumes waiting for one.
  async function refreshTelegram() {
    if (!user || !ready || !opts.telegramBot) return;
    if (tgLink && Date.now() < tgLink.expires) { clearInterval(tgPoll); tgPoll = setInterval(checkTelegram, 3000); }
    try {
      const us = await fb.F.getDoc(userRef());
      const t = us.exists() ? us.data().telegram || null : null;
      if (!!(t && t.chat_id) !== !!(telegram && telegram.chat_id)) {
        telegram = t;
        if (t) { tgLink = null; clearInterval(tgPoll); }
        if (dlg.open && !busy) renderDialog();
      }
    } catch { /* keep what we have */ }
  }

  function openDialog() {
    notice = null;
    refreshTelegram();
    renderDialog();
    dlg.showModal();
    const first = dlg.querySelector(user ? "[data-act=signout]" : lastEmail ? "#authPassword" : "#authEmail");
    if (first) first.focus();
  }

  btn.addEventListener("click", openDialog);
  $("#authClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) { dlg.close(); return; } // a click on the backdrop
    const b = e.target.closest("[data-act]");
    if (!b || busy || !fb) return;
    const email = (document.getElementById("authEmail") || {}).value || "";
    if (document.getElementById("authEmail")) lastEmail = email.trim();
    if (b.dataset.act === "google") signInGoogle();
    else if (b.dataset.act === "signout") signOutNow();
    else if (b.dataset.act === "tg-connect") connectTelegram();
    else if (b.dataset.act === "tg-disconnect") disconnectTelegram();
    else if (b.dataset.act === "forgot") resetPassword(email.trim());
    else if (b.dataset.act === "toggle") {
      mode = mode === "signup" ? "signin" : "signup";
      notice = null;
      renderDialog();
      const input = document.getElementById("authEmail");
      if (input) input.focus();
    }
  });
  dlg.addEventListener("submit", (e) => {
    if (e.target.id !== "authForm") return;
    e.preventDefault();
    if (busy || !fb) return;
    const email = $("#authEmail").value.trim(), password = $("#authPassword").value;
    lastEmail = email;
    if (!email || !password) { notice = { text: "Enter your email and password.", error: true }; renderDialog(); return; }
    submitEmail(email, password);
  });

  renderButton();
  load();
  return { changed };
}
