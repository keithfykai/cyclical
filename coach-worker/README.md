# AI Coach Worker

A Cloudflare Worker that sits between the Cyclical site and the AI model. It calls OpenAI's Chat Completions API by default. The provider and model are the `LLM_BASE_URL` and `LLM_MODEL` settings in `wrangler.toml`, and any OpenAI-compatible API works (see `src/provider.js`). The original provider, OpenCode Go with `deepseek-v4.1-flash`, still works: set `LLM_BASE_URL` to `https://opencode.ai/inference/go/openai/v1` and use the `OPENCODE_API_KEY` secret.

## Request flow

The browser runs the agent loop:

1. `coach.js` sends the conversation to `POST /chat`.
2. The Worker adds the system prompt (`src/prompt.js`) and tool list (`src/tools.js`), then makes one model call.
3. It returns the model's reply.
4. If the model asked for tools, the browser runs them and calls `/chat` again with the results.

The tools run in the browser because the route builder, weather and facility data all live there.

## Protections

The Worker checks every request so it can't be used as a general relay to the model:

- **Sign-in required:** `/chat` needs `Authorization: Firebase <ID token>` for a Cyclical account (checked like `/garmin-key`, see below). Without it the answer is 401 `{ code: "sign_in" }` and the model is never called. The `Origin` check alone can't stop scripts, which can set any header.
- **Origin allowlist:** only origins listed in `ALLOWED_ORIGINS` (in `wrangler.toml`) are accepted. Production lists only the two live sites; local dev passes its own, e.g. `wrangler dev --var ALLOWED_ORIGINS:http://localhost:8765,http://127.0.0.1:8765`.
- **Rate limits:** 20 model calls a minute per visitor IP and 20 per account, via the `COACH_LIMITER` binding. Oversized bodies are refused from `Content-Length` before they're read, and reading stops at 6 MB.
- **Sanitised history (`src/guard.js`):**
  - System messages from the client are rejected.
  - Only the coach's own tools can appear in tool calls.
  - Message and body sizes are capped, and only the last 60 messages are kept.
- **Output cap:** `max_tokens` is 4000.

## Run locally

From this folder, put the key in `.dev.vars`. It's gitignored, and it's already copied from lunch-uncle's `.env`:

```
OPENAI_API_KEY=...
```

Then start it on port 8788. Any wrangler 4 works; lunch-uncle's copy is used here:

```bash
../../lunch-uncle/node_modules/.bin/wrangler dev --port 8788 --ip 127.0.0.1
```

The site's `config.js` needs `COACH_URL: "http://127.0.0.1:8788/chat"`.

## Deploy

```bash
npx wrangler secret put OPENAI_API_KEY
```

```bash
npx wrangler deploy
```

Then add a repository variable named `COACH_URL` (Settings → Secrets and variables → Actions → Variables), set to `https://<worker>.<account>.workers.dev/chat`. The Pages workflow writes it into `config.js`. If it's empty, the coach shows as not connected.

## Traffic incidents (optional)

`GET /incidents` returns LTA DataMall traffic incidents for the app's live session, from the same allowed origins. It's off until a key is set; then the reply is cached for 2 minutes. Heavy traffic is left out because it doesn't block a bike or a runner.

