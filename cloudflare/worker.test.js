import test from "node:test";
import assert from "node:assert/strict";
import worker, { handleAssistantRequest } from "./worker.js";

const databaseUrl =
    "https://waterlevelmonitoringsyst-30a3c-default-rtdb.europe-west1.firebasedatabase.app";
const allowedOrigin = "https://waterlevelmonitoringsyst-30a3c.web.app";
const environment = {
    ALLOWED_ORIGINS: allowedOrigin,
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
        if (url.pathname.endsWith("/settings.json")) {
            return Response.json({ warningLevel: 0.4, criticalLevel: 0.7 });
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
        assert.equal(calls.length, 4);
        assert.ok(calls.slice(0, 3).every(({ url }) =>
            url.searchParams.get("auth") === "test-firebase-id-token"
        ));
        const historyUrl = calls.find(({ url }) => url.pathname.endsWith("/history.json"))?.url;
        assert.equal(historyUrl.searchParams.get("limitToLast"), "300");
        const startAt = historyUrl.searchParams.get("startAt");
        assert.match(startAt, /^"\d+"$/);
        assert.ok(Math.abs(
            Number(JSON.parse(startAt))
                - (Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60)
        ) <= 2);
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
        assert.equal(geminiCalled, false);
    } finally {
        console.error = originalError;
        console.info = originalInfo;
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
            if (url.pathname.endsWith("/settings.json")) {
                return Response.json({});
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

test("Worker preflight allows the configured dashboard origin", async () => {
    const request = new Request("https://waterwatch-ai.example.workers.dev/", {
        method: "OPTIONS",
        headers: {
            Origin: allowedOrigin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type"
        }
    });
    const response = await handleAssistantRequest(request, environment, fetch);

    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
    assert.match(response.headers.get("Access-Control-Allow-Headers"), /Authorization/i);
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
