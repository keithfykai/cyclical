// The Telegram side of the coach: the bot's webhook (linking and commands) and the daily morning
// message. Firestore holds the link:
//   users/{uid}.telegram            { chat_id, username, linkedAt }   set only by this Worker
//   users/{uid}/telegram/link       { code, expiresAt, updatedAt }    written by the browser, 15 min
//   telegramChats/{chat_id}         { uid, linkedAt }                 server-only index: chat → account
// users/{uid}.telegram is the truth (the browser can remove it to unlink); the index is checked
// against it on every read and repaired when they disagree.
//
// env:
//   TELEGRAM_BOT_TOKEN       secret
//   TELEGRAM_WEBHOOK_SECRET  secret: Telegram sends it back in X-Telegram-Bot-Api-Secret-Token
//   TELEGRAM_API_BASE        optional: defaults to https://api.telegram.org (tests use a fake)
//   APP_URL                  the site's URL, for the "Open" link
//   DATAGOV_BASE             optional: defaults to https://api-open.data.gov.sg/v2/real-time/api
//   DRY_RUN                  "1": the daily run logs messages instead of sending them
import { firestore } from "./firestore.js";
import {
  sgtDate, dayMessage, dayPlan, outlookDays, outlookLine, lightningNow, parseStartParam, commandOf,
  sameSecret, HELP_TEXT, NOT_LINKED_TEXT,
} from "./format.js";

const DATAGOV = "https://api-open.data.gov.sg/v2/real-time/api";

