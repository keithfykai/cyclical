// Switching the page's section (the Dashboard by default; Routes, Training and Info from the top
// bar). Separate from AppShell so modules can call it without importing the shell.
import { setAppState } from "./store.ts";
import type { PanelView } from "./types.ts";

/** Switch section and bring it to the top. Routes shows the map, which has to measure itself again. */
export function openView(view: PanelView): void {
  setAppState({ view });
  setTimeout(() => {
    if (view === "routes") window.dispatchEvent(new Event("resize")); // Mapbox resizes on window resize
    const panel = document.getElementById("panel");
    if (!panel) return;
    panel.scrollTop = 0;
    if (window.matchMedia("(max-width: 760px)").matches) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 0);
}
