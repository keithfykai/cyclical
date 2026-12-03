// Light and dark mode for the landing page and the app. Dark is the default; the choice is saved
// in this browser and shared by both pages. A tiny inline script in each page's <head> sets
// <html data-theme> before the page draws, so there's no flash of the wrong theme.
// Any button with [data-theme-toggle] switches it. Pages can listen for the "themechange" event.
(function () {
  const KEY = "theme";
  const root = document.documentElement;
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';

  const current = () => (root.dataset.theme === "light" ? "light" : "dark");

  function sync() {
    const dark = current() === "dark";
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    document.querySelectorAll("[data-theme-toggle]").forEach((b) => {
      b.innerHTML = dark ? SUN : MOON; // the icon shows the mode you'd switch to
      b.setAttribute("aria-label", label);
      b.title = label;
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0f0f11" : "#f6f6f8");
  }

  function apply(theme) {
    root.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch {}
    sync();
    window.dispatchEvent(new CustomEvent("themechange", { detail: theme }));
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-theme-toggle]")) apply(current() === "dark" ? "light" : "dark");
  });
  // Another tab changed it: follow along.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && (e.newValue === "light" || e.newValue === "dark") && e.newValue !== current()) {
      root.dataset.theme = e.newValue;
      sync();
      window.dispatchEvent(new CustomEvent("themechange", { detail: e.newValue }));
    }
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sync);
  else sync();
})();