export async function sendMessage(env, chatId, text) {
  const base = env.TELEGRAM_API_BASE || "https://api.telegram.org";
  const r = await fetch(`${base}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) {
    const err = new Error(`Telegram sendMessage ${r.status}: ${j.description || ""}`);
    err.status = r.status;
    throw err;
  }
  return j.result;
}

async function datagov(env, path) {
  const r = await fetch(`${env.DATAGOV_BASE || DATAGOV}/${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const j = await r.json();
  if (j.code !== 0) throw new Error(j.errorMsg || `${path}: error ${j.code}`);
  return j.data;
}

/** The 4-day outlook (days) and island-wide lightning, each null when its request fails. */
export async function weatherNow(env) {
  const [o, l] = await Promise.allSettled([datagov(env, "four-day-outlook"), datagov(env, "weather?api=lightning")]);
  if (o.status === "rejected") console.error("outlook:", o.reason.message);
  if (l.status === "rejected") console.error("lightning:", l.reason.message);
  return {
    outlook: o.status === "fulfilled" ? outlookDays(o.value) : null,
    lightning: l.status === "fulfilled" ? lightningNow(l.value) : null,
  };
}

const chatOf = (user) => (user && user.telegram && user.telegram.chat_id) || null;

/** The account linked to a chat, { id, data }, or null. Drops a stale index entry. */
async function userForChat(db, chatId, idx) {
  if (idx === undefined) idx = await db.get(`telegramChats/${chatId}`);
  if (!idx || !idx.uid) return null;
  const data = await db.get(`users/${idx.uid}`);
  if (chatOf(data) !== chatId) {
    await db.remove(`telegramChats/${chatId}`);
    return null;
  }
  return { id: idx.uid, data };
}

/** Unlink an account from a chat: the user's field (if it still points there) and the index. */
async function unlink(db, uid, chatId) {
  const data = await db.get(`users/${uid}`);
  if (data && chatOf(data) === chatId) await db.patch(`users/${uid}`, {}, ["telegram"]);
  await db.remove(`telegramChats/${chatId}`);
}

async function dayReply(env, db, chatId, addDays) {
  const user = await userForChat(db, chatId);
  if (!user) return NOT_LINKED_TEXT;
  const now = Date.now();
  const date = sgtDate(now, addDays);
  const wx = await weatherNow(env);
  return dayMessage({
    plan: user.data.plan,
    date,
    when: addDays ? "Tomorrow" : "Today",
    outlook: outlookLine(wx.outlook, date),
    lightning: addDays ? null : wx.lightning,
    appUrl: env.APP_URL,
  });
}

/** Link the chat to the account named in a /start parameter. Returns the reply text. */
async function link(env, db, msg, param) {
  const p = parseStartParam(param);
  const bad = "That link has expired or was already used. In the app, open your account and tap Connect Telegram again.";
  if (!p) return bad;
  const path = `users/${p.uid}/telegram/link`;
  const doc = await db.get(path);
  if (!doc || !sameSecret(doc.code, p.code) || !doc.expiresAt || Date.parse(doc.expiresAt) < Date.now()) return bad;
  await db.remove(path); // one use only

  // One chat follows one account, and one account one chat: undo any older links first.
  const chatId = msg.chat.id;
  const prev = await db.get(`telegramChats/${chatId}`);
  if (prev && prev.uid && prev.uid !== p.uid) await unlink(db, prev.uid, chatId);
  const user = await db.get(`users/${p.uid}`);
  if (!user) return bad;
  const oldChat = chatOf(user);
  if (oldChat && oldChat !== chatId) await db.remove(`telegramChats/${oldChat}`);

  const now = new Date();
  const telegram = { chat_id: chatId, username: (msg.from && msg.from.username) || null, linkedAt: now };
  try {
    await db.patch(`users/${p.uid}`, { telegram }, ["telegram"], { mustExist: true });
    await db.patch(`telegramChats/${chatId}`, { uid: p.uid, linkedAt: now }, ["uid", "linkedAt"]);
  } catch (err) {
    console.error("link failed:", err.message);
    return bad;
  }
  return "✅ Linked. You'll get your session every morning at about 5:30.\n\n" + HELP_TEXT;
}

/** Handle one webhook update. Returns the reply text (already sent unless `send` is false). */
export async function handleUpdate(env, update, { send = true } = {}) {
  const msg = update && (update.message || update.edited_message);
  if (!msg || !msg.chat || typeof msg.text !== "string") return null;
  if (msg.chat.type && msg.chat.type !== "private") return null; // only one-to-one chats
  const db = firestore(env);
  const chatId = msg.chat.id;
  const cmd = commandOf(msg.text);
  let reply;
  if (cmd === "start") {
    const param = msg.text.trim().split(/\s+/)[1];
    reply = param ? await link(env, db, msg, param) : ((await userForChat(db, chatId)) ? HELP_TEXT : NOT_LINKED_TEXT);
  } else if (cmd === "today") {
    reply = await dayReply(env, db, chatId, 0);
  } else if (cmd === "tomorrow") {
    reply = await dayReply(env, db, chatId, 1);
  } else if (cmd === "stop") {
    const user = await userForChat(db, chatId);
    if (user) await unlink(db, user.id, chatId);
    reply = user
      ? "Stopped. This chat is unlinked and won't get morning messages. Connect again from the app any time."
      : NOT_LINKED_TEXT;
  } else {
    reply = (await userForChat(db, chatId)) ? HELP_TEXT : NOT_LINKED_TEXT;
  }
  if (send && reply) await sendMessage(env, chatId, reply);
  return reply;
}

async function botApi(env, method, body) {
  const base = env.TELEGRAM_API_BASE || "https://api.telegram.org";
  const r = await fetch(`${base}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  return { method, ok: !!j.ok, description: j.description || null };
}

/**
 * POST /telegram/setup with header X-Setup-Secret: <TELEGRAM_WEBHOOK_SECRET>. Points the bot's
 * webhook at this Worker's /telegram and sets the command menu, so the token never leaves Cloudflare.
 */
export async function telegramSetup(request, env) {
  // Setup has its own secret: the webhook secret is repeated by Telegram on every update, so it
  // shouldn't also be the key to re-point the webhook. Without TELEGRAM_SETUP_SECRET, setup is off.
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || "").trim();
  const setupSecret = String(env.TELEGRAM_SETUP_SECRET || "").trim();
  if (request.method !== "POST" || !secret || !setupSecret || !sameSecret(request.headers.get("x-setup-secret"), setupSecret)) {
    return new Response("Forbidden", { status: 403 });
  }
  const url = new URL("/telegram", request.url).toString();
  const results = [
    await botApi(env, "setWebhook", { url, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true }),
    await botApi(env, "setMyCommands", { commands: [
      { command: "today", description: "Today's session" },
      { command: "tomorrow", description: "Tomorrow's session" },
      { command: "stop", description: "Stop morning messages and unlink" },
    ] }),
  ];
  return new Response(JSON.stringify({ url, results }), { status: results.every((r) => r.ok) ? 200 : 502, headers: { "content-type": "application/json" } });
}

/** The webhook endpoint. Always 200 once the secret checks out, so Telegram doesn't retry forever. */
export async function telegramWebhook(request, env) {
  if (request.method !== "POST") return new Response("Not found", { status: 404 });
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || "").trim();
  if (!secret || !sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), secret)) {
    return new Response("Forbidden", { status: 403 });
  }
  let update;
  try { update = await request.json(); } catch { return new Response("ok"); }
  try {
    await handleUpdate(env, update);
  } catch (err) {
    console.error("telegram update failed:", err.message);
  }
  return new Response("ok");
}

/**
 * The morning run: one message to every linked athlete whose plan has a session (or a rest day)
 * today. Days with no plan or an ended plan are skipped. Returns [{ uid, chat_id, text, sent, error }].
 */
export async function runDaily(env, now = Date.now()) {
  const db = firestore(env);
  const date = sgtDate(now);
  const chats = await db.list("telegramChats");
  const wx = chats.length ? await weatherNow(env) : { outlook: null, lightning: null };
  const dry = env.DRY_RUN === "1" || env.DRY_RUN === true;
  const out = [];
  let linked = 0;
  for (const c of chats) {
    const chatId = Number(c.id);
    const u = await userForChat(db, chatId, c.data).catch((err) => { console.error(`chat ${chatId}:`, err.message); return null; });
    if (!u) continue;
    linked++;
    const kind = dayKind(u.data.plan, date);
    if (kind === "none" || kind === "stale") { out.push({ uid: u.id, chat_id: chatId, skipped: kind }); continue; }
    const text = dayMessage({ plan: u.data.plan, date, when: "Today", outlook: outlookLine(wx.outlook, date), lightning: wx.lightning, appUrl: env.APP_URL });
    const row = { uid: u.id, chat_id: chatId, text, sent: false };
    if (dry) {
      console.log(`[dry run] to ${chatId} (${u.id}):\n${text}`);
    } else {
      try {
        await sendMessage(env, chatId, text);
        row.sent = true;
      } catch (err) {
        row.error = err.message;
        console.error(`send to ${u.id} failed:`, err.message);
        // 403: the athlete blocked the bot or deleted the chat. Unlink so we stop trying.
        if (err.status === 403) await unlink(db, u.id, chatId).catch(() => {});
      }
    }
    out.push(row);
  }
  console.log(`daily run ${date}: ${out.filter((r) => r.sent).length} sent, ${out.filter((r) => r.skipped).length} skipped, ${linked} linked${dry ? " (dry run)" : ""}`);
  return out;
}

const dayKind = (plan, date) => dayPlan(plan, date).kind;
