// Server access to Firestore over its REST API, as a Google service account. The Worker signs a
// JWT with WebCrypto (RS256), swaps it for an OAuth access token and caches that token.
// Service-account requests bypass the security rules, so browsers stay owner-only.
//
// env:
//   GOOGLE_SERVICE_ACCOUNT  secret: the service account's JSON key (client_email, private_key, project_id)
//   FIREBASE_PROJECT_ID     optional: defaults to the key's project_id
//   FIRESTORE_EMULATOR_HOST optional: "127.0.0.1:8285" talks to the local emulator as an admin
//                           ("Bearer owner") and skips the service account.

const SCOPE = "https://www.googleapis.com/auth/datastore";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (s) => b64url(new TextEncoder().encode(s));

/** Import a PEM PKCS#8 private key for RS256 signing. */
export async function importPrivateKey(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, "").replace(/\\n/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** A signed JWT asking Google for an access token for `scope`. */
export async function signJwt({ client_email, private_key }, nowSec = Math.floor(Date.now() / 1000), scope = SCOPE) {
  const header = { alg: "RS256", typ: "JWT" };
  const claims = { iss: client_email, scope, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 };
  const input = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(claims))}`;
  const key = await importPrivateKey(private_key);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

let cached = { token: "", until: 0, email: "" };

async function accessToken(sa) {
  if (cached.token && cached.email === sa.client_email && Date.now() < cached.until) return cached.token;
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: await signJwt(sa) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google token request failed (${r.status}): ${j.error_description || j.error || ""}`);
  cached = { token: j.access_token, until: Date.now() + Math.min(55 * 60, (j.expires_in || 3600) - 300) * 1000, email: sa.client_email };
  return cached.token;
}

// ---------- Firestore value encoding ----------

export function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: toFields(v) } };
}
export const toFields = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => [k, toValue(x)]));

export function fromValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  return null;
}
export const fromFields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, fromValue(v)]));

// ---------- Client ----------

export function firestore(env) {
  const emulator = env.FIRESTORE_EMULATOR_HOST;
  let sa = null;
  if (!emulator) {
    if (!env.GOOGLE_SERVICE_ACCOUNT) throw new Error("GOOGLE_SERVICE_ACCOUNT is not set");
    sa = typeof env.GOOGLE_SERVICE_ACCOUNT === "string" ? JSON.parse(env.GOOGLE_SERVICE_ACCOUNT) : env.GOOGLE_SERVICE_ACCOUNT;
  }
  const project = env.FIREBASE_PROJECT_ID || (sa && sa.project_id);
  if (!project) throw new Error("FIREBASE_PROJECT_ID is not set");
  const root = `projects/${project}/databases/(default)/documents`;
  const base = emulator ? `http://${emulator}/v1/${root}` : `https://firestore.googleapis.com/v1/${root}`;

  async function call(method, url, body) {
    const token = emulator ? "owner" : await accessToken(sa);
    const r = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 404 && method === "GET") return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Firestore ${method} ${r.status}: ${(j.error && j.error.message) || ""}`);
    return j;
  }

  const docPath = (path) => `${base}/${path}`;

  return {
    /** The document's fields as plain JS, or null when it doesn't exist. */
    async get(path) {
      const j = await call("GET", docPath(path));
      return j ? fromFields(j.fields) : null;
    },
    /**
     * Set only the listed top-level fields (others are kept). A field in `fields` but missing
     * from `data` is deleted. With `mustExist`, fails when the document doesn't exist.
     */
    async patch(path, data, fields, { mustExist = false } = {}) {
      const q = new URLSearchParams();
      for (const f of fields) q.append("updateMask.fieldPaths", f);
      if (mustExist) q.set("currentDocument.exists", "true");
      return call("PATCH", `${docPath(path)}?${q}`, { fields: toFields(data) });
    },
    async remove(path) {
      return call("DELETE", docPath(path));
    },
    /** Every document in a top-level collection: [{ id, data }]. */
    async list(collection) {
      const out = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({ pageSize: "300" });
        if (pageToken) q.set("pageToken", pageToken);
        const j = await call("GET", `${base}/${collection}?${q}`);
        for (const d of (j && j.documents) || []) out.push({ id: d.name.split("/").pop(), data: fromFields(d.fields) });
        pageToken = (j && j.nextPageToken) || "";
      } while (pageToken);
      return out;
    },
  };
}

export function _resetTokenCache() { cached = { token: "", until: 0, email: "" }; }
