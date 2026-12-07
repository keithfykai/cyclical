// The app page (app.html) layout. The side panel shows one section at a time (Activities by
// default; Routes, Training and Info from the top bar). Owned by the scaffold. It renders the original skeleton
// (side panel + map) with layout slots, and mounts each module's top-level component exactly once;
// modules render their markup into their slots (see slots.tsx and ARCHITECTURE.md).
import { SlotProvider, SlotTarget } from "./slots.tsx";
import { useAppState } from "./store.ts";
import { openView } from "./views.ts";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PanelView } from "./types.ts";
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
          <p>Your rides, runs and swims, and routes across Singapore</p>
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

const VIEWS: { key: Exclude<PanelView, "activities">; label: string; title: string; icon: string }[] = [
  { key: "routes", label: "Routes", title: "Route builder, pools, weather and map layers", icon: "M4 19c3-6 5 1 8-5s5 1 8-5M5 19a1.5 1.5 0 1 0 0-.01M19 6a1.5 1.5 0 1 0 0-.01" },
  { key: "training", label: "Training", title: "Readiness, training load and trends", icon: "M3 17l5-6 4 3 6-8 3 3" },
  { key: "info", label: "Info", title: "Data sources and credits", icon: "M12 11v6M12 7.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
];

/** Top-bar buttons that switch the side panel. Pressing the open one goes back to Activities. */
function ViewButtons() {
  const view = useAppState((s) => s.view);
  return (
    <>
      {VIEWS.map((v) => (
        <button
          key={v.key} type="button" className="account-btn view-btn" id={`${v.key}Btn`} aria-label={v.label}
          aria-pressed={view === v.key} title={v.title} aria-controls="panel"
          onClick={() => openView(view === v.key ? "activities" : v.key)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={v.icon} /></svg>
          <span>{v.label}</span>
        </button>
      ))}
    </>
  );
}

const VIEW_TITLES: Record<PanelView, string> = {
  activities: "Activities", routes: "Routes", training: "Training", info: "Data and credits",
};

/** Back to Activities from the other sections. */
function ViewHeader() {
  const view = useAppState((s) => s.view);
  if (view === "activities") return null;
  return (
    <div className="view-head">
      <button type="button" className="link-btn" onClick={() => openView("activities")}>← Activities</button>
      <h2>{VIEW_TITLES[view]}</h2>
    </div>
  );
}

/**
 * One section of the side panel. Every section stays mounted (hidden when not shown) so the
 * modules keep their state and map layers when you switch.
 */
function View({ name, children }: { name: PanelView; children: ReactNode }) {
  const view = useAppState((s) => s.view);
  return <div className="view" data-view={name} hidden={view !== name}>{children}</div>;
}

/**
 * The top-right buttons. On wide screens they sit in a row; on phones they fold into a hamburger
 * menu (a vertical list) that closes after a choice, on Escape or on a click outside it.
 */
function TopMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="top-actions" ref={ref}>
      <button
        type="button" className="menu-toggle" aria-label={open ? "Close menu" : "Menu"}
        aria-expanded={open} aria-controls="topMenu" onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} />
        </svg>
      </button>
      {/* A click on any menu item closes the menu (the theme switch keeps it open, to try both). */}
      <div
        className="top-menu" id="topMenu" data-open={open ? "true" : "false"}
        onClick={(e) => { if ((e.target as HTMLElement).closest("button:not(.theme-btn)")) setOpen(false); }}
      >
        {children}
      </div>
    </div>
  );
}

export function AppShell() {
  return (
    <SlotProvider>
      <aside className="panel" id="panel" aria-label="Cyclical">
        <Brand />
        <ViewHeader />
        <View name="activities">
          <SlotTarget name="activities.feed" />
        </View>
        <View name="routes">
          <SlotTarget name="planner.form" />
          <SlotTarget name="planner.pools" />
          <ResultsCard />
          <SlotTarget name="conditions.home" />
          <SlotTarget name="conditions.weather" />
          <SlotTarget name="planner.layers" />
        </View>
        <View name="training">
          <SlotTarget name="training.panel" />
        </View>
        <View name="info">
          <Credits />
        </View>
      </aside>

      <main className="map-wrap">
        <SlotTarget name="planner.map" />
        <TopMenu>
          <ThemeToggle />
          <SlotTarget name="topbar.account" />
          <SlotTarget name="topbar.coach" />
          <ViewButtons />
        </TopMenu>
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
