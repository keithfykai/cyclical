// AI Coach proxy for iloveyou3000man. Holds the model key, adds the system prompt and tool list,
// and makes ONE model call per request. The agent loop and the tools run in the browser.
import { buildSystemPrompt } from "./prompt.js";
import { TOOLS, TOOL_NAMES } from "./tools.js";
import { LIMITS, corsHeaders, sanitizeMessages, pickReply, contextJson } from "./guard.js";
import { incidentsBody, CACHE_SECONDS } from "./incidents.js";
import { telegramWebhook, telegramSetup, runDaily } from "./telegram/bot.js";

// Same provider as lunch-uncle: OpenCode Go's OpenAI-compatible endpoint.
const LLM_BASE_URL = "https://opencode.ai/inference/go/openai/v1";
const LLM_MODEL = "deepseek-v4.1-flash";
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
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (pathname === "/incidents" && request.method === "GET") return incidents(request, env, cors);
    if (pathname !== "/chat" || request.method !== "POST") return new Response("Not found", { status: 404 });
    if (!cors) return json({ error: "This site is not allowed to use the coach." }, 403);
    if (!env.OPENCODE_API_KEY) return json({ error: "The coach has no model key configured." }, 500, cors);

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

    try {
      const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.OPENCODE_API_KEY}`,
          "x-opencode-session": session,
        },
        body: JSON.stringify({
          model: LLM_MODEL,
          messages: [{ role: "system", content: buildSystemPrompt(new Date(), context) }, ...messages],
          tools: TOOLS,
          max_tokens: MAX_TOKENS,
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error("model error", res.status, (await res.text()).slice(0, 500));
        return json({ error: `The coach's model returned an error (${res.status}). Try again.` }, 502, cors);
      }
      const data = await res.json();
      const choice = data.choices && data.choices[0];
      if (!choice) return json({ error: "The coach's model sent an empty reply." }, 502, cors);
      return json({ message: pickReply(choice.message), finish: choice.finish_reason || null }, 200, cors);
    } catch (err) {
      console.error("coach failed:", err);
      const timedOut = err && err.name === "TimeoutError";
      return json({ error: timedOut ? "The coach took too long to answer. Try again." : "The coach can't think right now. Try again." }, 504, cors);
    }
  },

  // The morning Telegram message (cron in wrangler.toml, 21:30 UTC = 05:30 in Singapore).
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDaily(env, event.scheduledTime || Date.now()));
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
