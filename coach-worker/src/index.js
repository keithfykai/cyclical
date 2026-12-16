// AI Coach proxy for Cyclical. Holds the model key, adds the system prompt and tool list,
// and makes ONE model call per request. The agent loop and the tools run in the browser.
import { buildSystemPrompt } from "./prompt.js";
import { TOOLS, TOOL_NAMES } from "./tools.js";
import { LIMITS, corsHeaders, sanitizeMessages, pickReply, contextJson } from "./guard.js";
import { incidentsBody, CACHE_SECONDS } from "./incidents.js";
import { telegramWebhook, telegramSetup, runDaily } from "./telegram/bot.js";
import { racesResponse, refreshRaces, refreshRacesIfStale } from "./races.js";
import { cronJobs } from "./crons.js";
import { REFUSAL, cleanMessages, detectInjection, leaksPrompt, userText } from "./guardrails.js";
import { handleGarmin } from "./garmin.js";
import { handleGarminKey } from "./garminKeys.js";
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
    if (!cors) return json({ error: "This site is not allowed to use the coach." }, 403);
    const provider = providerConfig(env);
    if (!provider.key) return json({ error: "The coach has no model key configured." }, 500, cors);

    if (env.COACH_LIMITER) {
      const key = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.COACH_LIMITER.limit({ key });
      if (!success) return json({ error: "Too many requests. Give it a minute." }, 429, cors);
    }

    const text = await request.text();
    if (text.length > LIMITS.bodyBytes) return json({ error: "The conversation is too long; start a new one." }, 413, cors);
    let body, messages, context;
    try {
      body = JSON.parse(text);
      messages = sanitizeMessages(body.messages, TOOL_NAMES);
      context = contextJson(body.context);
    } catch (err) {
      return json({ error: `Bad request: ${err.message}` }, 400, cors);
    }
    const session = typeof body.session === "string" && UUID.test(body.session) ? body.session : crypto.randomUUID();

    // Guardrails: strip hidden characters, and answer well-known injection attempts in the newest
    // message without calling the model at all.
    messages = cleanMessages(messages);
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
        console.error("model error", res.status, (await res.text()).slice(0, 500));
        return json({ error: `The coach's model returned an error (${res.status}). Try again.` }, 502, cors);
      }
      const data = await res.json();
      const choice = data.choices && data.choices[0];
      if (!choice) return json({ error: "The coach's model sent an empty reply." }, 502, cors);
      const reply = pickReply(choice.message);
      // Guardrail: never pass on a reply that quotes the system prompt.
      if (leaksPrompt(reply.content) || leaksPrompt(reply.reasoning_content)) {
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
