// Copy this file to config.js for local use. config.js is gitignored; on GitHub Pages the
// deploy workflow writes it from the MAPBOX_TOKEN repository secret.
// - MAPBOX_TOKEN: a public (pk.) Mapbox token. Restrict it to your site's URLs in your Mapbox account.
// - DATAGOV_API_KEY: optional. The data.gov.sg real-time weather API works without one at a lower
//   rate limit. Never put a private key in a file that a public site serves.
window.APP_CONFIG = {
  MAPBOX_TOKEN: "pk.your-token-here",
  DATAGOV_API_KEY: "",
};
