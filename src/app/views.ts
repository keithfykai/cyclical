// Switching the side panel's section (Activities by default; Routes, Training, Info from the top
// bar). Separate from AppShell so modules can call it without importing the shell.
import { setAppState } from "./store.ts";
import type { PanelView } from "./types.ts";

/** Switch the side panel and bring it to the top (on phones the panel sits under the map). */
export function openView(view: PanelView): void {
  setAppState({ view });
  setTimeout(() => {
    const panel = document.getElementById("panel");
    if (!panel) return;
    panel.scrollTop = 0;
    if (window.matchMedia("(max-width: 760px)").matches) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 0);
}
