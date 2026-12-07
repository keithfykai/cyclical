// Entry for app.html (the planner).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "mapbox-gl/dist/mapbox-gl.css";
import "./styles/app.css";
import "./styles/shell.css";
import { initTheme } from "./theme/theme.ts";
import { AppShell } from "./app/AppShell.tsx";

initTheme();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
);
