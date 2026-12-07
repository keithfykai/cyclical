// LTA traffic incidents (app.js loadIncidents, lines 995-1005).
import type { Incident } from "../../app/types.ts";

/**
 * LTA traffic incidents from the coach Worker's /incidents (only during a live session). Empty
 * when the coach isn't connected, the Worker is older or has no DataMall key, or the call fails.
 */
export async function loadIncidents(coachUrl: string, fetchImpl: typeof fetch = fetch): Promise<Incident[]> {
  if (!/\/chat$/.test(coachUrl || "")) return [];
  try {
    const r = await fetchImpl(coachUrl.replace(/\/chat$/, "/incidents"));
    if (!r.ok) return [];
    const j = (await r.json()) as { incidents?: unknown };
    return Array.isArray(j.incidents)
      ? (j.incidents as unknown[]).filter((x): x is Incident =>
        !!x && typeof (x as Incident).id === "string" && Array.isArray((x as Incident).p))
      : [];
  } catch { return []; }
}
