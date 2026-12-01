import test from "node:test";
import assert from "node:assert/strict";
import worker, { handleAssistantRequest } from "./worker.js";

const databaseUrl =
    "https://waterlevelmonitoringsyst-30a3c-default-rtdb.europe-west1.firebasedatabase.app";
const allowedOrigins = [
    "http://localhost:5500",
    "http://127.0.0.1:5500",
    "https://waterlevelmonitoringsyst-30a3c.web.app",
    "https://waterlevelmonitoringsyst-30a3c.firebaseapp.com"
];
const allowedOrigin = allowedOrigins[2];
const environment = {
    ALLOWED_ORIGINS: allowedOrigins.join(","),
    FIREBASE_DATABASE_URL: databaseUrl,
    GEMINI_API_KEY: "test-secret"
};

function createRequest(messages, { token = "test-firebase-id-token", origin = allowedOrigin } = {}) {
    return new Request("https://waterwatch-ai.example.workers.dev/", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Origin: origin
        },
        body: JSON.stringify({ messages })
    });
}

function createSuccessfulFetch(calls = []) {
    return async (input, init = {}) => {
        const url = new URL(input);
        calls.push({ url, init });

        if (url.hostname === "generativelanguage.googleapis.com") {
            assert.equal(init.headers["x-goog-api-key"], environment.GEMINI_API_KEY);
            return new Response(JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: "Hello from the WaterWatch assistant." }]
                    }
                }]
            }), { status: 200 });
        }

        if (url.pathname.endsWith("/waterLevel.json")) {
            return Response.json({
                distance_cm: 55,
                updated: Math.floor(Date.now() / 1000)
            });
        }
        if (url.pathname.endsWith("/settings/criticalLevel.json")) {
            return Response.json(0.7);
        }
        if (url.pathname.endsWith("/settings/warningLevel.json")) {
            return Response.json(0.4);
        }
        if (url.pathname.endsWith("/history.json")) {
            return Response.json(null);
        }
        throw new Error("Unexpected test URL.");
    };
}

test("Worker health reports secret presence without returning the secret", async () => {
    const request = new Request("https://waterwatch-ai.example.workers.dev/health");
    const response = await handleAssistantRequest(request, environment, fetch);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.geminiConfigured, true);
    assert.equal(body.databaseConfigured, true);
    assert.equal(body.model, "gemini-3.5-flash-lite");
    assert.doesNotMatch(JSON.stringify(body), /test-secret/);
});

test("Worker authenticates, reads existing Firebase paths, and returns generated text", async () => {
    const calls = [];
    const originalInfo = console.info;
    console.info = () => {};
    try {
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "Hello" }]),
            environment,
            createSuccessfulFetch(calls)
        );
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.reply, "Hello from the WaterWatch assistant.");
        assert.equal(calls.length, 5);
        assert.ok(calls.slice(0, 4).every(({ url }) =>
            url.searchParams.get("auth") === "test-firebase-id-token"
        ));
        assert.ok(calls.some(({ url }) => url.pathname.endsWith("/settings/criticalLevel.json")));
        assert.ok(calls.some(({ url }) => url.pathname.endsWith("/settings/warningLevel.json")));
        const historyUrl = calls.find(({ url }) => url.pathname.endsWith("/history.json"))?.url;
        assert.equal(historyUrl.searchParams.get("limitToLast"), "100");
        assert.equal(historyUrl.searchParams.get("orderBy"), '"$key"');
        assert.equal(historyUrl.searchParams.has("startAt"), false);
        const geminiCall = calls.find(({ url }) =>
            url.hostname === "generativelanguage.googleapis.com"
        );
        const geminiBody = JSON.parse(geminiCall.init.body);
        assert.equal(geminiBody.contents[0].parts[0].text, "Hello");
        const systemInstruction = geminiBody.systemInstruction.parts[0].text;
        assert.match(systemInstruction, /friendly, knowledgeable water-level monitoring companion/i);
        assert.match(systemInstruction, /Answer the user's actual question first/i);
        assert.match(systemInstruction, /English or Filipino\/Tagalog/i);
        assert.match(systemInstruction, /stale.*latest recorded reading/i);
        assert.match(systemInstruction, /Verified Firebase analysis/);
    } finally {
        console.info = originalInfo;
    }
});

test("Worker rejects missing Firebase auth without calling Firebase or Gemini", async () => {
    let fetchCount = 0;
    const request = createRequest([{ role: "user", content: "Hello" }], { token: "" });
    const originalError = console.error;
    console.error = () => {};
    try {
        const response = await handleAssistantRequest(request, environment, async () => {
            fetchCount += 1;
            return Response.json({});
        });
        const body = await response.json();

        assert.equal(response.status, 401);
        assert.equal(body.category, "FIREBASE_PERMISSION_ERROR");
        assert.equal(fetchCount, 0);
    } finally {
        console.error = originalError;
    }
});

