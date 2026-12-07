// Landing page. Started as a port of the original index.html body (CSS in landing.css, extracted
// verbatim); the copy now leads with the Garmin home dashboard, then routes, the coach and setup.
import { ThemeToggle } from "../theme/ThemeToggle.tsx";
import { CFG } from "../config.ts";
import { HERO_MAP_SIZE, HERO_ROUTE, heroMapUrl } from "./heroRoute.ts";

const ARROW = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);

function Header() {
  return (
    <header className="top">
      <div className="wrap nav">
        <a className="mark" href="#top" aria-label="Cyclical home">
          {/* The app's finisher's medal stamped C for Cyclical (not the IRONMAN trademark). */}
          <svg viewBox="0 0 40 44" aria-hidden="true">
            <path d="M9 2h8l5 13h-8zM31 2h-8l-5 13h8z" fill="#f2f2f5" />
            <circle cx="20" cy="27" r="15" fill="#fc4c02" />
            <circle cx="20" cy="27" r="12" fill="none" stroke="#fff" strokeWidth="1.5" />
            <text x="20" y="32.4" textAnchor="middle" fontFamily="IBM Plex Sans, sans-serif" fontWeight="700" fontSize="15" fill="#fff">C</text>
          </svg>
          <span>Cyclical</span>
        </a>
        <nav className="nav-links" aria-label="Page">
          <a href="#dashboard">Dashboard</a>
          <a href="#features">Routes</a>
          <a href="#coach">AI Coach</a>
          <a href="#how">How it works</a>
          <ThemeToggle />
          <a className="btn btn-primary" href="app.html">Open the app</a>
        </nav>
      </div>

      <div className="wrap hero" id="top">
        <div>
          <p className="eyebrow">Running, cycling, swimming and triathlon · Singapore</p>
          <h1>Your training, your recovery <em>and your next route.</em></h1>
          <p className="lede">Cyclical brings your Garmin activities and health data into one dashboard, plans your week with an AI coach, and builds ride and run routes across Singapore that check the weather on the way and get you home.</p>
          <div className="cta-row">
            <a className="btn btn-primary" href="app.html">
              Open Cyclical
              {ARROW}
            </a>
            <a className="btn btn-ghost" href="#coach">Meet the AI Coach</a>
          </div>
          <ul className="disciplines" aria-label="Activities">
            <li><span aria-hidden="true">🚴</span> Ride</li>
            <li><span aria-hidden="true">🏃</span> Run</li>
            <li><span aria-hidden="true">🏊</span> Swim</li>
            <li><span aria-hidden="true">🏋️</span> Gym</li>
          </ul>
        </div>

        <HeroMap />
      </div>
    </header>
  );
}

/**
 * The hero map: a real Mapbox map of the example loop (one static image, fixed size, dark or light
 * to match the site), or the original illustration when no Mapbox token is configured.
 */
