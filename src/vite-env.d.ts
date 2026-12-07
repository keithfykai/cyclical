/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAPBOX_TOKEN?: string;
  readonly VITE_DATAGOV_API_KEY?: string;
  readonly VITE_COACH_URL?: string;
  readonly VITE_TELEGRAM_BOT?: string;
  readonly VITE_FIREBASE_EMULATORS?: string;
  readonly VITE_GARMIN_PROXY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
