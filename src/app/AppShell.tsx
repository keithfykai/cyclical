// The app page (app.html) layout: a top bar (logo, section tabs, theme, account, AI Coach) over one
// section at a time. The Dashboard is the default and fills the page; the map shows only in Routes,
// beside the route builder. Owned by the scaffold: it renders the skeleton with layout slots and mounts
// each module's top-level component exactly once; modules render their markup into their slots (see
// slots.tsx and ARCHITECTURE.md).
import { SlotProvider, SlotTarget } from "./slots.tsx";
import { Gear } from "../modules/gear/Gear.tsx";
import { getService, setAppState, useAppState } from "./store.ts";
import { openView } from "./views.ts";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PanelView } from "./types.ts";
import { Card } from "../shared/Card.tsx";
import { ThemeToggle } from "../theme/ThemeToggle.tsx";
import { Credits } from "./Credits.tsx";
import { Planner } from "../modules/planner/Planner.tsx";
import { Logo } from "../shared/Logo.tsx";
import { Conditions } from "../modules/conditions/Conditions.tsx";
import { LiveSession } from "../modules/live/LiveSession.tsx";
import { Coach } from "../modules/coach/Coach.tsx";
import { Account } from "../modules/account/Account.tsx";
import { Training } from "../modules/training/Training.tsx";

function Brand() {
  return (
    <header className="brand">
      <a className="brand-home" href="app.html" title="Dashboard" onClick={(e) => { e.preventDefault(); setAppState({ coachOpen: false }); openView("activities"); }}>
        <Logo />
        <div>
          <h1>Cyclical</h1>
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
      <SlotTarget name="planner.save" />
    </Card>
  );
}