test("Worker reports Firebase permission failures without calling Gemini", async () => {
    const originalError = console.error;
    const originalInfo = console.info;
    console.error = () => {};
    console.info = () => {};
    let geminiCalled = false;
    try {
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "What is the current water level?" }]),
            environment,
            async (input) => {
                const url = new URL(input);
                if (url.hostname === "generativelanguage.googleapis.com") {
                    geminiCalled = true;
                    return Response.json({});
                }
                return new Response(JSON.stringify({ error: "Permission denied" }), {
                    status: 401
                });
            }
        );
        const body = await response.json();

        assert.equal(response.status, 401);
        assert.equal(body.category, "FIREBASE_PERMISSION_ERROR");
        assert.match(body.diagnostic, /waterLevel.*Permission denied/i);
        assert.equal(geminiCalled, false);
    } finally {
        console.error = originalError;
        console.info = originalInfo;
    }
});

test("Worker returns sanitized provider diagnostics as JSON", async () => {
    const originalInfo = console.info;
    const originalError = console.error;
    console.info = () => {};
    console.error = () => {};
    try {
        const successfulFirebaseFetch = createSuccessfulFetch();
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "Hello" }]),
            environment,
            async (input, init) => {
                const url = new URL(input);
                if (url.hostname === "generativelanguage.googleapis.com") {
                    return Response.json({
                        error: {
                            message: "API key not valid. Please pass a valid API key.",
                            status: "INVALID_ARGUMENT"
                        }
                    }, { status: 401 });
                }
                return successfulFirebaseFetch(input, init);
            }
        );
        const body = await response.json();

        assert.equal(response.status, 502);
        assert.equal(body.category, "INVALID_API_KEY");
        assert.match(body.diagnostic, /HTTP 401.*API key not valid/i);
        assert.doesNotMatch(JSON.stringify(body), /test-secret/);
    } finally {
        console.info = originalInfo;
        console.error = originalError;
    }
});

test("Worker categorizes empty Gemini text separately", async () => {
    const originalInfo = console.info;
    const originalError = console.error;
    console.info = () => {};
    console.error = () => {};
    try {
        const fetchImpl = async (input) => {
            const url = new URL(input);
            if (url.hostname === "generativelanguage.googleapis.com") {
                return Response.json({
                    candidates: [{ content: { parts: [{ thought: true, text: "hidden" }] } }]
                });
            }
            if (url.pathname.endsWith("/waterLevel.json")) {
                return Response.json({
                    distance_cm: 55,
                    updated: Math.floor(Date.now() / 1000)
                });
            }
            if (url.pathname.endsWith("/settings/criticalLevel.json")
                || url.pathname.endsWith("/settings/warningLevel.json")) {
                return Response.json(null);
            }
            return Response.json(null);
        };
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "Hello" }]),
            environment,
            fetchImpl
        );
        const body = await response.json();

        assert.equal(response.status, 502);
        assert.equal(body.category, "EMPTY_AI_RESPONSE");
    } finally {
        console.info = originalInfo;
        console.error = originalError;
    }
});

test("Worker preflight allows each configured dashboard origin", async () => {
    for (const origin of allowedOrigins) {
        const request = new Request("https://waterwatch-ai.example.workers.dev/", {
            method: "OPTIONS",
            headers: {
                Origin: origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type"
            }
        });
        const response = await handleAssistantRequest(request, environment, fetch);

        assert.equal(response.status, 204);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
        assert.match(response.headers.get("Access-Control-Allow-Headers"), /Authorization/i);
    }
});

test("Worker fetch handles preflight before running the route handler", async () => {
    const request = new Request("https://waterwatch-ai.example.workers.dev/not-a-route", {
        method: "OPTIONS",
        headers: {
            Origin: allowedOrigin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type"
        }
    });
    const response = await worker.fetch(request, environment);

    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
    assert.equal(response.headers.get("Vary"), "Origin");
    assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
    assert.equal(response.headers.get("Access-Control-Allow-Headers"), "Content-Type, Authorization");
    assert.equal(response.headers.get("Access-Control-Max-Age"), "86400");
});

test("Worker reports a disallowed origin in JSON without granting CORS access", async () => {
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        const response = await handleAssistantRequest(
            new Request("https://waterwatch-ai.example.workers.dev/", {
                method: "POST",
                headers: { Origin: "http://localhost:5000" }
            }),
            environment,
            fetch
        );
        const body = await response.json();

        assert.equal(response.status, 403);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
        assert.match(body.diagnostic, /localhost:5000.*ALLOWED_ORIGINS/);
    } finally {
        console.warn = originalWarn;
    }
});

test("Worker returns a CORS-readable 404 for an unsupported route", async () => {
    const request = new Request("https://waterwatch-ai.example.workers.dev/chat", {
        method: "POST",
        headers: { Origin: allowedOrigin }
    });
    const originalError = console.error;
    console.error = () => {};
    try {
        const response = await handleAssistantRequest(request, environment, fetch);
        const body = await response.json();

        assert.equal(response.status, 404);
        assert.equal(body.category, "BACKEND_ERROR");
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
    } finally {
        console.error = originalError;
    }
});

test("Worker reports unexpected handler failures as CORS-readable HTTP 500", async () => {
    const originalError = console.error;
    console.error = () => {};
    try {
        const request = {
            headers: new Headers({ Origin: allowedOrigin }),
            method: "GET",
            url: "not-a-valid-url"
        };
        const response = await worker.fetch(request, environment);
        const body = await response.json();

        assert.equal(response.status, 500);
        assert.equal(body.category, "BACKEND_ERROR");
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
    } finally {
        console.error = originalError;
    }
});
