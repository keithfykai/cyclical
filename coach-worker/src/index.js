// AI Coach proxy for Cyclical. Holds the model key, adds the system prompt and tool list,
// and makes ONE model call per request. The agent loop and the tools run in the browser.
import { buildSystemPrompt } from "./prompt.js";
import { TOOLS, TOOL_NAMES } from "./tools.js";
import { LIMITS, corsHeaders, sanitizeMessages, pickReply, contextJson } from "./guard.js";
import { incidentsBody, CACHE_SECONDS } from "./incidents.js";
import { telegramWebhook, telegramSetup, runDaily } from "./telegram/bot.js";
import { racesResponse, refreshRaces, refreshRacesIfStale } from "./races.js";
import { cronJobs } from "./crons.js";
import { REFUSAL, cleanMessages, detectInjection, leaksPrompt, screenHistory, userText } from "./guardrails.js";
import { handleGarmin } from "./garmin.js";
import { handleIntervals, handleIntervalsKey } from "./intervals.js";
import { GarminKeyError, authenticate, handleGarminKey } from "./garminKeys.js";
import { providerConfig, buildModelRequest } from "./provider.js";

// The model provider (OpenAI by default) is set in wrangler.toml; see provider.js.
const LLM_TIMEOUT_MS = 60_000; // a full week plan is a long answer
const MAX_TOKENS = 4000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default {
  async fetch(request, env) {
    // Telegram's webhook: no Origin header and no per-IP limit (it comes from Telegram's servers).
    const path = new URL(request.url).pathname;
    if (path === "/telegram") return telegramWebhook(request, env);
    if (path === "/telegram/setup") return telegramSetup(request, env);
    const cors = corsHeaders(request.headers.get("origin"), env.ALLOWED_ORIGINS);
    const { pathname } = new URL(request.url);
    // Garmin Personal API passthrough (allow-listed paths only; handles its own preflight).
    // The signed-in account's Garmin key, stored encrypted on the Worker (handles its own preflight).
    if (pathname === "/garmin-key") return handleGarminKey(request, env, cors);
    // Intervals.icu (COROS, WHOOP, Polar, Suunto, Wahoo, Oura… via the athlete's Intervals account).
    if (pathname === "/intervals-key") return handleIntervalsKey(request, env, cors);
    if (pathname.startsWith("/intervals/")) return handleIntervals(request, env, cors);
    if (pathname === "/garmin" || pathname.startsWith("/garmin/")) return handleGarmin(request, cors, fetch, env);
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (pathname === "/incidents" && request.method === "GET") return incidents(request, env, cors);
    // Upcoming races for the profile's race picker: public facts, so any page may read them.
    if (pathname === "/races" && request.method === "GET") {
      try {
        return await racesResponse(env, { "access-control-allow-origin": "*" });
      } catch (err) {
        console.error("races failed:", err);
        return json({ error: "The race list is unavailable right now." }, 503, { "access-control-allow-origin": "*" });
      }
    }
    if (pathname !== "/chat" || request.method !== "POST") return new Response("Not found", { status: 404 });
    // Origin only keeps other websites' pages out (any script can set the header); the Firebase
    // sign-in below is what limits the coach to Cyclical accounts.
    if (!cors) return json({ error: "This site is not allowed to use the coach." }, 403);

    // Cheap checks first: the per-address limit, then the sign-in, then a per-account limit.
    if (!(await allowed(env, `ip:${request.headers.get("cf-connecting-ip") || "unknown"}`))) {
      return json({ error: "Too many requests. Give it a minute." }, 429, cors);
    }
    let uid;
    try {
      uid = await authenticate(request, env);
    } catch (err) {
      const status = err instanceof GarminKeyError && err.status === 503 ? 503 : 401;
      return json({ error: status === 503 ? "Sign-in can't be checked right now. Try again." : "Sign in to use the AI Coach.", code: status === 503 ? "auth_unavailable" : "sign_in" }, status, cors);
    }
    if (!(await allowed(env, `uid:${uid}`))) return json({ error: "Too many requests. Give it a minute." }, 429, cors);

    const provider = providerConfig(env);
    if (!provider.key) return json({ error: "The coach isn't set up right now." }, 500, cors);

    // Refuse an oversized body before reading it, and count bytes, not characters.
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > LIMITS.bodyBytes) return json({ error: "The conversation is too long; start a new one." }, 413, cors);
    const raw = await readCapped(request, LIMITS.bodyBytes);
    if (raw === null) return json({ error: "The conversation is too long; start a new one." }, 413, cors);
    let body, messages, context;
    try {
      body = JSON.parse(raw);
      messages = sanitizeMessages(body.messages, TOOL_NAMES);
      context = contextJson(body.context);
    } catch {
      return json({ error: "The coach couldn't read that request. Start a new conversation and try again." }, 400, cors);
    }
    const session = typeof body.session === "string" && UUID.test(body.session) ? body.session : crypto.randomUUID();

    // Guardrails: strip hidden characters, and answer well-known injection attempts in the newest
    // message without calling the model at all.
    messages = cleanMessages(messages);
    const screened = screenHistory(messages);
    if (screened.removed.length) console.log("guardrail removed:", screened.removed.join(","));
    messages = screened.messages;
    const newest = messages.at(-1);
    if (newest.role === "user") {
      const hit = detectInjection(userText(newest.content));
      if (hit) {
        console.log("guardrail blocked:", hit);
        return json({ message: { role: "assistant", content: REFUSAL }, finish: "guardrail" }, 200, cors);
      }
    }

    try {
      const req = buildModelRequest(provider, {
        system: buildSystemPrompt(new Date(), context), messages, tools: TOOLS, maxTokens: MAX_TOKENS, session,
      });
      const res = await fetch(req.url, {
        method: "POST",
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      });
      if (!res.ok) {
        // Status and error code only: provider error bodies can echo parts of the key or request.
        const e = await res.json().catch(() => null);
        console.error("model error", res.status, (e && e.error && (e.error.code || e.error.type)) || "");
        return json({ error: `The coach's model returned an error (${res.status}). Try again.` }, 502, cors);
      }
      const data = await res.json();
      const choice = data.choices && data.choices[0];
      if (!choice) return json({ error: "The coach's model sent an empty reply." }, 502, cors);
      const reply = pickReply(choice.message, TOOL_NAMES);
      // Guardrail: never pass on a reply that quotes the system prompt, tool arguments included
      // (they are saved and shown in the app).
      const args = (reply.tool_calls || []).map((c) => c.function.arguments).join("\n");
      if (leaksPrompt(reply.content) || leaksPrompt(reply.reasoning_content) || leaksPrompt(args)) {
        console.log("guardrail blocked: prompt leak");
        return json({ message: { role: "assistant", content: REFUSAL }, finish: "guardrail" }, 200, cors);
      }
      return json({ message: reply, finish: choice.finish_reason || null }, 200, cors);
    } catch (err) {
      console.error("coach failed:", err);
      const timedOut = err && err.name === "TimeoutError";
      return json({ error: timedOut ? "The coach took too long to answer. Try again." : "The coach can't think right now. Try again." }, 504, cors);
    }
  },

  // Two crons (wrangler.toml): Singapore midnight rebuilds the race list; 05:30 Singapore sends
  // the morning Telegram message and rebuilds the race list only if the midnight run didn't.
  async scheduled(event, env, ctx) {
    const now = event.scheduledTime || Date.now();
    const jobs = cronJobs(event.cron);
    // Each job is isolated: one that throws (even synchronously, e.g. a missing secret) must not
    // stop the other.
    if (jobs.daily) ctx.waitUntil(Promise.resolve().then(() => runDaily(env, now)).catch((err) => console.error("daily message failed:", err)));
    if (jobs.races) {
      const refresh = jobs.races === "always" ? refreshRaces : refreshRacesIfStale;
      ctx.waitUntil(Promise.resolve().then(() => refresh(env, now)).catch((err) => console.error("race refresh failed:", err)));
    }
  },
};

/** One COACH_LIMITER check (20 a minute per key); allowed when the binding is absent (local tests). */
async function allowed(env, key) {
  if (!env.COACH_LIMITER) return true;
  const { success } = await env.COACH_LIMITER.limit({ key });
  return success;
}

/** The body as text, or null once it passes `max` bytes (without reading the rest). */
async function readCapped(request, max) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

/** LTA traffic incidents for the live session, from the same allowed origins as the coach. */
async function incidents(request, env, cors) {
  if (!cors) return json({ error: "This site is not allowed to use the coach." }, 403);
  const cacheKey = new Request(new URL("/incidents", request.url).toString());
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const hit = cache && (await cache.match(cacheKey));
  if (hit) return json(await hit.json(), 200, cors);
  try {
    const body = await incidentsBody(env);
    if (cache && body.enabled) {
      await cache.put(cacheKey, new Response(JSON.stringify(body), { headers: { "cache-control": `max-age=${CACHE_SECONDS}` } }));
    }
    return json(body, 200, cors);
  } catch (err) {
    console.error("incidents failed:", err);
    return json({ error: "Traffic incidents are unavailable right now." }, 502, cors);
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
