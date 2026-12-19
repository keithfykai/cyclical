// Landing page. Started as a port of the original index.html body (CSS in landing.css, extracted
// verbatim); the copy leads with the home dashboard, then the coach, devices, routes and setup.
import { Logo } from "../shared/Logo.tsx";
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
          <Logo />
          <span>Cyclical</span>
        </a>
        <nav className="nav-links" aria-label="Page">
          <a href="#dashboard">Dashboard</a>
          <a href="#coach">AI Coach</a>
          <a href="#devices">Devices</a>
          <a href="#features">Routes</a>
          <a href="#how">How it works</a>
          <ThemeToggle />
          <a className="btn btn-primary" href="app.html">Open the app</a>
        </nav>
      </div>

      <div className="wrap hero" id="top">
        <div>
          <p className="eyebrow">Running, cycling, swimming and triathlon · Singapore</p>
          <h1>Your training, your recovery <em>and your next route.</em></h1>
          <p className="lede">Cyclical brings your workouts, sleep and recovery from Garmin, COROS, WHOOP and more into one dashboard, plans your season to race day with an AI coach that adapts to the training you actually do, and builds ride and run routes across Singapore that check the weather and get you home.</p>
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
              <li>Save up to 50 routes to your account</li>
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
            <p>Sign in with Google or email to keep your profile, plan, coach chats, gear, saved routes and device connections on every device. Routes and weather work without signing in; the AI Coach needs an account.</p>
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
          <h2>A coach that plans your season and keeps up with you.</h2>
          <p className="section-lede">Pick your race, from a 10K to an IRONMAN 70.3, and the coach maps out the season (base, build, peak and taper), then plans each week day by day around your hours, your recovery and NEA's 4-day outlook. Chat with it like ChatGPT; each day starts a fresh chat and past ones are kept.</p>
          <ul className="checks">
            <li><span className="tick">1</span><div><b>Adapts to what you really do</b><span>After each synced workout, extra or missed, it suggests changes to the days ahead. Nothing changes until you tap Accept.</span></div></li>
            <li><span className="tick">2</span><div><b>Plans you can do</b><span>Each session builds the route, finds a pool or a gym, or downloads as a Garmin or Zwift workout.</span></div></li>
            <li><span className="tick">3</span><div><b>Indoors or out, your call</b><span>Tell it you prefer the trainer or the treadmill, and it plans structured indoor sessions with power targets.</span></div></li>
            <li><span className="tick">4</span><div><b>Safe by design</b><span>It sticks to training, reads screenshots with location data removed, and points you to a doctor or physio for warning signs.</span></div></li>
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
        <h2>Your training, readable at a glance.</h2>
        <p className="section-lede">Cyclical opens on your day: how your training is going, how recovered you are, what's planned this week and how your body is responding, from whichever devices you use.</p>

        <div className="grid">
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg></div>
            <h3>Three rings</h3>
            <p>A training score built from every workout, your readiness today, and a live countdown to race day, each with a plain-words verdict.</p>
            <ul>
              <li>Tap a ring for what drives it</li>
              <li>Today's session and the best dry window</li>
              <li>Race predictions as your fitness builds</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /><path d="m9 15 2 2 4-4" /></svg></div>
            <h3>This week, day by day</h3>
            <p>Monday to Sunday with each session's sport, distance and time, ticked off as your workouts sync, and missed ones marked.</p>
            <ul>
              <li>Hours done against the plan</li>
              <li>Tap a day for its details and workout files</li>
              <li>Send the week to your watch through Intervals.icu</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M3 12h4l2-5 4 10 2-5h6" /></svg></div>
            <h3>Health at a glance</h3>
            <p>Sleep, HRV, resting heart rate, VO2 max and your week's distance, each compared with your own normal, the way WHOOP and Oura do it.</p>
            <ul>
              <li>"Below usual" or "Elevated" in plain words</li>
              <li>Seven days of bars, with your normal marked</li>
              <li>Training load and trends on the Training page</li>
            </ul>
          </article>

          <article className="card wide">
            <div>
              <div className="ico"><svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg></div>
              <h3>Training load, calendar and activities</h3>
              <p>Twelve weeks of load by sport with your optimal range, a month of planned and done sessions side by side, and every activity with its splits and GPS track.</p>
            </div>
            <ul>
              <li>Acute-to-chronic ratio gauge</li>
              <li>Month totals and your streak</li>
              <li>Splits and maps from the original files</li>
            </ul>
          </article>

          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="6" cy="17" r="3.5" /><circle cx="18" cy="17" r="3.5" /><path d="M6 17l4-8h5l3 8M10 9 8.5 6H7" /></svg></div>
            <h3>Gear that counts its kilometres</h3>
            <p>Add your bike, running shoes and wetsuit. Synced workouts count towards them, and Cyclical tells you when your shoes are nearly due.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

