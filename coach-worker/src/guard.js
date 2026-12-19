// Checks on what the browser sends, so the Worker can't be used as an open relay to the model.

export const LIMITS = {
  bodyBytes: 6_000_000, // whole request (photos make it big)
  messages: 60,         // kept from the end of the conversation
  chars: 12_000,        // per message content or tool arguments
  reasoning: 20_000,    // per reasoning_content echoed back by the browser
  totalChars: 150_000,  // all message text together
  toolCalls: 8,         // per assistant message
  imagesPerMessage: 3,  // photos in one user message
  imagesTotal: 4,       // photos in one request (the browser drops old ones)
  imageChars: 1_500_000, // one photo as a base64 data URL (about 1.1 MB)
};

// Photos must be embedded image data, never a URL the provider would fetch.
const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

/** A user message's content: a string, or text and image parts (OpenAI format). */
function userContent(content, counter) {
  if (typeof content === "string") return { content: str(content, LIMITS.chars, "user content"), chars: content.length };
  if (!Array.isArray(content) || !content.length) throw new Error("user content must be text or a list of parts");
  let chars = 0, images = 0;
  const parts = content.map((p) => {
    if (p && p.type === "text") {
      const text = str(p.text, LIMITS.chars, "user text");
      chars += text.length;
      return { type: "text", text };
    }
    if (p && p.type === "image_url") {
      const url = str(p.image_url && p.image_url.url, LIMITS.imageChars, "photo");
      if (!IMAGE_DATA_URL.test(url)) throw new Error("photos must be JPEG, PNG, WebP or GIF image data");
      images++;
      return { type: "image_url", image_url: { url } };
    }
    throw new Error("unsupported content part");
  });
  if (images > LIMITS.imagesPerMessage) throw new Error(`at most ${LIMITS.imagesPerMessage} photos per message`);
  counter.images += images;
  if (counter.images > LIMITS.imagesTotal) throw new Error("too many photos in this conversation turn");
  return { content: parts, chars };
}

/** CORS headers for an allowed origin, or null when the origin isn't on the list. */
export function corsHeaders(origin, allowed) {
  const list = String(allowed || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origin || !list.includes(origin)) return null;
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

const str = (v, max, what) => {
  if (typeof v !== "string") throw new Error(`${what} must be a string`);
  if (v.length > max) throw new Error(`${what} is too long`);
  return v;
};

/**
 * Validate and copy the conversation. Keeps only the fields the model needs, the last
 * LIMITS.messages messages (starting at a user message), and tool calls to known tools.
 * Throws an Error with a short reason when something is wrong.
 */
export function sanitizeMessages(raw, toolNames) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("messages must be a non-empty array");
  const msgs = raw.slice(-LIMITS.messages);
  while (msgs.length && (!msgs[0] || msgs[0].role !== "user")) msgs.shift();
  if (!msgs.length) throw new Error("the conversation must include a user message");
  let total = 0;
  const counter = { images: 0 };
  // Tool results must answer a call in the assistant message just before them, so a client can't
  // slip in "tool" text the model never asked for.
  let open = new Set();
  const out = msgs.map((m, i) => {
    if (!m || typeof m !== "object") throw new Error(`message ${i} is not an object`);
    if (m.role === "user") {
      const { content, chars } = userContent(m.content, counter);
      total += chars;
      open = new Set();
      return { role: "user", content };
    }
    if (m.role === "assistant") {
      const content = m.content == null ? "" : str(m.content, LIMITS.chars, "assistant content");
      total += content.length;
      const msg = { role: "assistant", content };
      if (m.reasoning_content != null) {
        msg.reasoning_content = str(m.reasoning_content, LIMITS.reasoning, "reasoning_content");
        total += msg.reasoning_content.length;
      }
      if (m.tool_calls != null) {
        if (!Array.isArray(m.tool_calls) || m.tool_calls.length > LIMITS.toolCalls) throw new Error("bad tool_calls");
        msg.tool_calls = m.tool_calls.map((c) => {
          const name = c && c.function && c.function.name;
          if (!toolNames.has(name)) throw new Error(`unknown tool ${String(name).slice(0, 40)}`);
          const args = str(c.function.arguments ?? "{}", LIMITS.chars, "tool arguments");
          total += args.length;
          return { id: str(c.id, 200, "tool call id"), type: "function", function: { name, arguments: args } };
        });
        if (!msg.tool_calls.length) delete msg.tool_calls;
      }
      open = new Set((msg.tool_calls || []).map((c) => c.id));
      return msg;
    }
    if (m.role === "tool") {
      const content = str(m.content, LIMITS.chars, "tool content");
      total += content.length;
      const id = str(m.tool_call_id, 200, "tool_call_id");
      if (!open.has(id)) throw new Error("a tool result doesn't match a tool call");
      open.delete(id);
      return { role: "tool", tool_call_id: id, content };
    }
    throw new Error(`message ${i} has an unsupported role`);
  });
  if (total > LIMITS.totalChars) throw new Error("the conversation is too long; start a new one");
  if (out.at(-1).role === "assistant") throw new Error("the last message must be from the user or a tool");
  return out;
}

/**
 * The athlete context the browser sends with each request (saved profile, race countdown, current
 * plan), as compact JSON for the system prompt. Returns "" when missing; throws when too large.
 */
export function contextJson(raw, maxChars = 16_000) {
  if (raw == null) return "";
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("context must be an object");
  // No "<" at all (JSON allows \u003c in strings), so saved text can't close the context's tags in
  // the system prompt, however it's split or spaced.
  const text = JSON.stringify(raw).replace(/</g, "\\u003c");
  if (text.length > maxChars) throw new Error("context is too long");
  return text;
}

/**
 * The assistant message to hand back to the browser: only the fields it uses, and only tool calls
 * to known tools whose arguments are a JSON object of sensible size (others are dropped).
 */
export function pickReply(message, toolNames) {
  const m = message || {};
  const out = { role: "assistant", content: typeof m.content === "string" ? m.content : "" };
  if (typeof m.reasoning_content === "string" && m.reasoning_content) out.reasoning_content = m.reasoning_content;
  if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
    const calls = m.tool_calls.slice(0, LIMITS.toolCalls).flatMap((c) => {
      const name = c && c.function && c.function.name;
      const args = (c && c.function && c.function.arguments) || "{}";
      if (toolNames && !toolNames.has(name)) return [];
      if (typeof c.id !== "string" || !c.id || c.id.length > 200) return [];
      if (typeof args !== "string" || args.length > LIMITS.chars) return [];
      try {
        const v = JSON.parse(args);
        if (!v || typeof v !== "object" || Array.isArray(v)) return [];
      } catch {
        return [];
      }
      return [{ id: c.id, type: "function", function: { name, arguments: args } }];
    });
    if (calls.length) out.tool_calls = calls;
  }
  return out;
}
