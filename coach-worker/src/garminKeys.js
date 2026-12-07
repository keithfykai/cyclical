// Garmin Personal API keys stored per signed-in account, encrypted on the Worker.
//
// GET/PUT/DELETE /garmin-key manage the key; the /garmin proxy (src/garmin.js) uses it when the
// app sends "Authorization: Firebase <ID token>". Browsers never see the key or the Garmin token
// again after saving it.
//
// Storage (KV binding GARMIN_KV, keys prefixed "garmin:"):
//   garmin:key:<uid>    {v:1, iv, ct, last4, savedAt}  ct = AES-GCM-256(apiKey), AAD = uid
//   garmin:token:<uid>  {v:1, iv, ct, exp}             ct = AES-GCM-256(Garmin JWT), AAD = uid + ":token",
//                                                      expirationTtl = exp - now - 3600 (min 60)
// The AES key is derived from the GARMIN_KEY_SECRET Worker secret (base64, >= 32 bytes) with
// HKDF-SHA256, a fixed salt (HKDF_SALT, below) and info "cyclical-garmin-key-v1". Changing the
// secret or the salt makes every stored key unreadable (users would paste their key again).
//
// Nothing here logs or returns the key, the Garmin token or the Firebase token.
import { GARMIN_BASE_URL, GARMIN_TOKEN_PATH } from "./garmin.js";
import { AuthError, firebaseTokenFromHeader, verifyIdToken } from "./firebaseAuth.js";

export const HKDF_INFO = "cyclical-garmin-key-v1";
// Fixed forever: part of the stored format.
export const HKDF_SALT = "cyclical-garmin-key-salt-v1";
export const MAX_KEY_CHARS = 512;
const MAX_BODY_CHARS = 4096;
const REFRESH_WINDOW_SECONDS = 3600;
const MIN_TTL_SECONDS = 60;

export const keyRecordName = (uid) => `garmin:key:${uid}`;
export const tokenRecordName = (uid) => `garmin:token:${uid}`;

/** An error that maps straight to a JSON {error} response. */
export class GarminKeyError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "GarminKeyError";
    this.status = status;
    this.code = code;
  }
}

// ─── Encryption ──────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** The raw secret bytes, or null when GARMIN_KEY_SECRET is missing, not base64 or < 32 bytes. */
function secretBytes(secret) {
  if (typeof secret !== "string") return null;
  const s = secret.replace(/\s+/g, "");
  if (!s || !/^[A-Za-z0-9+/]+=*$/.test(s)) return null;
  try {
    const bytes = b64ToBytes(s);
    return bytes.length >= 32 ? bytes : null;
  } catch {
    return null;
  }
}

const aesKeys = new Map(); // secret string -> Promise<CryptoKey>

/** The AES-GCM-256 key derived from the secret (cached per secret). Throws 503 if unusable. */
export function aesKeyFromSecret(secret) {
  const raw = secretBytes(secret);
  if (!raw) throw new GarminKeyError(503, "not_configured");
  if (!aesKeys.has(secret)) {
    aesKeys.set(secret, (async () => {
      const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
      return crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT), info: enc.encode(HKDF_INFO) },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })());
  }
  return aesKeys.get(secret);
}

/** Encrypt a string: { iv, ct } (base64), with `aad` as additional authenticated data. */
export async function encryptString(secret, plaintext, aad) {
  const key = await aesKeyFromSecret(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(plaintext));
  return { iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
}

/** Decrypt { iv, ct }; throws if the AAD differs, the data was changed or the secret changed. */
export async function decryptString(secret, { iv, ct }, aad) {
  const key = await aesKeyFromSecret(secret);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(iv), additionalData: enc.encode(aad) }, key, b64ToBytes(ct));
  return dec.decode(pt);
}

// ─── Configuration, auth and limits ─────────────────────────────────────────

/** Throws 503 unless both the KV binding and a usable secret are present. */
export function requireConfig(env) {
  if (!env || !env.GARMIN_KV || typeof env.GARMIN_KV.get !== "function") throw new GarminKeyError(503, "not_configured");
  if (!secretBytes(env.GARMIN_KEY_SECRET)) throw new GarminKeyError(503, "not_configured");
}