// The devices Cyclical connects to (directly, or through Intervals.icu), and how workouts reach them.
function DevicesSection() {
  return (
    <section id="devices">
      <div className="wrap">
        <p className="kicker">Works with your devices</p>
        <h2>Garmin, COROS, WHOOP and more.</h2>
        <p className="section-lede">Connect Garmin directly, or connect Intervals.icu to bring in almost everything else. Your keys are stored encrypted with your account, so every device you sign in on can sync.</p>
        <div className="grid">
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="3" /><path d="M10 6h4M12 18h.01" /></svg></div>
            <h3>Garmin Connect</h3>
            <p>Rides, runs, swims and strength with splits and GPS tracks, plus sleep, HRV, resting heart rate, Body Battery and VO2 max.</p>
          </article>
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><path d="M4 12h4l3-7 3 14 3-7h3" /></svg></div>
            <h3>Intervals.icu</h3>
            <p>One connection for COROS, Polar, Suunto, Wahoo, Zwift and Huawei workouts, and WHOOP and Oura sleep, HRV and resting heart rate.</p>
            <ul>
              <li>Workouts Garmin also sends count once</li>
              <li>Apple Health through the HealthFit app</li>
            </ul>
          </article>
          <article className="card">
            <div className="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" /><path d="M12 9v3l2 2M9 2h6M9 22h6" /></svg></div>
            <h3>Workouts on your watch</h3>
            <p>Download any planned ride or run as a Garmin workout file, or send the week to Intervals.icu, which can put it on your Garmin, COROS, Wahoo or Zwift.</p>
          </article>
          <article className="card wide">
            <div>
              <div className="ico"><svg viewBox="0 0 24 24"><path d="M21 4 3 11l6 2 2 6 3-4 5 4z" /></svg></div>
              <h3>Zwift and Telegram</h3>
              <p>Indoor rides suggest a matching Zwift workout or download as a .zwo file, and the Cyclical bot sends today's session to Telegram every morning at about 5:30.</p>
            </div>
            <ul>
              <li>Indoor sessions with power targets</li>
              <li>/today and /tomorrow any time</li>
              <li>GPX routes for any bike computer</li>
            </ul>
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
          <li><b>Sign in and connect your devices</b><span>Add Garmin or Intervals.icu in Profile, plus your home address and your gear.</span></li>
          <li><b>Pick your race and plan</b><span>Choose your race and tap Plan my training: the coach maps your season and plans this week.</span></li>
          <li><b>Train, and let it adapt</b><span>Do the sessions or your own. After each sync the coach suggests changes, and you accept the ones you like.</span></li>
        </ol>
        <div className="sources" aria-label="Data sources">
          <span>Garmin Connect</span><span>Intervals.icu</span><span>Triathlon Singapore races</span><span>LTA cycling paths</span><span>Mapbox</span><span>data.gov.sg weather</span><span>NEA outlook</span><span>SportSG facilities</span><span>arrivelah bus times</span>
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
          <p>It runs in your browser, and installs on your iPhone home screen like an app. Routes and weather work without an account; sign in for the AI Coach and your devices.</p>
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
        <p>Routes come from Mapbox and LTA data, and elevation totals are estimates, so check any route before you ride or run it. Cyclical is built for running, cycling, swimming and triathlon training, from 5K to marathon and up to IRONMAN distance, and is not affiliated with Garmin, Intervals.icu, WHOOP, COROS, Zwift, IRONMAN or any race organiser.</p>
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
        <CoachSection />
        <DevicesSection />
        <Features />
        <HowItWorks />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
