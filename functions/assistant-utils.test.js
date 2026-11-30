import test from "node:test";
import assert from "node:assert/strict";
import {
    extractGeminiReply,
    getFirebaseFailureCategory,
    getGeminiFailure,
    parseGeminiResponse,
    sanitizeDiagnosticMessage
} from "./assistant-utils.js";

test("extractGeminiReply returns generated text and omits thought parts", () => {
    const response = {
        candidates: [{
            finishReason: "STOP",
            content: {
                role: "model",
                parts: [
                    { text: "Internal reasoning", thought: true },
                    { text: "The current reading is " },
                    { text: "unavailable." }
                ]
            }
        }]
    };

    assert.equal(extractGeminiReply(response), "The current reading is unavailable.");
});

test("extractGeminiReply returns empty text for missing or non-text content", () => {
    assert.equal(extractGeminiReply(null), "");
    assert.equal(extractGeminiReply({ candidates: [{ content: { parts: [{ thought: true, text: "hidden" }] } }] }), "");
});

test("parseGeminiResponse distinguishes malformed and empty model output", () => {
    assert.deepEqual(parseGeminiResponse(null), {
        category: "INVALID_RESPONSE",
        reply: ""
    });
    assert.deepEqual(parseGeminiResponse({
        candidates: [{ content: { parts: [{ thought: true, text: "hidden" }] } }]
    }), {
        category: "EMPTY_AI_RESPONSE",
        reply: ""
    });
});

test("getFirebaseFailureCategory distinguishes denied reads from other backend failures", () => {
    assert.equal(getFirebaseFailureCategory({ code: "PERMISSION_DENIED" }), "FIREBASE_PERMISSION_ERROR");
    assert.equal(getFirebaseFailureCategory({ code: "ECONNRESET" }), "FIREBASE_FUNCTION_ERROR");
});

test("getGeminiFailure classifies credential, model, network, and API errors", () => {
    assert.equal(getGeminiFailure({ status: 400, message: "API key not valid" }).category, "INVALID_API_KEY");
    assert.equal(getGeminiFailure({ status: 404 }).category, "MODEL_NOT_FOUND");
    assert.equal(getGeminiFailure({ status: 429 }).category, "GEMINI_API_ERROR");
    assert.equal(getGeminiFailure({ cause: { code: "ECONNRESET" } }).category, "NETWORK_ERROR");
    assert.equal(getGeminiFailure({ message: "internal" }).category, "GEMINI_API_ERROR");
    assert.equal(getGeminiFailure({ message: "internal" }).message,
        "The AI service could not generate a response. Please try again later.");
});

test("sanitizeDiagnosticMessage removes credential-like values", () => {
    const firebaseToken = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature";
    const sanitized = sanitizeDiagnosticMessage(
        `API key=private-value Authorization: Bearer abc123 password='secret-value' https://db.example/path.json?auth=${firebaseToken}`
    );
    assert.doesNotMatch(sanitized, /private-value|abc123|secret-value|signature/);
    assert.match(sanitized, /\[REDACTED\]/);
});
