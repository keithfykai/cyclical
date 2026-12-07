// Test helpers: a generated RSA key standing in for Google's securetoken keys, a stubbed JWKS
// fetch, Firebase-shaped ID tokens and an in-memory KV.
import { JWKS_URL } from "../../src/firebaseAuth.js";

export const PROJECT = "cyclical-85940";
export const NOW_MS = Date.UTC(2026, 11, 7, 8, 0, 0);
export const NOW = Math.floor(NOW_MS / 1000);
export const now = () => NOW_MS;

const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const b64urlJson = (obj) => b64url(enc.encode(JSON.stringify(obj)));

async function rsaPair() {
  return crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
}

export const KEY = await rsaPair();
export const OTHER_KEY = await rsaPair(); // never published in the JWKS
export const KID = "kid-1";

const pubJwk = await crypto.subtle.exportKey("jwk", KEY.publicKey);
export const JWKS_BODY = { keys: [{ kty: "RSA", alg: "RS256", use: "sig", kid: KID, n: pubJwk.n, e: pubJwk.e }] };

/** A fetch that serves the JWKS and counts calls. */
export function jwksFetch() {
  const fn = async (url) => {
    fn.calls++;
    if (url !== JWKS_URL) throw new Error(`unexpected fetch ${url}`);
    return new Response(JSON.stringify(JWKS_BODY), { headers: { "content-type": "application/json", "cache-control": "public, max-age=21600" } });
  };
  fn.calls = 0;
  return fn;
}

export function claims(overrides = {}) {
  return {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    auth_time: NOW - 600,
    user_id: "user-1",
    sub: "user-1",
    iat: NOW - 60,
    exp: NOW + 3000,
    ...overrides,
  };
}

/** An RS256 ID token. opts: { header, claims, key (private CryptoKey) }. */
export async function signToken(opts = {}) {
  const header = { alg: "RS256", kid: KID, typ: "JWT", ...(opts.header || {}) };
  const h = b64urlJson(header);
  const p = b64urlJson(opts.claims || claims());
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", (opts.key || KEY).privateKey, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
}

/** An unsigned token (like the Auth emulator's), or one with any header and signature. */
export function rawToken(header, payload, sig = "") {
  return `${b64urlJson(header)}.${b64urlJson(payload)}.${sig}`;
}

/** In-memory KV with the bits of the Workers KV API the Worker uses; records expirationTtl. */
export function memoryKV() {
  const map = new Map();
  return {
    map,
    puts: [],
    async get(k) { return map.has(k) ? map.get(k).value : null; },
    async put(k, value, opts = {}) {
      this.puts.push({ key: k, value, opts });
      map.set(k, { value, opts });
    },
    async delete(k) { map.delete(k); },
  };
}

/** base64 of 32 fixed bytes, a stand-in GARMIN_KEY_SECRET. */
export const SECRET = Buffer.from(new Uint8Array(32).map((_, i) => i + 1)).toString("base64");

export function env(overrides = {}) {
  return { FIREBASE_PROJECT_ID: PROJECT, GARMIN_KEY_SECRET: SECRET, GARMIN_KV: memoryKV(), ...overrides };
}

/** A fake Garmin JWT (unsigned; the Worker only reads exp). */
export function garminJwt(exp = NOW + 24 * 3600, tag = "a") {
  return rawToken({ alg: "RS256", typ: "JWT" }, { exp, tag }, "sig");
}
