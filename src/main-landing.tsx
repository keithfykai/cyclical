// Entry for index.html (the landing page). It shares the app's palette and fonts but not
// styles.css (that sheet lays the body out as the app's panel-and-map grid).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./landing/landing.css";
import "./styles/shell.css";
import { initTheme } from "./theme/theme.ts";
import { Landing } from "./landing/Landing.tsx";

initTheme();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
