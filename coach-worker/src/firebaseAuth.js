// Firebase ID token verification with WebCrypto, no libraries.
//
// The app sends "Authorization: Firebase <ID token>" (the signed-in user's getIdToken()). We
// check it the way the Firebase Admin SDK does:
//   - RS256 only (alg none and HS* are refused), signed by one of Google's securetoken keys,
//     matched on kid. The keys are cached per their Cache-Control max-age.
//   - aud == FIREBASE_PROJECT_ID, iss == https://securetoken.google.com/<project>,
//     exp in the future, iat and auth_time not in the future (300 s skew), sub a non-empty
//     string of at most 128 characters (it becomes the uid).
// Local testing only: with FIREBASE_AUTH_EMULATOR="1" AND a "demo-" project id, the Auth
// emulator's unsigned tokens (alg "none") are accepted after the same claim checks.
// Tokens are never logged.

export const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const SKEW_SECONDS = 300;
const MAX_TOKEN_CHARS = 4096;
const DEFAULT_MAX_AGE = 3600;
const MIN_REFETCH_MS = 60_000; // an unknown kid refetches the key set at most once a minute

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

// Module-level JWKS cache: { keys: Map<kid, CryptoKey>, expiresAt, fetchedAt }.
let jwksCache = null;

/** Tests only: forget the cached key set. */
export function resetJwksCache() {
  jwksCache = null;
}

/** The token from an "Authorization: Firebase <token>" header, or null for any other scheme. */
export function firebaseTokenFromHeader(value) {
  if (typeof value !== "string") return null;
  const m = /^Firebase\s+(\S+)\s*$/i.exec(value);
  return m ? m[1] : null;
}

/** Does the header use the Firebase scheme (with or without a token)? */
export function isFirebaseAuth(value) {
  return typeof value === "string" && /^Firebase(\s|$)/i.test(value);
}

/** Is the emulator bypass on? Both the flag and a demo- project are required. */
export function emulatorBypass(env) {
  return !!env && env.FIREBASE_AUTH_EMULATOR === "1" && typeof env.FIREBASE_PROJECT_ID === "string" && env.FIREBASE_PROJECT_ID.startsWith("demo-");
}

function b64urlBytes(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s)) throw new AuthError("Malformed token.");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson(s) {
  try {
    const v = JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    return v;
  } catch {
    throw new AuthError("Malformed token.");
  }
}

function maxAgeSeconds(cacheControl) {
  const m = /max-age=(\d+)/i.exec(cacheControl || "");
  return m ? Number(m[1]) : DEFAULT_MAX_AGE;
}

async function loadJwks(fetchImpl, nowMs) {
  let res;
  try {
    res = await fetchImpl(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new AuthError("Sign-in keys are unavailable right now.", 503);
  }
  if (!res.ok) throw new AuthError("Sign-in keys are unavailable right now.", 503);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new AuthError("Sign-in keys are unavailable right now.", 503);
  }
  const keys = new Map();
  for (const jwk of Array.isArray(body && body.keys) ? body.keys : []) {
    if (!jwk || jwk.kty !== "RSA" || typeof jwk.kid !== "string") continue;
    try {
      const key = await crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
      keys.set(jwk.kid, key);
    } catch {
      // skip a key we can't import
    }
  }
  jwksCache = { keys, fetchedAt: nowMs, expiresAt: nowMs + maxAgeSeconds(res.headers.get("cache-control")) * 1000 };
  return jwksCache;
}

async function keyForKid(kid, fetchImpl, nowMs) {
  let cache = jwksCache;
  if (!cache || nowMs >= cache.expiresAt) cache = await loadJwks(fetchImpl, nowMs);
  if (cache.keys.has(kid)) return cache.keys.get(kid);
  // Google may have rotated keys before our cache expired: refetch, but not on every request.
  if (nowMs - cache.fetchedAt >= MIN_REFETCH_MS) {
    cache = await loadJwks(fetchImpl, nowMs);
    if (cache.keys.has(kid)) return cache.keys.get(kid);
  }
  throw new AuthError("Unknown signing key.");
}

/**
 * Verify a Firebase ID token. Resolves to { uid, claims }; rejects with AuthError (status 401,
 * or 503 when the project isn't configured or Google's keys can't be fetched).
 * opts.fetchImpl and opts.now (ms) are injectable for tests.
 */
export async function verifyIdToken(token, env, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const nowMs = opts.now ? opts.now() : Date.now();
  const project = env && env.FIREBASE_PROJECT_ID;
  if (typeof project !== "string" || !project) throw new AuthError("Sign-in isn't configured on the coach server.", 503);
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_CHARS) throw new AuthError("Missing or malformed token.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new AuthError("Malformed token.");
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);

  if (header.alg === "RS256") {
    if (typeof header.kid !== "string" || !header.kid) throw new AuthError("Token has no key id.");
    const key = await keyForKid(header.kid, fetchImpl, nowMs);
    const sig = b64urlBytes(parts[2]);
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    let ok = false;
    try {
      ok = await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, sig, data);
    } catch {
      ok = false;
    }
    if (!ok) throw new AuthError("Bad token signature.");
  } else if (header.alg === "none" && emulatorBypass(env)) {
    // Auth emulator token (local testing only): no signature to check.
  } else {
    throw new AuthError("Unsupported token algorithm.");
  }

  const now = Math.floor(nowMs / 1000);
  if (claims.aud !== project) throw new AuthError("Token is for another project.");
  if (claims.iss !== `https://securetoken.google.com/${project}`) throw new AuthError("Token has the wrong issuer.");
  if (typeof claims.exp !== "number" || claims.exp <= now) throw new AuthError("Token has expired.");
  if (typeof claims.iat !== "number" || claims.iat > now + SKEW_SECONDS) throw new AuthError("Token was issued in the future.");
  if (typeof claims.auth_time !== "number" || claims.auth_time > now + SKEW_SECONDS) throw new AuthError("Token has a bad auth_time.");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128) throw new AuthError("Token has no subject.");
  return { uid: claims.sub, claims };
}