const VIEWS: { key: PanelView; label: string; title: string; icon: string }[] = [
  { key: "activities", label: "Dashboard", title: "Your race, training status and stats", icon: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" },
  { key: "routes", label: "Routes", title: "Route builder, pools, weather and map layers", icon: "M4 19c3-6 5 1 8-5s5 1 8-5M5 19a1.5 1.5 0 1 0 0-.01M19 6a1.5 1.5 0 1 0 0-.01" },
  { key: "training", label: "Training", title: "Readiness, training load and trends", icon: "M3 17l5-6 4 3 6-8 3 3" },
  { key: "profile", label: "Profile", title: "Your details, preferences, race, gear and connected apps", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" },
  { key: "info", label: "Credits", title: "Where the app's data comes from", icon: "M12 11v6M12 7.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
];

/** The section tabs: in the top bar on wide screens. On phones, the menu keeps only the ones the bottom bar doesn't have. */
function ViewButtons({ className, only }: { className: string; only?: PanelView[] }) {
  const view = useAppState((s) => s.view);
  return (
    <>
      {VIEWS.filter((v) => !only || only.includes(v.key)).map((v) => (
        <button
          key={v.key} type="button" className={className} aria-current={view === v.key ? "page" : undefined}
          title={v.title} aria-controls="panel" onClick={() => openView(v.key)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={v.icon} /></svg>
          <span>{v.label}</span>
        </button>
      ))}
    </>
  );
}

/**
 * One section of the page. Every section stays mounted (hidden when not shown) so the modules
 * keep their state and map layers when you switch.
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

const ICON = {
  coach: "M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9zM19 15l.8 1.9 1.9.8-1.9.8L19 20.4l-.8-1.9-1.9-.8 1.9-.8z",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6",
};

/**
 * Phones: the main places in a bar along the bottom (Dashboard, Training, AI Coach, Routes,
 * Account); the top menu keeps the rest. Hidden on wider screens, where the top bar has them.
 */
function BottomNav() {
  const view = useAppState((s) => s.view);
  const coachOpen = useAppState((s) => s.coachOpen);
  const user = useAppState((s) => s.user);
  const icon = (key: PanelView) => (VIEWS.find((v) => v.key === key) as (typeof VIEWS)[number]).icon;
  const go = (key: PanelView) => { setAppState({ coachOpen: false }); openView(key); };
  const item = (key: string, label: string, path: string, current: boolean, onClick: () => void, pic?: ReactNode) => (
    <button key={key} type="button" className="bn-item" aria-current={current ? "page" : undefined} onClick={onClick}>
      {pic ?? <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>}
      <span>{label}</span>
    </button>
  );
  const initial = user ? ((user.displayName || user.email || "?").trim()[0] || "?").toUpperCase() : "";
  return (
    <nav className="bottom-nav" aria-label="Main">
      {item("activities", "Dashboard", icon("activities"), view === "activities" && !coachOpen, () => go("activities"))}
      {item("training", "Training", icon("training"), view === "training" && !coachOpen, () => go("training"))}
      {item("coach", "AI Coach", ICON.coach, coachOpen, () => setAppState({ coachOpen: !coachOpen }))}
      {item("routes", "Routes", icon("routes"), view === "routes" && !coachOpen, () => go("routes"))}
      {item("profile", "Profile", ICON.account, view === "profile" && !coachOpen, () => go("profile"),
        user ? (user.photoURL ? <img className="bn-avatar" src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : <span className="bn-avatar" aria-hidden="true">{initial}</span>) : undefined)}
    </nav>
  );
}

export function AppShell() {
  const view = useAppState((s) => s.view);
  // The page layout follows the section: only Routes has the map (styles/app.css, body[data-view]).
  useEffect(() => { document.body.dataset.view = view; }, [view]);
  return (
    <SlotProvider>
      <header className="topbar">
        <Brand />
        <nav className="tabs" aria-label="Sections"><ViewButtons className="tab" /></nav>
        <TopMenu>
          <ThemeToggle />
          <SlotTarget name="topbar.account" />
          <SlotTarget name="topbar.coach" />
          <ViewButtons className="account-btn view-btn" only={["info"]} />
        </TopMenu>
      </header>

      <div className="panel" id="panel">
        <View name="activities">
          <SlotTarget name="activities.feed" />
        </View>
        <View name="routes">
          <SlotTarget name="planner.form" />
          <SlotTarget name="planner.pools" />
          <ResultsCard />
          <SlotTarget name="planner.saved" />
          <SlotTarget name="conditions.home" />
          <SlotTarget name="conditions.weather" />
          <SlotTarget name="planner.layers" />
        </View>
        <View name="training">
          <div className="page-head"><h2>Training</h2><p className="hint">Your plan, then readiness, load, trends, predictions and records from your devices.</p></div>
          <SlotTarget name="training.plan" />
          <h3 className="tp-section-h">Your data</h3>
          <SlotTarget name="training.panel" />
        </View>
        <View name="profile">
          <div className="page-head"><h2>Profile</h2><p className="hint">The coach reads this every chat. Saved to your account when you’re signed in.</p></div>
          <div className="pf-page">
            <section className="card pf-card" aria-labelledby="pf-h-personal">
              <h3 className="pf-card-h" id="pf-h-personal">Personal details and account</h3>
              <SlotTarget name="profile.account" />
              <SlotTarget name="profile.personal" />
            </section>
            <section className="card pf-card" aria-labelledby="pf-h-prefs">
              <h3 className="pf-card-h" id="pf-h-prefs">Preferences</h3>
              <SlotTarget name="profile.preferences" />
            </section>
            <section className="card pf-card" aria-labelledby="pf-h-race">
              <h3 className="pf-card-h" id="pf-h-race">Race</h3>
              <SlotTarget name="profile.race" />
            </section>
            <section className="card pf-card" aria-labelledby="pf-h-gear">
              <h3 className="pf-card-h" id="pf-h-gear">Gear</h3>
              <SlotTarget name="profile.gear" />
            </section>
            <section className="card pf-card pf-wide-card" aria-labelledby="pf-h-apps">
              <h3 className="pf-card-h" id="pf-h-apps">Connected apps and devices</h3>
              <SlotTarget name="profile.connections" />
            </section>
          </div>
        </View>
        <View name="info">
          <div className="page-head"><h2 id="h-credits">Credits</h2><p className="hint">Where Cyclical's maps, weather, routes and facilities data come from.</p></div>
          <Credits />
        </View>
      </div>

      <main className="map-wrap" aria-label="Map">
        <SlotTarget name="planner.map" />
        <SlotTarget name="planner.gyms" />
        <SlotTarget name="planner.legend" />
        <SlotTarget name="training.overlay" />
      </main>
      <BottomNav />
      <SlotTarget name="account.dialog" />
      <SlotTarget name="coach.panel" />

      {/* Module roots: each mounted once, rendering into its slots. */}
      <Planner />
      <Conditions />
      <LiveSession />
      <Coach />
      <Account />
      <Training />
      <Gear />
    </SlotProvider>
  );
}