/** The signed-in uid from "Authorization: Firebase <token>". Throws GarminKeyError. */
export async function authenticate(request, env, deps = {}) {
  const token = firebaseTokenFromHeader(request.headers.get("authorization"));
  if (!token) throw new GarminKeyError(401, "invalid_token");
  try {
    const { uid } = await verifyIdToken(token, env, { fetchImpl: deps.authFetch, now: deps.now });
    return uid;
  } catch (err) {
    if (err instanceof AuthError) throw new GarminKeyError(err.status === 503 ? 503 : 401, err.status === 503 ? "auth_unavailable" : "invalid_token");
    throw new GarminKeyError(401, "invalid_token");
  }
}

/** Per-uid rate limit (GARMIN_LIMITER binding); skipped when the binding is absent. */
export async function rateLimit(env, uid) {
  if (!env.GARMIN_LIMITER || typeof env.GARMIN_LIMITER.limit !== "function") return;
  const { success } = await env.GARMIN_LIMITER.limit({ key: uid });
  if (!success) throw new GarminKeyError(429, "rate_limited");
}

// ─── Garmin token exchange and cache ────────────────────────────────────────

function jwtExp(token) {
  try {
    const part = token.split(".")[1] || "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
    const exp = Number(payload.exp);
    return Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

/** Exchange an API key for a Garmin bearer JWT: { token, exp }. 422 if Garmin rejects the key. */
export async function mintGarminToken(apiKey, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(GARMIN_BASE_URL + GARMIN_TOKEN_PATH, {
      method: "POST",
      headers: { accept: "*/*", authorization: `ApiKey ${apiKey}` },
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new GarminKeyError(502, "garmin_unavailable");
  }
  if (res.status === 401 || res.status === 403) throw new GarminKeyError(422, "garmin_key_rejected");
  if (!res.ok) throw new GarminKeyError(502, "garmin_unavailable");
  let token;
  try {
    token = (await res.text()).trim().replace(/^"|"$/g, "");
  } catch {
    throw new GarminKeyError(502, "garmin_unavailable");
  }
  const exp = jwtExp(token);
  if (!token || exp === null) throw new GarminKeyError(502, "garmin_unavailable");
  return { token, exp };
}

/** KV expirationTtl for a token expiring at `exp` (unix seconds). */
export function tokenTtl(exp, nowSeconds) {
  return Math.max(MIN_TTL_SECONDS, Math.floor(exp - nowSeconds - REFRESH_WINDOW_SECONDS));
}

async function cacheToken(env, uid, { token, exp }, nowMs) {
  const sealed = await encryptString(env.GARMIN_KEY_SECRET, token, `${uid}:token`);
  await env.GARMIN_KV.put(tokenRecordName(uid), JSON.stringify({ v: 1, ...sealed, exp }), {
    expirationTtl: tokenTtl(exp, Math.floor(nowMs / 1000)),
  });
}

async function readJson(env, name) {
  const raw = await env.GARMIN_KV.get(name);
  if (raw == null) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/**
 * A Garmin bearer token for `uid`: { token, cached }. Uses the cached token while it has more
 * than an hour left (unless opts.fresh), else decrypts the stored key and mints a new one.
 * Throws GarminKeyError: 404 no_garmin_key, 422 garmin_key_rejected, 500 garmin_key_unreadable,
 * 502 garmin_unavailable.
 */
export async function getGarminToken(env, uid, deps = {}, opts = {}) {
  const nowMs = deps.now ? deps.now() : Date.now();
  const nowS = Math.floor(nowMs / 1000);
  // The key record must exist even when a cached token does: a request that was minting while
  // DELETE ran can re-cache a token afterwards, and that token must not outlive the removed key.
  const keyRec = await readJson(env, keyRecordName(uid));
  if (!keyRec) throw new GarminKeyError(404, "no_garmin_key");
  if (!opts.fresh) {
    const rec = await readJson(env, tokenRecordName(uid));
    if (rec && rec.v === 1 && typeof rec.exp === "number" && rec.exp - nowS > REFRESH_WINDOW_SECONDS) {
      try {
        return { token: await decryptString(env.GARMIN_KEY_SECRET, rec, `${uid}:token`), cached: true };
      } catch {
        // unreadable (e.g. the secret changed): mint a new one below
      }
    }
  }
  let apiKey;
  try {
    apiKey = await decryptString(env.GARMIN_KEY_SECRET, keyRec, uid);
  } catch {
    throw new GarminKeyError(500, "garmin_key_unreadable");
  }
  const minted = await mintGarminToken(apiKey, deps.fetchImpl || fetch);
  await cacheToken(env, uid, minted, nowMs);
  return { token: minted.token, cached: false };
}

/** Drop the cached Garmin token (after Garmin refused it). */
export async function forgetToken(env, uid) {
  await env.GARMIN_KV.delete(tokenRecordName(uid));
}

// ─── /garmin-key ─────────────────────────────────────────────────────────────

/** CORS for /garmin-key: the coach's allowed origin, with GET/PUT/DELETE and Authorization. */
export function garminKeyCors(cors) {
  return cors
    ? {
        ...cors,
        "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
        "access-control-allow-headers": "authorization, content-type",
      }
    : null;
}

export function jsonResponse(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function status(rec) {
  return rec && typeof rec.last4 === "string"
    ? { connected: true, last4: rec.last4, savedAt: rec.savedAt }
    : { connected: false };
}

/**
 * Handle /garmin-key. `cors` is corsHeaders(origin, env.ALLOWED_ORIGINS). deps: { fetchImpl
 * (Garmin), authFetch (Google's key set), now () => ms }, all optional.
 */
export async function handleGarminKey(request, env, cors, deps = {}) {
  const headers = garminKeyCors(cors);
  if (!headers) return jsonResponse({ error: "origin_not_allowed" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!["GET", "PUT", "DELETE"].includes(request.method)) return jsonResponse({ error: "method_not_allowed" }, 405, { ...headers, allow: "GET, PUT, DELETE, OPTIONS" });
  try {
    requireConfig(env);
    const uid = await authenticate(request, env, deps);
    if (request.method === "GET") return jsonResponse(status(await readJson(env, keyRecordName(uid))), 200, headers);
    if (request.method === "DELETE") {
      await env.GARMIN_KV.delete(keyRecordName(uid));
      await env.GARMIN_KV.delete(tokenRecordName(uid));
      return jsonResponse({ connected: false }, 200, headers);
    }
    // PUT
    await rateLimit(env, uid);
    const apiKey = await readApiKey(request);
    // Garmin must accept the key before anything is stored.
    const minted = await mintGarminToken(apiKey, deps.fetchImpl || fetch);
    const nowMs = deps.now ? deps.now() : Date.now();
    const sealed = await encryptString(env.GARMIN_KEY_SECRET, apiKey, uid);
    const rec = { v: 1, ...sealed, last4: apiKey.slice(-4), savedAt: nowMs };
    await env.GARMIN_KV.put(keyRecordName(uid), JSON.stringify(rec));
    await cacheToken(env, uid, minted, nowMs);
    return jsonResponse(status(rec), 200, headers);
  } catch (err) {
    // Deliberately not logged: it could carry the key or a token.
    if (err instanceof GarminKeyError) return jsonResponse({ error: err.code }, err.status, headers);
    return jsonResponse({ error: "server_error" }, 500, headers);
  }
}

async function readApiKey(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    throw new GarminKeyError(400, "bad_request");
  }
  if (text.length > MAX_BODY_CHARS) throw new GarminKeyError(400, "key_too_long");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new GarminKeyError(400, "bad_request");
  }
  const raw = body && typeof body === "object" ? body.apiKey : undefined;
  if (typeof raw !== "string" || !raw.trim()) throw new GarminKeyError(400, "missing_key");
  const key = raw.trim();
  if (key.length > MAX_KEY_CHARS) throw new GarminKeyError(400, "key_too_long");
  // Garmin keys are printable ASCII; anything else can't go in an Authorization header.
  if (!/^[\x21-\x7e]+$/.test(key)) throw new GarminKeyError(400, "bad_request");
  return key;
}
