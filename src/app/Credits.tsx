// The Credits page: where the app's data comes from. Owned by the scaffold (static content).

const ext = { target: "_blank", rel: "noopener" } as const;

/** The apps and services Cyclical connects to, and what each one does. */
const WORKS_WITH: { name: string; tag: string; text: string }[] = [
  { name: "Garmin Connect", tag: "Activities and health", text: "Add your Garmin Personal API key in your profile to sync rides, runs, swims and strength sessions, with splits and GPS tracks, plus sleep, HRV, resting heart rate, Body Battery and VO2 max. They power your training score, readiness, race predictions and the coach. The key is stored encrypted with your account. Planned rides and runs also download as Garmin workout files (.fit) to copy onto your watch or Edge." },
  { name: "Telegram", tag: "Daily messages", text: "Connect the Cyclical bot from your account to get today’s session from your plan at about 5:30 every morning, with the weather. Send /today or /tomorrow any time, or /stop to unlink." },
  { name: "Zwift", tag: "Indoor rides", text: "Indoor rides suggest a similar workout from Zwift’s library, and you can download the coach’s exact session as a Zwift workout file (.zwo) to import on a Mac or PC. Zwift doesn’t offer a direct connection to apps like Cyclical yet." },
  { name: "Bike computers and watches", tag: "GPX", text: "Download any route as a GPX file to follow it on a Garmin, Wahoo, Hammerhead or other device that takes GPX routes." },
  { name: "OpenAI", tag: "AI Coach", text: "The AI Coach runs on an OpenAI model. Your messages, photos you add and your training profile are sent to it to plan and adjust your training; photos are resized and their location data removed first." },
  { name: "Google sign-in and Firebase", tag: "Your account", text: "Sign in with Google or email. Your profile, training plan, coach chat, home and saved routes are kept in your account on Google Firebase, so they follow you to any device." },
  { name: "Mapbox", tag: "Maps and routes", text: "Maps, place search, elevation and the ride and run routes are built with Mapbox." },
  { name: "data.gov.sg and LTA", tag: "Singapore data", text: "Live weather, rain, lightning, flood alerts, taxi availability, cycling paths and bicycle parking come from Singapore government open data." },
];

export function Credits() {
  return (
    <article className="credits-page" aria-labelledby="h-credits">
      <section aria-labelledby="h-works">
        <h3 id="h-works" className="credits-h">Works with</h3>
        <ul className="works">
          {WORKS_WITH.map((w) => (
            <li key={w.name}>
              <b>{w.name}</b>
              <span className="works-tag">{w.tag}</span>
              <p>{w.text}</p>
            </li>
          ))}
        </ul>
      </section>
      <h3 className="credits-h">Data sources</h3>
      <dl className="credits">
        <dt>Map, routing and search</dt>
        <dd><a href="https://www.mapbox.com/about/maps/" {...ext}>Mapbox</a>: map tiles (Mapbox GL JS), Directions API (cycling and walking profiles) for ride and run routes, Search Box API for place search, Geocoding API for naming map clicks, and Terrain-RGB tiles for elevation.</dd>
        <dt>Map data</dt>
        <dd>© <a href="https://www.openstreetmap.org/copyright" {...ext}>OpenStreetMap</a> contributors, via Mapbox.</dd>
        <dt>Weather</dt>
        <dd>2-hour and 24-hour weather forecasts and rain gauge readings from the National Environment Agency (NEA), lightning observations from the Meteorological Service Singapore (MSS), and flood alerts, all accessed through the <a href="https://data.gov.sg" {...ext}>data.gov.sg</a> real-time API.</dd>
        <dt>Getting home</dt>
        <dd>Bus stop locations from <a href="https://busrouter.sg" {...ext}>busrouter.sg</a> and live bus arrivals from <a href="https://arrivelah2.busrouter.sg" {...ext}>arrivelah</a>, both community-run services built on LTA DataMall. Taxi availability from LTA via <a href="https://data.gov.sg" {...ext}>data.gov.sg</a>. Routes home use Mapbox Directions.</dd>
        <dt>Sheltered walkways</dt>
        <dd>From the <a href="https://www.cowaymap.com/data" {...ext}>Coway Map</a> walk network, under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" {...ext}>Open Database License 1.0</a>. The app’s <code>data/sheltered-walkways.geojson</code> is derived from it and shared under the same licence. © OpenStreetMap contributors; contains information from LTA DataMall (Covered Linkway, Footpath, Pedestrian Overhead Bridge / Underpass) and HDB Existing Building (data.gov.sg) under the Singapore Open Data Licence 1.0.</dd>
        <dt>Main roads</dt>
        <dd>Trunk, primary and secondary roads from <a href="https://www.openstreetmap.org/copyright" {...ext}>OpenStreetMap</a> (© OpenStreetMap contributors, ODbL), extracted with the Overpass API. Expressways are left out.</dd>
        <dt>Cycling paths</dt>
        <dd>Cycling Path Network dataset, maintained by the Land Transport Authority (LTA).</dd>
        <dt>Bicycle parking</dt>
        <dd>Bicycle Parking records from <a href="https://datamall.lta.gov.sg" {...ext}>LTA DataMall</a> (BicycleParkingv2).</dd>
        <dt>Swimming pools and gyms</dt>
        <dd>Facility list from ActiveSG's <a href="https://activesg.gov.sg/gym-pool-crowd" {...ext}>gym and pool crowd page</a>. Locations and addresses from the SportSG Sport Facilities dataset (Sport Singapore) on <a href="https://data.gov.sg/collections/1631/view" {...ext}>data.gov.sg</a>, plus Mapbox search for Punggol.</dd>
        <dt>Fonts</dt>
        <dd>IBM Plex Sans and IBM Plex Mono, served by Google Fonts.</dd>
      </dl>
      <p className="hint">Contains information from data.gov.sg and LTA DataMall, used under the terms of the Singapore Open Data Licence. Routes are suggestions: check road conditions and rules before you ride.</p>
    </article>
  );
}