function HeroMap() {
  const token = CFG.MAPBOX_TOKEN;
  const { width, height } = HERO_MAP_SIZE;
  const label = `Map of a ${HERO_ROUTE.distanceKm} km cycling loop from East Coast Park to Bedok Jetty, Singapore`;
  return (
    <div className={token ? "preview preview-map" : "preview"} role="img" aria-label={token ? label : "Illustration of a loop route on a dark map, with distance, climb and weather shown"}>
      {token ? (
        <>
          <img className="map-img map-dark" src={heroMapUrl(token, "dark")} width={width} height={height} alt="" decoding="async" fetchPriority="high" />
          <img className="map-img map-light" src={heroMapUrl(token, "light")} width={width} height={height} alt="" decoding="async" />
        </>
      ) : (
        <>
          <svg className="map" viewBox="0 0 500 440" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              <defs>
                <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
                  <path d="M28 0H0V28" fill="none" stroke="#2a2a30" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="500" height="440" fill="url(#grid)" />
              {/* Coast and park shapes */}
              <path d="M0 360 C80 340 140 380 230 368 S390 330 500 352 V440 H0Z" fill="#162232" />
              <path d="M60 90 C110 60 170 80 180 130 S120 200 80 170 S30 120 60 90Z" fill="#1b2a1f" />
              <path d="M330 70 C380 50 440 80 430 130 S360 160 340 130 S300 90 330 70Z" fill="#1b2a1f" />
              {/* Faint cycling network */}
              <g fill="none" stroke="#fc4c02" strokeOpacity=".22" strokeWidth="2" strokeLinecap="round">
                <path d="M20 250 C90 240 120 210 190 214 S300 260 360 240 S460 200 490 210" />
                <path d="M140 40 C150 120 130 200 160 300" />
                <path d="M300 20 C290 110 330 170 320 330" />
                <path d="M40 320 C120 300 200 330 270 300" />
                <path d="M380 260 C420 300 440 300 480 290" />
              </g>
              {/* The route: orange on cycling paths, light on roads */}
              <path
                className="route-line"
                d="M196 300 C170 260 150 230 162 190 C176 140 220 110 270 112 C320 114 352 140 356 182 C360 226 340 262 304 286 C270 308 228 318 196 300Z"
                fill="none" stroke="#fc4c02" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"
              />
              <path d="M270 112 C320 114 352 140 356 182" fill="none" stroke="#d0d0d8" strokeWidth="6" strokeLinecap="round" opacity=".9" className="route-line" />
              {/* Bail-out bus stop */}
              <g transform="translate(347 238)">
                <circle r="11" fill="#141417" stroke="#6aa5ff" strokeWidth="2" />
                <text y="4" textAnchor="middle" fontSize="11">🚏</text>
              </g>
              {/* Start pin */}
              <g transform="translate(196 300)">
                <circle r="15" fill="#fc4c02" stroke="#fff" strokeWidth="3" />
                <text y="5" textAnchor="middle" fontFamily="IBM Plex Sans, sans-serif" fontWeight="700" fontSize="14" fill="#fff">S</text>
              </g>
            </svg>

        </>
      )}
          <div className="chip chip-weather">
            <span className="ic" aria-hidden="true">💚</span>
            <div><span className="chip-label">Today's readiness</span><b>78 · Ready</b><small>HRV in your usual range · 7 h 40 m sleep</small></div>
          </div>
          <div className="chip chip-stats">
            <div><span className="chip-label">Distance</span><b>{token ? `${HERO_ROUTE.distanceKm} km` : "30.4 km"}</b></div>
            <span className="bar"></span>
            <div><span className="chip-label">{token ? "Time" : "Climb"}</span><b>{token ? `~${HERO_ROUTE.minutes} min` : "120 m"}</b></div>
            <span className="bar"></span>
            <div><span className="chip-label">{token ? "Route" : "On paths"}</span><b>{token ? "Coast loop" : "31%"}</b></div>
          </div>
    </div>
  );
}

