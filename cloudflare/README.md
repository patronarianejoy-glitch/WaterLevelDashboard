# WaterWatch AI Worker

The dashboard uses this Cloudflare Worker as its Gemini backend. The Worker keeps `GEMINI_API_KEY` server-side and reads Firebase Realtime Database as the signed-in Firebase user. It reads both current sensor records (`waterLevel` and `sensorData`), selects the one with the newest valid timestamp, reads the individual `settings/criticalLevel` and `settings/warningLevel` children, and reads at most the latest 100 timestamp-keyed `history` records ordered by key. Historical records inform trends but never determine current sensor freshness or connection status. The Firebase ID token is sent only over HTTPS and is never logged.

When available, the AI request also carries a compact snapshot from the dashboard's existing Open-Meteo Forecast API request for Samang Norte, Bolinao. The Worker schema-checks the location, timezone, forecast values, and one-hour freshness window; it does not make a second weather request. Forecasts are advisory context only. Firebase remains the authoritative source for measured water levels, sensor freshness, thresholds, and trends, and a weather forecast alone must never be described as proof that flooding is occurring.

Deploy both the updated dashboard files and Worker for the live assistant to receive these changes. The dashboard's configured Worker URL does not deploy local Worker code automatically. After deploying the Worker, `GET /health` should include `"weatherContextEnabled":true` and `"currentSensorRecordSelectionEnabled":true`.

The Worker uses the stable Gemini model `gemini-3.5-flash-lite`. Cloudflare Workers has a Free plan; Gemini API usage and account limits are separate.

## Setup and deployment

Run these commands from the project root with Node.js/npm installed and a Cloudflare account that can deploy Workers:

```text
npx wrangler login
npx wrangler deploy
npx wrangler secret put GEMINI_API_KEY
```

`wrangler deploy` creates the Worker and prints its deployed HTTPS URL. When prompted by `secret put`, paste the Gemini API key directly into the terminal prompt. Wrangler stores it as an encrypted Worker Secret; the key is read only as `env.GEMINI_API_KEY` in `cloudflare/worker.js`. Never put it in `wrangler.jsonc`, `assistant-config.js`, Firebase Hosting, or chat messages. `secret put` deploys the secret binding immediately.

The Worker uses these non-secret variables from `wrangler.jsonc`:

```text
FIREBASE_DATABASE_URL=https://waterlevelmonitoringsyst-30a3c-default-rtdb.europe-west1.firebasedatabase.app
ALLOWED_ORIGINS=http://localhost:5500,http://127.0.0.1:5500,https://waterlevelmonitoringsyst-30a3c.web.app,https://waterlevelmonitoringsyst-30a3c.firebaseapp.com
```

In the Cloudflare dashboard, keep `GEMINI_API_KEY` under **Settings → Variables and Secrets → Secret**. `ALLOWED_ORIGINS` and `FIREBASE_DATABASE_URL` are plain-text variables, not secrets. The Worker handles `OPTIONS` preflights and returns the request origin only when it exactly matches this allowlist.

Check Worker health without sending a key:

```text
curl.exe -i https://<your-workers-subdomain>.workers.dev/health
```

The JSON should report `"geminiConfigured":true` and `"databaseConfigured":true`. This checks configuration presence only; it does not call Gemini.

Copy the exact base URL printed by Wrangler (do not append `/health`) into `assistant-config.js`:

```js
export const WATERWATCH_AI_WORKER_URL = "https://<your-workers-subdomain>.workers.dev/";
```

The four dashboard origins above are already allow-listed in `wrangler.jsonc`. If an origin changes, update `ALLOWED_ORIGINS` there and redeploy with `npx wrangler deploy`. Then publish the static frontend, including `assistant-config.js`:

```text
firebase deploy --only hosting
```

Verify the deployed frontend configuration is available at `https://<your-site-origin>/assistant-config.js`, then sign in to WaterWatch and send “Hello” and “What is the current water level?”. A successful `/health` response is not proof of a successful Gemini request; the dashboard must receive a JSON `{ "reply": "..." }` response from the Worker.

The Worker’s allowed browser origins and Realtime Database URL are public configuration in `wrangler.jsonc`. Keep `ALLOWED_ORIGINS` restricted to trusted WaterWatch origins. Before reading monitoring data or calling Gemini, the Worker uses the caller’s Firebase ID token to read `users/{uid}/role` and requires the role to be `admin`. Realtime Database rules independently restrict monitoring reads to administrators and preserve the device-only sensor upload paths.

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

After deployment and endpoint configuration, sign in to WaterWatch and try “Uulan ba ngayon sa Samang Norte?”, “Will it rain tomorrow?”, “What is the current water level?”, “Can heavy rain affect our monitored water level?”, and “Is there an increased flood concern based on the current readings?”. English and Filipino/Tagalog answers should follow the language of each question. A successful live test requires the Gemini secret, Firebase authenticated read rules, and the deployed Worker URL to be configured.
