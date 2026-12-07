// App settings from Vite environment variables (.env.local locally, repository secrets and
// variables on GitHub Pages). Same meaning and defaults as the original config.example.js:
// - MAPBOX_TOKEN: a public (pk.) Mapbox token. Restrict it to your site's URLs in your Mapbox account.
// - DATAGOV_API_KEY: optional. The data.gov.sg real-time weather API works without one at a lower
//   rate limit. Never put a private key here: everything in this file reaches visitors' browsers.
// - COACH_URL: the AI Coach Worker's /chat endpoint (see coach-worker/README.md). Empty shows the
//   coach as not connected. Locally: http://127.0.0.1:8788/chat
// - TELEGRAM_BOT: the coach bot's username without the @. Empty hides "Connect Telegram".
// - FIREBASE_EMULATORS: true to use the local Firebase emulators (project demo-cyclical).
// - GARMIN_PROXY_URL: new in the rebuild, the Garmin proxy used by the Training module. Empty
//   hides Garmin sync.
const env = import.meta.env;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export interface AppConfig {
  MAPBOX_TOKEN: string;
  DATAGOV_API_KEY: string;
  COACH_URL: string;
  TELEGRAM_BOT: string;
  FIREBASE_EMULATORS: boolean;
  GARMIN_PROXY_URL: string;
}

export const CFG: Readonly<AppConfig> = Object.freeze({
  MAPBOX_TOKEN: str(env.VITE_MAPBOX_TOKEN),
  DATAGOV_API_KEY: str(env.VITE_DATAGOV_API_KEY),
  COACH_URL: str(env.VITE_COACH_URL),
  TELEGRAM_BOT: str(env.VITE_TELEGRAM_BOT).replace(/^@/, ""),
  FIREBASE_EMULATORS: /^(1|true|yes)$/i.test(str(env.VITE_FIREBASE_EMULATORS)),
  GARMIN_PROXY_URL: str(env.VITE_GARMIN_PROXY_URL),
});
