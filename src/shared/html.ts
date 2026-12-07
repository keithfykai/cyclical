// Shared helpers used by several modules (ported from app.js escapeHtml, line ~1604).

/** Escape text for HTML (mapbox popups and other innerHTML strings). JSX escapes on its own. */
export function escapeHtml(s: unknown): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(s ?? "").replace(/[&<>"']/g, (c) => map[c]);
}

/** URL of a file in public/ (for example dataUrl("data/bus-stops.json")), respecting the base path. */
export function dataUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;
}

/** Phone layout breakpoint, as in app.js isPhone(). */
export const isPhone = (): boolean => window.matchMedia("(max-width: 760px)").matches;
