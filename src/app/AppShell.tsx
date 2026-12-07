// The planner page (app.html) layout. Owned by the scaffold. It renders the original skeleton
// (side panel + map) with layout slots, and mounts each module's top-level component exactly once;
// modules render their markup into their slots (see slots.tsx and ARCHITECTURE.md).
import { SlotProvider, SlotTarget } from "./slots.tsx";
import { useAppState } from "./store.ts";
import { Card } from "../shared/Card.tsx";
import { ThemeToggle } from "../theme/ThemeToggle.tsx";
import { Credits } from "./Credits.tsx";
import { Planner } from "../modules/planner/Planner.tsx";
import { Conditions } from "../modules/conditions/Conditions.tsx";
import { LiveSession } from "../modules/live/LiveSession.tsx";
import { Coach } from "../modules/coach/Coach.tsx";
import { Account } from "../modules/account/Account.tsx";
import { Training } from "../modules/training/Training.tsx";

/** The medal logo: original finisher's medal stamped C for Cyclical (not the IRONMAN trademark). */
function Brand() {
  return (
    <header className="brand">
      <a className="brand-home" href="index.html" title="Cyclical home">
        <svg className="logo" viewBox="0 0 40 44" aria-hidden="true">
          <path className="ribbon" d="M9 2h8l5 13h-8zM31 2h-8l-5 13h8z" />
          <circle className="disc" cx="20" cy="27" r="15" />
          <circle className="ring" cx="20" cy="27" r="12" />
          <text x="20" y="32.4" textAnchor="middle">C</text>
        </svg>
        <div>
          <h1>Cyclical</h1>
          <p>Ride and run training routes across Singapore</p>
        </div>
      </a>
    </header>
  );
}

/** #results: shown while there are routes (app.js selectRoute shows it, setMode hides it). */
function ResultsCard() {
  const hidden = useAppState((s) => s.mode === "swim" || s.routes.length === 0);
  return (
    <Card collapseKey="results" id="results" headingId="h-routes" title="Your routes" step="3" hidden={hidden}>
      <SlotTarget name="conditions.banner" />
      <SlotTarget name="planner.routes" />
      <SlotTarget name="live.box" />
      <SlotTarget name="conditions.bailouts" />
      <SlotTarget name="planner.elevation" />
    </Card>
  );
}

export function AppShell() {
  return (
    <SlotProvider>
      <aside className="panel" aria-label="Route builder">
        <Brand />
        <SlotTarget name="planner.form" />
        <SlotTarget name="planner.pools" />
        <ResultsCard />
        <SlotTarget name="training.panel" />
        <SlotTarget name="conditions.home" />
        <SlotTarget name="conditions.weather" />
        <SlotTarget name="planner.layers" />
        <Credits />
      </aside>

      <main className="map-wrap">
        <SlotTarget name="planner.map" />
        <div className="top-actions">
          <ThemeToggle />
          <SlotTarget name="topbar.account" />
          <SlotTarget name="topbar.coach" />
          <SlotTarget name="topbar.training" />
        </div>
        <SlotTarget name="account.dialog" />
        <SlotTarget name="coach.panel" />
        <SlotTarget name="planner.gyms" />
        <SlotTarget name="planner.legend" />
        <SlotTarget name="training.overlay" />
      </main>

      {/* Module roots: each mounted once, rendering into its slots. */}
      <Planner />
      <Conditions />
      <LiveSession />
      <Coach />
      <Account />
      <Training />
    </SlotProvider>
  );
}
