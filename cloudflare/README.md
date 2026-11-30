# WaterWatch AI Worker

The dashboard uses this Cloudflare Worker as its Gemini backend. The Worker keeps `GEMINI_API_KEY` server-side and reads Firebase Realtime Database as the signed-in Firebase user. It uses the existing `waterLevel`, `settings`, and timestamp-keyed `history` paths; the Firebase ID token is sent only over HTTPS and is never logged.

The Worker uses the stable Gemini model `gemini-3.5-flash-lite`. Cloudflare Workers has a Free plan; Gemini API usage and account limits are separate.

## Setup and deployment

Run these commands from the project root with Node.js/npm installed and a Cloudflare account that can deploy Workers:

```text
npx wrangler login
npx wrangler deploy
npx wrangler secret put GEMINI_API_KEY
```

`wrangler deploy` creates the Worker and prints its deployed HTTPS URL. When prompted by `secret put`, paste the Gemini API key directly into the terminal prompt. Wrangler stores it as an encrypted Worker Secret; the key is read only as `env.GEMINI_API_KEY` in `cloudflare/worker.js`. Never put it in `wrangler.jsonc`, `assistant-config.js`, Firebase Hosting, or chat messages. `secret put` deploys the secret binding immediately.

Check Worker health without sending a key:

```text
curl.exe -i https://<your-workers-subdomain>.workers.dev/health
```

The JSON should report `"geminiConfigured":true` and `"databaseConfigured":true`. This checks configuration presence only; it does not call Gemini.

Copy the exact base URL printed by Wrangler (do not append `/health`) into `assistant-config.js`:

```js
export const WATERWATCH_AI_WORKER_URL = "https://<your-workers-subdomain>.workers.dev/";
```

The production dashboard origins are already allow-listed in `wrangler.jsonc`. If the site origin changes, update `ALLOWED_ORIGINS` there and redeploy with `npx wrangler deploy`. Then publish the static frontend, including `assistant-config.js`:

```text
firebase deploy --only hosting
```

Verify the deployed frontend configuration is available at `https://<your-site-origin>/assistant-config.js`, then sign in to WaterWatch and send “Hello” and “What is the current water level?”. A successful `/health` response is not proof of a successful Gemini request; the dashboard must receive a JSON `{ "reply": "..." }` response from the Worker.

The Worker’s allowed browser origins and Realtime Database URL are public configuration in `wrangler.jsonc`. Keep `ALLOWED_ORIGINS` restricted to trusted WaterWatch origins. The ID token is checked by Realtime Database rules on each read; the authenticated user must have read access to all three monitoring paths.

For local development, set `GEMINI_API_KEY` in a root `.dev.vars` file and run `npx wrangler dev`. `.dev.vars*` is git-ignored; do not commit it. The Worker sends the key to Gemini in the `x-goog-api-key` request header and never returns or logs it.

## Diagnostics and tests

The Worker `/health` endpoint reports whether the secret binding exists, but does not validate or return the secret. Detailed structured logs report failure categories and sanitized error metadata without logging prompts, readings, or tokens. Inspect deployed logs with `npx wrangler tail waterwatch-ai`; do not share raw credentials or ID tokens.

To check the CORS preflight for the production origin:

```text
curl.exe -i -X OPTIONS https://<your-workers-subdomain>.workers.dev/ -H "Origin: https://waterlevelmonitoringsyst-30a3c.web.app" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: authorization,content-type"
```

Expect HTTP 204 and `Access-Control-Allow-Origin: https://waterlevelmonitoringsyst-30a3c.web.app`. The Worker requires a Firebase ID token for chat requests and uses it to read the existing database paths under the existing Realtime Database security rules.

Run the local Worker tests with:

```text
node --test cloudflare/worker.test.js
```

After deployment and endpoint configuration, sign in to WaterWatch and try “Hello” and “What is the current water level?”. A successful live test requires the Gemini secret, Firebase authenticated read rules, and the deployed Worker URL to be configured.
