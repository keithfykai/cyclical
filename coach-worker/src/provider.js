// The AI model provider behind the coach: any OpenAI-compatible Chat Completions API.
// Settings come from wrangler.toml [vars] (LLM_BASE_URL, LLM_MODEL) and one secret for the key:
//   OPENAI_API_KEY   for OpenAI (the default)
//   LLM_API_KEY      for any other provider
//   OPENCODE_API_KEY still works for OpenCode Go (the original provider)

export const DEFAULT_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_MODEL = "gpt-6-luna";

/** Which provider, model and key to use. key is "" when none is set. */
export function providerConfig(env = {}) {
  const baseUrl = String(env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const model = String(env.LLM_MODEL || DEFAULT_MODEL);
  const kind = /api\.openai\.com/.test(baseUrl) ? "openai" : /opencode\.ai/.test(baseUrl) ? "opencode" : "other";
  const key = (kind === "openai" ? env.OPENAI_API_KEY : kind === "opencode" ? env.OPENCODE_API_KEY : "") || env.LLM_API_KEY || "";
  // OpenAI's newer models don't accept function tools on Chat Completions while reasoning, and the
  // coach always sends tools, so reasoning is off unless LLM_REASONING_EFFORT says otherwise.
  const reasoningEffort = kind === "openai" ? String(env.LLM_REASONING_EFFORT || "none") : env.LLM_REASONING_EFFORT || "";
  return { baseUrl, model, kind, key, reasoningEffort };
}

/**
 * The HTTP request for one model call. OpenAI wants max_completion_tokens and rejects message
 * fields it doesn't know (such as reasoning_content from earlier DeepSeek replies); OpenCode
 * wants a session header so it can route and cache consistently.
 */
export function buildModelRequest(cfg, { system, messages, tools, maxTokens, session }) {
  const msgs = cfg.kind === "openai"
    ? messages.map((m) => {
        if (m.role !== "assistant" || !("reasoning_content" in m)) return m;
        const { reasoning_content, ...rest } = m;
        return rest;
      })
    : messages;
  const headers = { "content-type": "application/json", authorization: `Bearer ${cfg.key}` };
  if (cfg.kind === "opencode" && session) headers["x-opencode-session"] = session;
  const body = { model: cfg.model, messages: [{ role: "system", content: system }, ...msgs], tools };
  if (cfg.kind === "openai") body.max_completion_tokens = maxTokens;
  else body.max_tokens = maxTokens;
  if (cfg.reasoningEffort) body.reasoning_effort = cfg.reasoningEffort;
  return { url: `${cfg.baseUrl}/chat/completions`, headers, body };
}
