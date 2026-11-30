# Legacy Firebase AI Callable

The dashboard now calls the Cloudflare Worker in `cloudflare/worker.js`. The Firebase callable in this folder is retained as a legacy implementation and is not the active chat endpoint. See [Cloudflare Worker setup](../cloudflare/README.md) for the active backend.

Deploying this legacy callable requires the Firebase project to use the Blaze plan and configure `GEMINI_API_KEY` with Firebase Secret Manager. Do not deploy it unless intentionally switching the dashboard back to Firebase Cloud Functions.

The existing analysis tests remain available with `npm test` from this folder.
