export function extractGeminiReply(response) {
    const parts = response?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";

    return parts
        .filter((part) => part && part.thought !== true && typeof part.text === "string")
        .map((part) => part.text)
        .join("")
        .trim();
}

export function parseGeminiResponse(response) {
    const parts = response?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) {
        return { category: "INVALID_RESPONSE", reply: "" };
    }

    const reply = extractGeminiReply(response);
    return reply
        ? { category: null, reply }
        : { category: "EMPTY_AI_RESPONSE", reply: "" };
}

export function getFirebaseFailureCategory(error) {
    const code = String(error?.code || "").toUpperCase();
    const message = String(error?.message || "").toUpperCase();
    return code.includes("PERMISSION_DENIED") || message.includes("PERMISSION DENIED")
        ? "FIREBASE_PERMISSION_ERROR"
        : "FIREBASE_FUNCTION_ERROR";
}

export function sanitizeDiagnosticMessage(message) {
    if (typeof message !== "string") return "";
    return message
        .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
        .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
        .replace(/([?&](?:auth|idToken|access_token|refresh_token|token)=)[^&\s]+/gi, "$1[REDACTED]")
        .replace(/((?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|authorization)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[REDACTED]")
        .slice(0, 500);
}

export function getGeminiFailure(error) {
    const status = Number(error?.status ?? error?.response?.status);
    const errorCode = typeof error?.code === "string" ? error.code : "";
    const errorMessage = typeof error?.message === "string" ? error.message : "";
    const causeCode = typeof error?.cause?.code === "string" ? error.cause.code : "";
    const details = `${errorCode} ${errorMessage} ${causeCode}`.toLowerCase();

    if ([401, 403].includes(status)
        || /api_key_invalid|invalid api key|api key not valid/i.test(details)) {
        return {
            category: "INVALID_API_KEY",
            code: "failed-precondition",
            message: "WaterWatch AI credentials are not configured correctly. Please contact the system administrator."
        };
    }

    if (status === 404 || /model.*not found|model_not_found/.test(details)) {
        return {
            category: "MODEL_NOT_FOUND",
            code: "failed-precondition",
            message: "The configured AI model is unavailable. Please contact the system administrator."
        };
    }

    if (status === 429) {
        return {
            category: "GEMINI_API_ERROR",
            code: "resource-exhausted",
            message: "The AI service is busy. Please wait a moment and try again."
        };
    }

    if (/enotfound|eai_again|econnreset|etimedout|econnrefused|fetch failed|network error|socket hang up/i.test(details)) {
        return {
            category: "NETWORK_ERROR",
            code: "unavailable",
            message: "The AI service could not be reached. Please check the server connection and try again."
        };
    }

    return {
        category: "GEMINI_API_ERROR",
        code: "unavailable",
        message: "The AI service could not generate a response. Please try again later."
    };
}
