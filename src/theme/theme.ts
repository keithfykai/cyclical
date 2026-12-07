// Light and dark mode for the landing page and the app (port of theme.js). Dark is the default;
// the choice is saved in this browser and shared by both pages. A tiny inline script in each
// page's <head> (index.html, app.html) sets <html data-theme> before the page draws, so there's
// no flash of the wrong theme. Pages can still listen for the window "themechange" event.
import { useSyncExternalStore } from "react";
import { STORAGE_KEYS } from "../shared/storage.ts";

export type Theme = "light" | "dark";
const KEY = STORAGE_KEYS.theme;
const root = (): HTMLElement => document.documentElement;

export const currentTheme = (): Theme => (root().dataset.theme === "light" ? "light" : "dark");

/** Keep <meta name="theme-color"> in step, as theme.js sync() did. */
function syncMeta(): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", currentTheme() === "dark" ? "#0f0f11" : "#f6f6f8");
}

export function applyTheme(theme: Theme): void {
  root().dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  syncMeta();
  window.dispatchEvent(new CustomEvent<Theme>("themechange", { detail: theme }));
}

export const toggleTheme = (): void => applyTheme(currentTheme() === "dark" ? "light" : "dark");

let installed = false;
/** Install the cross-tab listener once per page: another tab changed it, so follow along. */
export function initTheme(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && (e.newValue === "light" || e.newValue === "dark") && e.newValue !== currentTheme()) {
      root().dataset.theme = e.newValue;
      syncMeta();
      window.dispatchEvent(new CustomEvent<Theme>("themechange", { detail: e.newValue }));
    }
  });
  syncMeta();
}

function subscribe(cb: () => void): () => void {
  window.addEventListener("themechange", cb);
  return () => window.removeEventListener("themechange", cb);
}

/** The current theme, re-rendering on change. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, () => "dark");
}
