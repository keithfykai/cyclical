import test from "node:test";
import assert from "node:assert/strict";
import { providerConfig, buildModelRequest, DEFAULT_BASE_URL } from "../src/provider.js";

const msgs = [
  { role: "user", content: "hi" },
  { role: "assistant", content: "", reasoning_content: "thinking…", tool_calls: [{ id: "1", type: "function", function: { name: "get_app_context", arguments: "{}" } }] },
  { role: "tool", tool_call_id: "1", content: "{}" },
];

test("providerConfig: OpenAI by default, with its own key", () => {
  const c = providerConfig({ OPENAI_API_KEY: "sk-test", OPENCODE_API_KEY: "old" });
  assert.equal(c.baseUrl, DEFAULT_BASE_URL);
  assert.equal(c.kind, "openai");
  assert.equal(c.key, "sk-test");
  assert.equal(providerConfig({}).key, "");
});

test("providerConfig: OpenCode and other providers", () => {
  const oc = providerConfig({ LLM_BASE_URL: "https://opencode.ai/inference/go/openai/v1/", LLM_MODEL: "deepseek-v4.1-flash", OPENCODE_API_KEY: "oc" });
  assert.equal(oc.kind, "opencode");
  assert.equal(oc.key, "oc");
  assert.equal(oc.baseUrl, "https://opencode.ai/inference/go/openai/v1");
  const other = providerConfig({ LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_API_KEY: "or" });
  assert.equal(other.kind, "other");
  assert.equal(other.key, "or");
});

test("buildModelRequest for OpenAI: max_completion_tokens, no reasoning_content, no OpenCode header", () => {
  const r = buildModelRequest(providerConfig({ OPENAI_API_KEY: "sk-test" }), { system: "sys", messages: msgs, tools: [], maxTokens: 4000, session: "s" });
  assert.equal(r.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(r.headers.authorization, "Bearer sk-test");
  assert.equal(r.headers["x-opencode-session"], undefined);
  assert.equal(r.body.max_completion_tokens, 4000);
  assert.equal(r.body.max_tokens, undefined);
  assert.equal(r.body.reasoning_effort, "none"); // tools need reasoning off on Chat Completions
  assert.equal(r.body.messages[0].role, "system");
  assert.equal("reasoning_content" in r.body.messages[2], false);
  assert.equal(r.body.messages[2].tool_calls[0].id, "1");
});

test("buildModelRequest for OpenCode keeps its session header and max_tokens", () => {
  const cfg = providerConfig({ LLM_BASE_URL: "https://opencode.ai/inference/go/openai/v1", OPENCODE_API_KEY: "oc" });
  const r = buildModelRequest(cfg, { system: "sys", messages: msgs, tools: [], maxTokens: 4000, session: "abc" });
  assert.equal(r.headers["x-opencode-session"], "abc");
  assert.equal(r.body.max_tokens, 4000);
  assert.equal(r.body.messages[2].reasoning_content, "thinking…");
  assert.equal(r.body.reasoning_effort, undefined);
});

test("LLM_REASONING_EFFORT overrides the default", () => {
  assert.equal(providerConfig({ OPENAI_API_KEY: "k", LLM_REASONING_EFFORT: "low" }).reasoningEffort, "low");
});
