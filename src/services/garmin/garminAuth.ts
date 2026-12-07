/**
 * Garmin Connect Personal API auth (port of run_bro src/services/garmin/garminAuth.ts).
 *
 * The user creates a Personal API key in Garmin Connect web (Settings → Personal API Key) and
 * pastes it into their account dialog. The key is exchanged for a short-lived bearer token (a JWT,
 * valid ~24h, no refresh token) by POSTing to the token endpoint with `Authorization: ApiKey <key>`.
 * When the token is close to expiry we simply exchange the key again.
 *
 * Endpoints and behaviour follow Garmin's official client:
 * https://github.com/garmin/connect-personal-api-python
 *
 * Web differences from run_bro: the key and token live in this browser's localStorage (never
 * Firestore, the coach, or the bundle), and calls go through the coach Worker's /garmin proxy
 * because Garmin rejects browser CORS preflights. Nothing here logs the key or token.
 */
import { readStorage, writeStorage } from "../../shared/storage.ts";
import { GARMIN_KEYS, garminProxyBase } from "./config.ts";

export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
export const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

/** Re-exchange the key when the token has less than this left (matches Garmin's client). */
const REFRESH_WINDOW_SECONDS = 60 * 60;

export interface GarminBearerToken {
  accessToken: string;
  expiresAt: number; // unix seconds (JWT exp claim)
}

export class GarminAuthError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "GarminAuthError";
    this.status = status;
  }
}

/** The proxy base or a friendly error when the app has no proxy configured. */
export function requireProxy(): string {
  const base = garminProxyBase();
  if (!base) throw new GarminAuthError("Garmin sync isn't configured on this site (no Garmin proxy URL).");
  return base;
}

// ─── API key ────────────────────────────────────────────────────────────────

/**
 * Persist the key. Pass keepToken when the cached token was just minted from this same key (by
 * verifyApiKey); otherwise the cached token is dropped.
 */
export function saveApiKey(apiKey: string, options: { keepToken?: boolean } = {}): void {
  const key = apiKey.trim();
  if (!key) throw new GarminAuthError("Paste your Garmin Personal API key first.");
  writeStorage(GARMIN_KEYS.apiKey, key);
  if (!options.keepToken) writeStorage(GARMIN_KEYS.token, null);
}

export function loadApiKey(): string | null {
  return readStorage(GARMIN_KEYS.apiKey);
}

export function hasApiKey(): boolean {
  return !!loadApiKey();
}

/** Masked form for display, e.g. "••••••••3f9a". */
export function maskApiKey(key: string | null): string {
  if (!key) return "";
  return `${"•".repeat(8)}${key.slice(-4)}`;
}

export function clearGarminCredentials(): void {
  writeStorage(GARMIN_KEYS.apiKey, null);
  writeStorage(GARMIN_KEYS.token, null);
}

// ─── Token exchange ─────────────────────────────────────────────────────────

function base64UrlDecode(input: string): string {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return globalThis.atob(padded);
}

/** Read the `exp` claim of a JWT without verifying it (same as Garmin's client). */
export function jwtExpiration(token: string): number {
  try {
    const payload = JSON.parse(base64UrlDecode(token.split(".")[1] ?? "")) as { exp?: unknown };
    const exp = Number(payload.exp);
    if (!Number.isFinite(exp)) throw new Error("no exp");
    return exp;
  } catch {
    throw new GarminAuthError("Garmin returned a token without an expiry. Try again later.");
  }
}

async function exchangeKey(apiKey: string): Promise<GarminBearerToken> {
  const base = requireProxy();
  let resp: Response;
  try {
    resp = await fetch(`${base}${TOKEN_PATH}`, {
      method: "POST",
      headers: { Accept: "*/*", Authorization: `ApiKey ${apiKey}` },
    });
  } catch {
    throw new GarminAuthError("Could not reach Garmin. Check your connection.");
  }

  if (resp.status === 401 || resp.status === 403) {
    throw new GarminAuthError(
      "Garmin rejected this API key. It may be expired or deleted — create a new one in Garmin Connect.",
      resp.status,
    );
  }
  if (!resp.ok) {
    throw new GarminAuthError(`Garmin token request failed (${resp.status}).`, resp.status);
  }

  // The endpoint returns the raw JWT as the response body.
  const accessToken = (await resp.text()).trim().replace(/^"|"$/g, "");
  const token: GarminBearerToken = { accessToken, expiresAt: jwtExpiration(accessToken) };
  writeStorage(GARMIN_KEYS.token, JSON.stringify(token));
  return token;
}

/** Validate a key by exchanging it once. Throws GarminAuthError on failure. */
export async function verifyApiKey(apiKey: string): Promise<GarminBearerToken> {
  const key = apiKey.trim();
  if (!key) throw new GarminAuthError("Paste your Garmin Personal API key first.");
  return exchangeKey(key);
}

/**
 * Return a bearer token with at least an hour left, exchanging the stored key if needed. Returns
 * null when no key is saved.
 */
export async function getValidAccessToken(options: { forceRefresh?: boolean } = {}): Promise<string | null> {
  const apiKey = loadApiKey();
  if (!apiKey) return null;

  if (!options.forceRefresh) {
    const raw = readStorage(GARMIN_KEYS.token);
    if (raw) {
      try {
        const cached = JSON.parse(raw) as GarminBearerToken;
        if (cached.expiresAt - Date.now() / 1000 > REFRESH_WINDOW_SECONDS) {
          return cached.accessToken;
        }
      } catch {
        // fall through and re-exchange
      }
    }
  }

  const fresh = await exchangeKey(apiKey);
  return fresh.accessToken;
}
