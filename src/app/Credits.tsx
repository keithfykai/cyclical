// The Data and credits card, verbatim from app.html. Owned by the scaffold (static content).
import { Card } from "../shared/Card.tsx";

const ext = { target: "_blank", rel: "noopener" } as const;

export function Credits() {
  return (
    <Card collapseKey="h-credits" headingId="h-credits" title="Data and credits" step="📚" stepIcon>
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
    </Card>
  );
}
