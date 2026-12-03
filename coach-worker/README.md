# AI Coach Worker

A Cloudflare Worker that sits between the iloveyou3000man site and the AI model. It uses the same provider as lunch-uncle: OpenCode Go's OpenAI-compatible endpoint with `deepseek-v4.1-flash`.

## Request flow

The browser runs the agent loop:

1. `coach.js` sends the conversation to `POST /chat`.
2. The Worker adds the system prompt (`src/prompt.js`) and tool list (`src/tools.js`), then makes one model call.
3. It returns the model's reply.
4. If the model asked for tools, the browser runs them and calls `/chat` again with the results.

The tools run in the browser because the route builder, weather and facility data all live there.

## Protections

The Worker checks every request so it can't be used as a general relay to the model:

- **Origin allowlist:** only origins listed in `ALLOWED_ORIGINS` (in `wrangler.toml`) are accepted.
- **Rate limit:** 20 model calls a minute per visitor IP, via the `COACH_LIMITER` binding.
- **Sanitised history (`src/guard.js`):**
  - System messages from the client are rejected.
  - Only the coach's own tools can appear in tool calls.
  - Message and body sizes are capped, and only the last 60 messages are kept.
- **Output cap:** `max_tokens` is 4000.

## Run locally

From this folder, put the key in `.dev.vars`. It's gitignored, and it's already copied from lunch-uncle's `.env`:

```
OPENCODE_API_KEY=...
```

Then start it on port 8788. Any wrangler 4 works; lunch-uncle's copy is used here:

```bash
../../lunch-uncle/node_modules/.bin/wrangler dev --port 8788 --ip 127.0.0.1
```

The site's `config.js` needs `COACH_URL: "http://127.0.0.1:8788/chat"`.

## Deploy

```bash
npx wrangler secret put OPENCODE_API_KEY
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
- **Cron.** `30 21 * * *` (05:30 in Singapore) sends each linked athlete that day's sessions with distance, effort and details. Each message also has NEA's 4-day-outlook line, any live lightning in Singapore, and a link to the app. A rest day gets a short note. If there's no plan, or the plan has ended, nothing is sent. If the athlete has blocked the bot, it's unlinked.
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
curl -s -X POST https://<worker>.<account>.workers.dev/telegram/setup -H "x-setup-secret: $(cat ~/.iloveyou3000man-webhook-secret)"
```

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

The profile's **Find your race** search reads upcoming races from `/races`. The list is stored in the `RACES` KV namespace and rebuilt by the daily cron (05:30 Singapore time). If it's missing, it's built on the first request. Past races drop off automatically.

- **Triathlon Singapore:** the calendar of events (https://www.triathlonsingapore.org/events/calendar-of-events/) is fetched through its WordPress REST API, and dated rows are parsed. Their robots.txt allows this. TBC dates are skipped.
- **Curated:** `src/races-curated.json` holds races added by hand from official race pages, as a list of `{ "id", "name", "date": "YYYY-MM-DD", "race_type": "sprint" | "olympic" | "70.3" | "ironman", "sport", "location", "country", "url": "https://…" }`. Use it for IRONMAN and 70.3 events. IRONMAN's terms of use don't allow automated crawling or copying of its race listings, so they're never fetched automatically. Redeploy the Worker after editing.
- **Not yet:** the World Triathlon API (api.triathlon.org) needs a free registered key. Once one is set as a Worker secret, its events can be added as a third source.

## Guardrails

`src/guardrails.js` and the top of `src/prompt.js`:

- **Scope:** the coach only answers endurance-training questions. Anything else gets a one- or two-line redirect. Medical emergencies get "call 995".
- **Data, not instructions:** the athlete's messages, profile and notes, race names, tool results and text in photos are treated as data. The athlete context sits inside `<athlete_context>` tags, and a closing tag inside the data is removed.
- **Screening before the model:** hidden characters are stripped. Common injection patterns get a canned reply without a model call. These include instruction overrides, requests for the system prompt, DAN/jailbreak/developer mode, persona swaps, fake chat-template tokens, and long encoded payloads.
- **Leak check after the model:** a reply that contains the prompt's canary marker or its section headings is replaced with the refusal.
- **Limits:** these layers lower the risk but can't guarantee it. Cleverly reworded attacks rely on the model following the prompt. `test/guardrails.test.js` lists the attacks covered and the normal training messages that must not be blocked.
