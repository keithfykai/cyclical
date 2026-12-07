// Extra athlete context for the AI Coach. Other modules (the training module registers Garmin
// readiness and recent load) add text here; the coach runs every provider before each request and
// appends the results to the athlete context it already sends (lib coachContext()).
//
// The coach Worker rejects a context whose JSON is over 16,000 characters ("context is too long",
// coach-worker/src/guard.js contextJson), which would fail the whole chat request. So the extra
// text is added as a single `training` string and trimmed (or dropped) to keep the total safely
// under that limit. A provider that throws, rejects or is slow never stops the chat.
import type { CoachContext } from "../../lib/index.ts";

export type CoachContextProvider = () => Promise<string> | string;

/** The Worker's limit (guard.js contextJson maxChars). */
export const WORKER_CONTEXT_LIMIT = 16_000;
/** What the coach keeps the whole context under, leaving headroom. */
export const CONTEXT_BUDGET = 15_000;
/** How long a provider may take before it's skipped for this request. */
export const PROVIDER_TIMEOUT_MS = 3000;

const providers = new Set<CoachContextProvider>();

/**
 * Register a function whose text is appended to the athlete context before each coach request.
 * Returns a function that unregisters it.
 */
export function registerCoachContextProvider(fn: CoachContextProvider): () => void {
  providers.add(fn);
  return () => { providers.delete(fn); };
}

/** Test helper. */
export function clearCoachContextProviders(): void {
  providers.clear();
}

/** Every provider's text, in registration order; failures, timeouts and blanks are skipped. */
export async function collectExtraContext(timeoutMs = PROVIDER_TIMEOUT_MS): Promise<string[]> {
  const list = [...providers];
  if (!list.length) return [];
  const results = await Promise.allSettled(list.map((fn) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<string>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); });
    return Promise.race([Promise.resolve().then(fn), timeout]).finally(() => clearTimeout(timer));
  }));
  const out: string[] = [];
  for (const r of results) {
    if (r.status === "fulfilled" && typeof r.value === "string" && r.value.trim()) out.push(r.value.trim());
  }
  return out;
}

export type ExtendedCoachContext = CoachContext & { training?: string };

/**
 * The context with the extra text added as `training`, trimmed so JSON.stringify(result) stays
 * within budget. Returns the base context unchanged when there's nothing to add or no room.
 */
export function appendExtraContext(base: CoachContext, extra: readonly string[], budget = CONTEXT_BUDGET): ExtendedCoachContext {
  const text = extra.filter((t) => t && t.trim()).join("\n\n");
  if (!text) return base;
  const room = budget - JSON.stringify({ ...base, training: "" }).length;
  if (room < 40) return base;
  let t = text;
  // JSON escaping can grow the string (quotes, newlines), so shrink until it fits.
  for (let size = JSON.stringify(t).length - 2; t && size > room; size = JSON.stringify(t).length - 2) {
    // Scale by the escaped/raw ratio, then leave a little extra room for the ellipsis.
    const keep = Math.min(t.length - 2, Math.floor((t.length * room) / size) - 2);
    t = keep > 0 ? `${t.slice(0, keep).trimEnd()}…` : "";
    if (t.length <= 1) t = "";
  }
  return t ? { ...base, training: t } : base;
}

/** The base context plus every provider's text: what the coach sends as `context`. */
export async function buildCoachContext(base: CoachContext): Promise<ExtendedCoachContext> {
  try {
    return appendExtraContext(base, await collectExtraContext());
  } catch {
    return base;
  }
}