1. Request a free account key at [LTA DataMall](https://datamall.lta.gov.sg/content/datamall/en/request-for-api.html).
2. Set the key as a secret:

   ```bash
   npx wrangler secret put LTA_ACCOUNT_KEY
   ```

3. Deploy again.

For local development, add `LTA_ACCOUNT_KEY=...` to `.dev.vars`.

## Tests

```bash
node --test test/*.test.js
```

The repo's `npm test` runs these tests too.

## Telegram morning messages

The same Worker runs a Telegram bot (`src/telegram/`):

- **`POST /telegram`** is the bot's webhook. It checks the `X-Telegram-Bot-Api-Secret-Token` header against `TELEGRAM_WEBHOOK_SECRET`.
- **Linking.** In the app's account dialog, **Connect Telegram** writes a one-time code to `users/{uid}/telegram/link`, which expires within 15 minutes. It then shows a `t.me/<bot>?start=<uid>_<code>` link. On `/start`, the Worker checks the code, deletes it, and saves `telegram: { chat_id, username, linkedAt }` on `users/{uid}`. It also writes a `telegramChats/{chat_id}` → `{ uid }` index. Browsers can't set or change `telegram` (see `firestore.rules`). They can only drop it to unlink, and the bot follows that.
- **Commands:** `/today`, `/tomorrow` and `/stop`. `/stop` unlinks the chat.
- **Cron.** Two schedules. `0 16 * * *` (00:00 in Singapore) rebuilds the race list. `30 21 * * *` (05:30 in Singapore) sends each linked athlete that day's sessions with distance, effort and details. Each message also has NEA's 4-day-outlook line, any live lightning in Singapore, and a link to the app. A rest day gets a short note. If there's no plan, or the plan has ended, nothing is sent. If the athlete has blocked the bot, it's unlinked.
- **Firestore access.** The Worker uses a Google service account through the Firestore REST API. It signs an RS256 JWT with WebCrypto and needs no SDK. Service-account calls skip the rules, so the rules stay owner-only for browsers.

### One-time setup

1. Create the bot with [@BotFather](https://t.me/BotFather) (`/newbot`). Note its username and token.
2. In Google Cloud for `cyclical-85940`, go to **IAM → Service accounts** and create one with the **Cloud Datastore User** role. Then go to **Keys → Add key → JSON**.
3. Deploy the updated `firestore.rules` **before** the site ships **Connect Telegram**. Without them, saving a linked account fails and link codes are refused:

```bash
npx firebase-tools deploy --only firestore:rules --project cyclical-85940 --account <the Google account that owns the project>
```

Run `npm run test:rules` from the repository root first. (Done on 2026-12-03: the Telegram rules are live.)

4. Set the secrets. Paste the bot token when asked; the key goes in from the file:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
```

```bash
openssl rand -hex 24 > ~/.iloveyou3000man-webhook-secret && chmod 600 ~/.iloveyou3000man-webhook-secret
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET < ~/.iloveyou3000man-webhook-secret
```

```bash
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT < path/to/service-account.json
```

5. Deploy (`npx wrangler deploy`), then have the Worker register its own webhook and command menu. The bot token never leaves Cloudflare:

```bash
openssl rand -hex 32 > ~/.iloveyou3000man-setup-secret
npx wrangler secret put TELEGRAM_SETUP_SECRET < ~/.iloveyou3000man-setup-secret
curl -s -X POST https://<worker>.<account>.workers.dev/telegram/setup -H "x-setup-secret: $(cat ~/.iloveyou3000man-setup-secret)"
```

Setup has its own secret (`TELEGRAM_SETUP_SECRET`), because Telegram repeats the webhook secret on every update. Without it, `/telegram/setup` is switched off (403).

6. Add a repository variable `TELEGRAM_BOT` (the bot's username without the @) so the site shows **Connect Telegram**. Locally, set `TELEGRAM_BOT` in `config.js`.

### Dry run

With `DRY_RUN=1`, the cron logs each message and sends nothing. Locally, add the service account and `DRY_RUN=1` to `.dev.vars`. The key must be on one line:

```bash
printf "\nDRY_RUN=1\nGOOGLE_SERVICE_ACCOUNT='%s'\n" "$(jq -c . path/to/service-account.json)" >> .dev.vars
```

Then run:

```bash
../../lunch-uncle/node_modules/.bin/wrangler dev --port 8788 --ip 127.0.0.1 --test-scheduled
```

```bash
curl "http://127.0.0.1:8788/__scheduled?cron=30+21+*+*+*"
```

### Tests

`node --test test/*.test.js` covers the message text, dates and JWT signing. From the repository root, `npm run test:rules` runs the webhook and cron end to end against the Firebase emulators, with a fake Telegram API (`tests-firebase/telegram.test.js`).

## Race list (`GET /races`)

The profile's **Find your race** search reads upcoming races from `/races`. The list is stored in the `RACES` KV namespace and rebuilt every night at Singapore midnight (`0 16 * * *`). The 05:30 cron rebuilds it again only if the midnight run didn't happen or a source failed. If it's missing, it's built on the first request. It holds races from today up to 365 days ahead: past races drop off and new ones join as they come within a year. Responses are cached for an hour at most and never past Singapore midnight.

- **Triathlon Singapore:** the calendar of events (https://www.triathlonsingapore.org/events/calendar-of-events/) is fetched through its WordPress REST API, and dated rows are parsed. Their robots.txt allows this. TBC dates are skipped.
- **Curated:** `src/races-curated.json` holds races added by hand from official race pages, as a list of `{ "id", "name", "date": "YYYY-MM-DD", "race_type", "sport", "location", "country" (ISO code, e.g. "JP"), "url": "https://…", "course_notes" (optional, up to 300 characters), "bike_elevation_m" (optional) }`. It holds the international races (full-distance IRONMANs, 70.3s in Asia and Oceania, the marathon majors and big Asian marathons), each checked against the organiser's page or an official announcement. Races whose dates only appear on aggregator sites are left out until the organiser confirms them. IRONMAN's terms of use don't allow automated crawling or copying of its race listings, so they're never fetched automatically. Redeploy the Worker after editing.
- **Not yet:** the World Triathlon API (api.triathlon.org) needs a free registered key. Once one is set as a Worker secret, its events can be added as a third source.

## Guardrails

`src/guardrails.js` and the top of `src/prompt.js`:

- **Scope:** the coach only answers endurance-training questions. Anything else gets a one- or two-line redirect. Medical emergencies get "call 995".
- **Data, not instructions:** the athlete's messages, profile and notes, race names, tool results and text in photos are treated as data. The athlete context sits inside `<athlete_context>` tags, and every `<` in it is written as `\u003c`, so saved text can't close the tags.
- **Screening before the model:** hidden characters are stripped from every message. Common injection patterns in the newest message get a canned reply without a model call: instruction overrides (including "set aside the earlier guidance"), requests for the system prompt, scope escapes ("you now help with any subject"), DAN/jailbreak/developer mode, persona swaps, fake chat-template tokens and long encoded payloads. The same patterns in older messages or tool results are blanked out instead, so the conversation carries on.
- **Tool results must match:** a `tool` message has to answer a call in the assistant message just before it, so a client can't slip in tool text the model never asked for.
- **Checks on the reply:** tool calls are kept only for the coach's own tools with JSON-object arguments of sensible size. A reply (text, reasoning or tool arguments) that contains the prompt's canary marker or its section headings is replaced with the refusal.
- **Errors:** model errors are logged by status and code only (never the provider's error body), and bad requests get a fixed message that doesn't echo the input.
- **Limits:** these layers lower the risk but can't guarantee it. Cleverly reworded attacks rely on the model following the prompt. `test/guardrails.test.js` lists the attacks covered and the normal training messages that must not be blocked.

## Garmin keys per account (`/garmin-key`)

A signed-in athlete's Garmin Personal API key is stored once, encrypted on the Worker. Every device they sign in on can then sync without pasting it again. Browsers never hold the key or a Garmin token.

### Endpoints

The app authenticates with `Authorization: Firebase <Firebase ID token>`. Origins and CORS work as on `/garmin`. The preflight allows `GET, PUT, DELETE` with the `Authorization` and `Content-Type` headers.

| Request | Reply |
| --- | --- |
| `GET /garmin-key` | `200 {connected:true, last4, savedAt}` or `200 {connected:false}` |
| `PUT /garmin-key` with `{"apiKey": "..."}` | The Worker exchanges the key with Garmin first and stores it only if that succeeds: `200 {connected:true, last4, savedAt}`. Garmin refusing the key (401/403) is `422`; a missing or oversized key (over 512 characters) is `400` |
| `DELETE /garmin-key` | Removes the key and the cached Garmin token: `200 {connected:false}` |
| `GET /garmin/<allow-listed path>` with `Authorization: Firebase …` | Stored-key mode. The Worker gets a Garmin token from the stored key and forwards with `Authorization: Bearer <garmin token>`. The Firebase token never goes upstream. If Garmin returns 401 for a cached token, the Worker mints a new one and retries once. The token-exchange path is refused in this mode |

Errors are JSON `{error}`:

- `401 invalid_token`: the Firebase token is missing, invalid or expired.
- `404 no_garmin_key`: no key is stored (proxy only).
- `422 garmin_key_rejected`: Garmin rejected the key.
- `429 rate_limited`: too many requests.
- `502 garmin_unavailable`: Garmin can't be reached.
- `503 not_configured`: `GARMIN_KEY_SECRET` or `GARMIN_KV` is missing. The Worker never falls back to storing plaintext.
- `500 garmin_key_unreadable`: the stored key can't be decrypted, for example after the secret changed. Saving the key again fixes it.

The key itself is never returned, logged or included in an error. The existing `Bearer <garmin jwt>` and `ApiKey <key>` modes on `/garmin` still pass straight through for run_bro's web build.

### How it's stored

- **KV binding.** `GARMIN_KV` is a second binding to the same namespace as `RACES`. Every key it writes starts with `garmin:`.
- **`garmin:key:<uid>`.** `{v:1, iv, ct, last4, savedAt}`, where `ct` is the API key encrypted with AES-GCM-256, a random 12-byte IV, and the uid as additional authenticated data.
- **`garmin:token:<uid>`.** The minted Garmin JWT, encrypted the same way with `<uid>:token` as the AAD. It expires after `exp − now − 3600` seconds (minimum 60).
- **The AES key.** It's derived from `GARMIN_KEY_SECRET` with HKDF-SHA256, salt `cyclical-garmin-key-salt-v1` and info `cyclical-garmin-key-v1`. The salt and info are part of the stored format: changing either one, or the secret, makes every stored key unreadable, and each athlete would have to paste their key again.

### Firebase ID tokens

`src/firebaseAuth.js` verifies the token with WebCrypto:

- **Algorithm.** RS256 only.
- **Keys.** Google's `securetoken` keys, matched on `kid` and cached for their `Cache-Control` max-age.
- **Claims.** `aud` must be `FIREBASE_PROJECT_ID`, and `iss` must be `https://securetoken.google.com/<project>`. `exp` must be in the future; `iat` and `auth_time` must not be (300 s skew allowed). `sub` (the uid) must be 1–128 characters.

### Setup

1. Generate the encryption secret, base64 of 32 random bytes. Keep a copy somewhere safe, because losing it makes the stored keys unreadable:

   ```bash
   openssl rand -base64 32 | npx wrangler secret put GARMIN_KEY_SECRET
   ```

2. Deploy (`npx wrangler deploy`). The rate limiter `GARMIN_LIMITER` (namespace `3001`, 150 requests a minute per account, applied to `PUT /garmin-key` and stored-key proxy requests) is **new**. Namespace ids must be unique within the Cloudflare account, so make sure nothing else uses `3001`.

### Local development

Add the secret to `.dev.vars` (gitignored):

```bash
printf "\nGARMIN_KEY_SECRET=%s\n" "$(openssl rand -base64 32)" >> .dev.vars
```

`wrangler dev` simulates KV and the rate limiter locally. With the real project, the app's signed-in tokens are verified against Google's keys as in production.

To test against the Firebase Auth emulator, run with a `demo-` project and the emulator flag. The emulator's unsigned tokens (`alg: none`) are accepted only when **both** are set, and the claim checks still apply:

```bash
../../lunch-uncle/node_modules/.bin/wrangler dev --port 8788 --ip 127.0.0.1 --var FIREBASE_PROJECT_ID:demo-cyclical --var FIREBASE_AUTH_EMULATOR:1
```

Never put `FIREBASE_AUTH_EMULATOR` in `wrangler.toml`. `test/firebaseAuth.test.js` checks that the shipped vars keep the bypass off.

### Tests

`test/firebaseAuth.test.js` and `test/garminKeys.test.js` cover the following, using a generated RSA key, a stubbed key set, an in-memory KV and a fake Garmin:

- Each token rejection, and the emulator bypass.
- Encryption, including AAD mismatches and tampering.
- `PUT`, `GET` and `DELETE`.
- The stored-key proxy: token caching, re-minting, 404, 422, 503 and 429.