function Features() {
  return (
    <section id="features">
      <div className="wrap">
        <p className="kicker">Routes, weather and the way home</p>
        <h2>More than a line on a map.</h2>
        <p className="section-lede">Open Routes to build a ride or run from your door. Cyclical also checks the sky, finds a pool or a gym, and shows you the way back.</p>

        <div className="grid">
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></svg></div>
            <h3>Routes built to your target</h3>
            <p>Set a distance and an optional climb, and get loops or point-to-point routes. The app builds several and shows the 3 best.</p>
            <ul>
              <li>Rides favour LTA's cycling path network</li>
              <li>Separate profiles for rides and runs</li>
              <li>Climbs like Mount Faber when you want them</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M7 17a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 8.5 3.8 3.8 0 0 1 17 17Z" /><path d="m12 13-2 4h3l-2 4" /></svg></div>
            <h3>Live weather along the way</h3>
            <p>Forecasts are matched to the areas your route passes, and live readings refresh every 2 minutes.</p>
            <ul>
              <li>Lightning within 10 km, with a shelter warning</li>
              <li>Nearest rain gauges along the route</li>
              <li>Island-wide flood alerts</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-6h4v6" /></svg></div>
            <h3>A way home, planned</h3>
            <p>Save your home once in your profile. From the finish, the app plans the ride or run home and shows the transport nearby.</p>
            <ul>
              <li>Live bus arrivals and how full each bus is</li>
              <li>Free taxis within 1 km</li>
              <li>Bus stops along the route, if you need to stop early</li>
            </ul>
          </article>

          <article className="card wide">
            <div>
              <div className="ico"><svg viewBox="0 0 24 24"><path d="M2 16c2 0 2-1.5 4-1.5S8 16 10 16s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5" /><path d="M2 20c2 0 2-1.5 4-1.5S8 20 10 20s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5" /><circle cx="15" cy="6" r="2" /><path d="m6 12 4-4 3 2 3-2" /></svg></div>
              <h3>Swim and strength days, too</h3>
              <p>Swim mode lists the nearest public pools. A separate list shows ActiveSG gyms. Each one links to ActiveSG's crowd page, so you can see how busy it is before you go.</p>
            </div>
            <ul>
              <li>26 public pools and 31 ActiveSG gyms</li>
              <li>Sorted by distance from where you are</li>
              <li>One tap to ActiveSG's crowd page</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg></div>
            <h3>Synced across devices</h3>
            <p>Sign in with Google or email to keep your profile, plan, coach chat, home and Garmin connection on every device. Routes, weather and the coach also work without signing in.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

function CoachSection() {
  return (
    <section className="coach" id="coach">
      <div className="wrap coach-grid">
        <div>
          <p className="kicker">AI Coach</p>
          <h2>A training week that plans around the weather.</h2>
          <p className="section-lede">Tell the coach your race, whether it's a 10K, a marathon, a gran fondo, an open-water swim or a triathlon, plus your hours and your current long sessions. It reads NEA's 4-day outlook and your Garmin recovery, and plans your week with long and hard sessions on dry mornings you're ready for.</p>
          <ul className="checks">
            <li><span className="tick">1</span><div><b>Plans you can ride</b><span>Each session has a button that builds the route, finds a pool or finds a gym.</span></div></li>
            <li><span className="tick">2</span><div><b>Reads your screenshots</b><span>Attach a Strava or Garmin screenshot. The coach compares it with the plan and ticks the session off. Location data is removed from the photo before it's sent.</span></div></li>
            <li><span className="tick">3</span><div><b>Adjusts when life happens</b><span>If you're tired or sore, or rain is coming, it changes only the days ahead and keeps what you've done. For warning signs, it points you to a physio or doctor.</span></div></li>
          </ul>
        </div>

        <div className="week" aria-label="Example of a training week from the coach">
          <div className="week-head"><b>This week</b><span className="chip-label" style={{ color: "var(--muted)" }}>Example plan</span></div>
          <div className="day done"><span className="d">Mon ✓</span><span className="s">Easy run<small>8 km · conversational pace</small></span><span className="w" aria-hidden="true">☀️</span></div>
          <div className="day"><span className="d">Tue</span><span className="s">Swim technique<small>2 km · drills and steady 100s</small></span><span className="btn-sm">Find a pool</span></div>
          <div className="day"><span className="d">Wed</span><span className="s">Gym strength<small>45 min · legs and core</small></span><span className="btn-sm">Find a gym</span></div>
          <div className="day"><span className="d">Thu</span><span className="s">Tempo ride<small>40 km · 2 × 15 min hard</small></span><span className="w" aria-hidden="true">🌦️</span></div>
          <div className="day"><span className="d">Sat</span><span className="s">Long brick<small>80 km ride + 5 km run</small></span><span className="btn-sm">Build ride leg</span></div>
        </div>
      </div>
    </section>
  );
}

// The home dashboard (Garmin): what the app opens on. Reuses the feature-grid styles.
function DashboardSection() {
  return (
    <section id="dashboard">
      <div className="wrap">
        <p className="kicker">Your home dashboard</p>
        <h2>Everything Garmin knows, on one page.</h2>
        <p className="section-lede">Connect Garmin once and Cyclical opens on your day: how recovered you are, what's planned, how your training is building, and every ride, run and swim.</p>

        <div className="grid">
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg></div>
            <h3>Today, at a glance</h3>
            <p>A readiness score from your own baseline, today's planned session, and the weather near home with the best dry window.</p>
            <ul>
              <li>Ready, Moderate or Recover, with advice</li>
              <li>Plan this route or find a pool in one tap</li>
              <li>Lightning and rain checked for you</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M3 12h4l2-5 4 10 2-5h6" /></svg></div>
            <h3>Health cards</h3>
            <p>Sleep, HRV, Body Battery, resting heart rate, stress, and steps with intensity minutes, each with a 7-day trend.</p>
            <ul>
              <li>Compared with your usual range, not an average</li>
              <li>Sleep stages and sleep debt</li>
              <li>Tap for 7, 30 or 90 days</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg></div>
            <h3>Training load</h3>
            <p>Twelve weeks of load by sport with your optimal range shaded, so you can see when you're building well and when you're overdoing it.</p>
            <ul>
              <li>Acute-to-chronic ratio gauge</li>
              <li>Load focus: low aerobic, high aerobic, anaerobic</li>
              <li>A hint for what's missing</li>
            </ul>
          </article>

          <article className="card wide">
            <div>
              <div className="ico"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /><path d="m9 15 2 2 4-4" /></svg></div>
              <h3>Calendar and activities</h3>
              <p>A month of planned and done sessions side by side, ticked off as Garmin syncs. Every activity has its stats, and recent runs and rides open with 1 km splits and the GPS track on the map.</p>
            </div>
            <ul>
              <li>Planned, done and missed at a glance</li>
              <li>Month totals and your streak</li>
              <li>Splits and maps from the original Garmin files</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></div>
            <h3>Your key, on every device</h3>
            <p>Paste your Garmin Personal API key once in your profile. It's saved to your account, encrypted on Cyclical's server, and never shown again, so any device you sign in on can sync.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how">
      <div className="wrap">
        <p className="kicker">How it works</p>
        <h2>Set up once, then just train.</h2>
        <ol className="steps">
          <li><b>Sign in and connect Garmin</b><span>Paste your Garmin Personal API key once in your profile, and add your home address.</span></li>
          <li><b>Check your day</b><span>See your readiness, today's session, your health trends, training load and calendar.</span></li>
          <li><b>Plan and go</b><span>Ask the coach for a week, then build the route, find a pool or a gym for each session and head out.</span></li>
        </ol>
        <div className="sources" aria-label="Data sources">
          <span>Garmin Connect</span><span>LTA cycling paths</span><span>Mapbox</span><span>data.gov.sg weather</span><span>NEA outlook</span><span>SportSG facilities</span><span>arrivelah bus times</span>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section style={{ paddingTop: 0 }}>
      <div className="wrap">
        <div className="final">
          <h2>Train smarter around the island.</h2>
          <p>It runs in your browser. Routes, weather and the coach work without an account; sign in to bring in Garmin.</p>
          <a className="btn btn-primary" href="app.html">
            Open Cyclical
            {ARROW}
          </a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer>
      <div className="wrap foot">
        <p>Routes come from Mapbox and LTA data, and elevation totals are estimates, so check any route before you ride or run it. Cyclical is built for running, cycling, swimming and triathlon training, from 5K to marathon and up to IRONMAN distance, and is not affiliated with Garmin, IRONMAN or any race organiser.</p>
        <nav aria-label="Footer">
          <a href="app.html">App</a>
          <a href="https://github.com/keithfykai/cyclical">GitHub</a>
        </nav>
      </div>
    </footer>
  );
}

export function Landing() {
  return (
    <>
      <Header />
      <main>
        <DashboardSection />
        <Features />
        <CoachSection />
        <HowItWorks />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
