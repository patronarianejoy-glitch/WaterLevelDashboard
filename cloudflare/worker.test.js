import test from "node:test";
import assert from "node:assert/strict";
import worker, {
    convertUtcTimesInReply,
    formatManila,
    handleAssistantRequest
} from "./worker.js";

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

function createFirebaseToken(uid = "worker-test-admin") {
    const payload = btoa(JSON.stringify({ user_id: uid }))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    return `e30.${payload}.test-signature`;
}

function formatPhilippineTime(date) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
            timeZone: "Asia/Manila"
        }).formatToParts(date)
            .filter((part) => part.type !== "literal")
            .map(({ type, value }) => [type, value])
    );
    return `${parts.month} ${parts.day}, ${parts.year}, ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

function formatPhilippineDate(date) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: "Asia/Manila"
        }).formatToParts(date)
            .filter((part) => part.type !== "literal")
            .map(({ type, value }) => [type, value])
    );
    return `${parts.month} ${parts.day}, ${parts.year}`;
}

function createCurrentTime(date = new Date()) {
    return {
        label: "Current local time (Asia/Manila, UTC+8)",
        isoTimestamp: date.toISOString(),
        humanReadable: formatPhilippineTime(date)
    };
}

function createWeatherForecast({
    fetchedAt = new Date(),
    currentWeatherCode = 2,
    hourlyWeatherCode = 65,
    dailyWeatherCode = 63
} = {}) {
    const toManilaDateTime = (date) =>
        new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);
    const currentTime = Date.now();
    const firstFutureHour = Math.ceil(currentTime / 3_600_000) * 3_600_000
        + 8 * 60 * 60 * 1000;
    const todayInManila = new Date(currentTime + 8 * 60 * 60 * 1000);

    return {
        source: "Open-Meteo Forecast API",
        location: "Samang Norte, Bolinao, Pangasinan, Philippines",
        timezone: "Asia/Manila",
        weatherLocationMatchesMonitor: true,
        fetchedAt: fetchedAt.toISOString(),
        current: {
            time: toManilaDateTime(new Date(currentTime)),
            temperatureC: 28.5,
            apparentTemperatureC: 32.1,
            weatherCode: currentWeatherCode,
            precipitationMm: 1.2,
            humidityPct: 85,
            windSpeedKmh: 20.4
        },
        hourlyForecast: Array.from({ length: 24 }, (_, index) => ({
            time: toManilaDateTime(new Date(firstFutureHour + index * 3_600_000)),
            temperatureC: 29,
            precipitationProbabilityPct: 90,
            precipitationMm: 4.5,
            weatherCode: hourlyWeatherCode
        })),
        dailyForecast: Array.from({ length: 7 }, (_, index) => {
            const date = new Date(todayInManila.getTime() + index * 24 * 60 * 60 * 1000)
                .toISOString()
                .slice(0, 10);
            return {
                date,
                weatherCode: dailyWeatherCode,
                temperatureMaxC: 33,
                temperatureMinC: 25,
                precipitationProbabilityPct: 90,
                precipitationMm: 12.5,
                windSpeedKmh: 22
            };
        })
    };
}

function createRequest(messages, {
    token = createFirebaseToken(),
    origin = allowedOrigin,
    currentTime = createCurrentTime(),
    weather
} = {}) {
    return new Request("https://waterwatch-ai.example.workers.dev/", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Origin: origin
        },
        body: JSON.stringify({
            messages,
            currentTime,
            ...(weather === undefined ? {} : { weather })
        })
    });
}

function createSuccessfulFetch(calls = [], generatedReply = "Hello from the WaterWatch assistant.") {
    return async (input, init = {}) => {
        const url = new URL(input);
        calls.push({ url, init });

        if (url.hostname === "generativelanguage.googleapis.com") {
            assert.equal(init.headers["x-goog-api-key"], environment.GEMINI_API_KEY);
            return new Response(JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: generatedReply }]
                    }
                }]
            }), { status: 200 });
        }

        if (url.pathname.endsWith("/role.json")) {
            return Response.json("admin");
        }
        if (url.pathname.endsWith("/waterLevel.json")) {
            return Response.json({
                distance_cm: 55,
                updated: Math.floor(Date.now() / 1000)
            });
        }
        if (url.pathname.endsWith("/sensorData.json")) {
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
    assert.equal(body.weatherContextEnabled, true);
    assert.equal(body.currentSensorRecordSelectionEnabled, true);
    assert.equal(body.model, "gemini-3.5-flash-lite");
    assert.doesNotMatch(JSON.stringify(body), /test-secret/);
});

test("Worker denies non-admin users before reading monitoring data or calling Gemini", async () => {
    let geminiCalled = false;
    const firebasePaths = [];
    const response = await handleAssistantRequest(
        createRequest([{ role: "user", content: "What is the water level?" }], {
            token: createFirebaseToken("rules-test-device")
        }),
        environment,
        async (input) => {
            const url = new URL(input);
            if (url.hostname === "generativelanguage.googleapis.com") {
                geminiCalled = true;
                return Response.json({});
            }
            firebasePaths.push(url.pathname);
            assert.match(url.pathname, /\/users\/rules-test-device\/role\.json$/);
            return Response.json("device");
        }
    );
    const body = await response.json();

    assert.equal(response.status, 403);
    assert.equal(body.category, "ADMIN_REQUIRED");
    assert.deepEqual(firebasePaths, [
        "/users/rules-test-device/role.json"
    ]);
    assert.equal(geminiCalled, false);
});

test("Worker rejects malformed Firebase ID tokens before contacting Firebase", async () => {
    let fetchCalled = false;
    const response = await handleAssistantRequest(
        createRequest([{ role: "user", content: "Hello" }], {
            token: "not-a-firebase-token"
        }),
        environment,
        async () => {
            fetchCalled = true;
            return Response.json(null);
        }
    );
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.category, "FIREBASE_PERMISSION_ERROR");
    assert.equal(fetchCalled, false);
});

test("Manila formatter and reply safety net convert UTC timestamps", () => {
    const utcDate = new Date("2026-12-01T12:57:46Z");
    assert.equal(formatManila(utcDate), "December 1, 2026, 8:57 PM");
    assert.equal(
        convertUtcTimesInReply("Recorded on December 1, 2026, at 12:57:46 UTC."),
        "Recorded on December 1, 2026, 8:57 PM."
    );
    assert.equal(
        convertUtcTimesInReply("It was 1:00 PM UTC today."),
        "It was 9:00 PM today."
    );
    assert.equal(
        convertUtcTimesInReply("At 2026-12-01T12:57:46Z"),
        "At December 1, 2026, 8:57 PM"
    );
    assert.equal(
        convertUtcTimesInReply("The local time is 9:00 PM GMT+8 (Asia/Manila)."),
        "The local time is 9:00 PM."
    );
    assert.equal(formatManila(new Date("2019-12-31T23:59:59Z")), "time unavailable");
    assert.doesNotMatch(
        convertUtcTimesInReply("December 1, 2026, at 12:57:46 UTC (Philippine Time)."),
        /UTC|Philippine Time/
    );
});

test("Worker sanitizes timezone labels in generated replies before returning them", async () => {
    const originalInfo = console.info;
    console.info = () => {};
    try {
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "When was it recorded?" }]),
            environment,
            createSuccessfulFetch([], "Recorded on December 1, 2026, at 12:57:46 UTC.")
        );
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.reply, "Recorded on December 1, 2026, 8:57 PM.");
        assert.doesNotMatch(body.reply, /UTC|GMT|Philippine Time|Asia\/Manila|PHT/);
    } finally {
        console.info = originalInfo;
    }
});

test("Worker authenticates, reads existing Firebase paths, and returns generated text", async () => {
    const calls = [];
    const originalInfo = console.info;
    console.info = () => {};
    try {
        const idToken = createFirebaseToken();
        const response = await handleAssistantRequest(
            createRequest([{ role: "user", content: "Hello" }], { token: idToken }),
            environment,
            createSuccessfulFetch(calls)
        );
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.reply, "Hello from the WaterWatch assistant.");
        assert.equal(calls.length, 7);
        const firebaseCalls = calls.filter(({ url }) =>
            url.hostname !== "generativelanguage.googleapis.com"
        );
        assert.ok(firebaseCalls.every(({ url }) =>
            url.searchParams.get("auth") === idToken
        ));
        assert.ok(firebaseCalls.some(({ url }) =>
            url.pathname.endsWith("/users/worker-test-admin/role.json")
        ));
        assert.ok(calls.some(({ url }) => url.pathname.endsWith("/waterLevel.json")));
        assert.ok(calls.some(({ url }) => url.pathname.endsWith("/sensorData.json")));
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
        assert.match(systemInstruction, /NOW: .+, \d{1,2}:\d{2} [AP]M/);
        assert.match(systemInstruction, /never mention UTC/i);
        assert.match(systemInstruction, /Always state dates and times in the provided Asia\/Manila local time/);
        assert.match(systemInstruction, /Use ONLY the provided NOW, LAST READING TIME, READING AGE, READING FRESHNESS and SENSOR STATUS/);
        assert.match(systemInstruction, /dailyForecast\[1\] for tomorrow's forecast/);
        assert.match(systemInstruction, /If asked what time it is, answer with NOW/);
        assert.match(systemInstruction, /If asked about the latest reading, answer with LAST READING TIME and READING AGE/);
        assert.match(systemInstruction, /Answer the user's actual question first/i);
        assert.match(systemInstruction, /English or Filipino\/Tagalog/i);
        assert.match(systemInstruction, /offline or delayed.*latest recorded reading/i);
        assert.match(systemInstruction, /Verified Firebase analysis/);
    } finally {
        console.info = originalInfo;
    }
});

test("Worker provides Open-Meteo and authoritative Firebase context for requested questions", async () => {
    const questions = [
        "Uulan ba ngayon sa Samang Norte?",
        "Will it rain tomorrow?",
        "What is the current weather?",
        "How much rain is expected?",
        "Is heavy rainfall expected?",
        "Can rainfall affect our monitored water level?",
        "What is the current water level?",
        "Can heavy rain affect our monitored water level?",
        "Is there an increased flood concern based on the current readings?"
    ];
    const weather = createWeatherForecast();
    const originalInfo = console.info;
    console.info = () => {};
    try {
        for (const question of questions) {
            let geminiBody;
            const successfulFetch = createSuccessfulFetch(
                [],
                "Mocked response for integration coverage."
            );
            const response = await handleAssistantRequest(
                createRequest([{ role: "user", content: question }], { weather }),
                environment,
                async (input, init = {}) => {
                    if (new URL(input).hostname === "generativelanguage.googleapis.com") {
                        geminiBody = JSON.parse(init.body);
                    }
                    return successfulFetch(input, init);
                }
            );
            assert.equal(response.status, 200);
            assert.equal(
                geminiBody.contents[0].parts[0].text,
                question,
                `The Worker should pass the user's question unchanged: ${question}`
            );

            const systemInstruction = geminiBody.systemInstruction.parts[0].text;
            const sensorMarker = "Verified Firebase analysis: ";
            const weatherMarker = "Schema-checked Open-Meteo forecast context: ";
            const sensorAnalysis = JSON.parse(
                systemInstruction.slice(systemInstruction.indexOf(sensorMarker) + sensorMarker.length)
                    .split("\n")[0]
            );
            const weatherContext = JSON.parse(
                systemInstruction.slice(systemInstruction.indexOf(weatherMarker) + weatherMarker.length)
                    .split("\n")[0]
            );
            assert.equal(sensorAnalysis.current.levelM, 0.45);
            assert.equal(sensorAnalysis.current.condition, "warning");
            assert.equal(sensorAnalysis.thresholds.warningLevel, 0.4);
            assert.equal(sensorAnalysis.thresholds.criticalLevel, 0.7);
            assert.equal(weatherContext.current.condition, "Partly cloudy");
            assert.equal(weatherContext.weatherLocationMatchesMonitor, true);
            assert.equal(weatherContext.current.temperatureC, 28.5);
            assert.equal(weatherContext.current.rainProbabilityPct, 90);
            assert.equal(weatherContext.current.humidityPct, 85);
            assert.equal(weatherContext.current.windSpeedKmh, 20.4);
            assert.equal(weatherContext.hourlyForecast.length, 24);
            assert.equal(weatherContext.hourlyForecast[0].precipitationMm, 4.5);
            assert.equal(weatherContext.hourlyForecast[0].condition, "Heavy rain");
            assert.equal(weatherContext.dailyForecast.length, 7);
            assert.equal(weatherContext.dailyForecast[0].precipitationMm, 12.5);
            assert.equal(weatherContext.dailyForecast[1].precipitationProbabilityPct, 90);
            assert.equal(weatherContext.dailyForecast[1].precipitationMm, 12.5);
            assert.match(systemInstruction, /same language as the user's latest question/i);
            assert.match(systemInstruction, /current for current conditions and measurements/i);
            assert.match(systemInstruction, /dailyForecast\[1\] for tomorrow's forecast/i);
            assert.match(systemInstruction, /Do not say there is no weather feed when valid weather context is present/i);
            assert.match(systemInstruction, /increased concern as a cautious advisory/i);
            assert.match(systemInstruction, /Rain probability is the chance of precipitation, not a probability of flooding/i);
            assert.match(systemInstruction, /Never claim flooding is occurring or certain based on weather forecasts alone/i);
        }
    } finally {
        console.info = originalInfo;
    }
});

test("Worker accepts another forecast timezone without applying it to monitored-site risk", async () => {
    const weather = createWeatherForecast();
    weather.location = "Tokyo, Tokyo, Japan";
    weather.timezone = "Asia/Tokyo";
    weather.weatherLocationMatchesMonitor = false;
    const formatInTokyo = (value, includeTime) => {
        const sourceDate = includeTime
            ? new Date(`${value}:00+08:00`)
            : new Date(`${value}T12:00:00+08:00`);
        const parts = Object.fromEntries(
            new Intl.DateTimeFormat("en-CA", {
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
                ...(includeTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
                timeZone: "Asia/Tokyo"
            }).formatToParts(sourceDate)
                .filter((part) => part.type !== "literal")
                .map(({ type, value: partValue }) => [type, partValue])
        );
        const date = `${parts.year}-${parts.month}-${parts.day}`;
        return includeTime ? `${date}T${parts.hour}:${parts.minute}` : date;
    };
    weather.current.time = formatInTokyo(weather.current.time, true);
    weather.hourlyForecast = weather.hourlyForecast.map((hour) => ({
        ...hour,
        time: formatInTokyo(hour.time, true)
    }));
    weather.dailyForecast = weather.dailyForecast.map((day) => ({
        ...day,
        date: formatInTokyo(day.date, false)
    }));

    let geminiBody;
    const successfulFetch = createSuccessfulFetch();
    const response = await handleAssistantRequest(
        createRequest([{ role: "user", content: "Will it rain tomorrow?" }], { weather }),
        environment,
        async (input, init = {}) => {
            if (new URL(input).hostname === "generativelanguage.googleapis.com") {
                geminiBody = JSON.parse(init.body);
            }
            return successfulFetch(input, init);
        }
    );
    const instruction = geminiBody.systemInstruction.parts[0].text;
    const marker = "Schema-checked Open-Meteo forecast context: ";
    const context = JSON.parse(instruction.slice(instruction.indexOf(marker) + marker.length)
        .split("\n")[0]);

    assert.equal(response.status, 200);
    assert.equal(context.location, "Tokyo, Tokyo, Japan");
    assert.equal(context.timezone, "Asia/Tokyo");
    assert.equal(context.weatherLocationMatchesMonitor, false);
    assert.match(instruction, /do not use that forecast to assess risk at the monitored water-level sensor/i);
});

test("Worker excludes stale or out-of-range client weather context", async () => {
    const staleWeather = createWeatherForecast({
        fetchedAt: new Date(Date.now() - 2 * 60 * 60 * 1000)
    });
    const invalidWeather = createWeatherForecast();
    invalidWeather.current.temperatureC = 999;
    const invalidTimezoneWeather = createWeatherForecast();
    invalidTimezoneWeather.timezone = "Not/A_Real_Timezone";
    const originalInfo = console.info;
    console.info = () => {};
    try {
        for (const weather of [staleWeather, invalidWeather, invalidTimezoneWeather]) {
            let geminiBody;
            const successfulFetch = createSuccessfulFetch();
            const response = await handleAssistantRequest(
                createRequest(
                    [{ role: "user", content: "Will it rain tomorrow?" }],
                    { weather }
                ),
                environment,
                async (input, init = {}) => {
                    if (new URL(input).hostname === "generativelanguage.googleapis.com") {
                        geminiBody = JSON.parse(init.body);
                    }
                    return successfulFetch(input, init);
                }
            );
            const systemInstruction = geminiBody.systemInstruction.parts[0].text;
            assert.equal(response.status, 200);
            assert.match(systemInstruction, /UNAVAILABLE\. No fresh forecast data was supplied/);
            assert.doesNotMatch(systemInstruction, /"temperatureC":28\.5/);
        }
    } finally {
        console.info = originalInfo;
    }
});

test("Worker uses Manila time and normalizes Firebase seconds and milliseconds", async () => {
    const now = new Date();
    const nowMs = now.getTime();
    const updatedMs = nowMs - 150_000;
    const historySeconds = Math.floor((nowMs - 5 * 60_000) / 1000);
    const historyMilliseconds = nowMs - 3 * 60_000;
    const invalidHistorySeconds = Math.floor(Date.UTC(2019, 0, 1) / 1000);
    const history = {
        [String(historySeconds)]: { distance_cm: 70 },
        [String(historyMilliseconds)]: { distance_cm: 50 },
        [String(invalidHistorySeconds)]: { distance_cm: 80 }
    };
    const request = createRequest(
        [{ role: "user", content: "When was the last reading?" }],
        { currentTime: createCurrentTime(now) }
    );
    const originalInfo = console.info;
    console.info = () => {};
    let geminiBody;
    try {
        const response = await handleAssistantRequest(request, environment, async (input, init = {}) => {
            const url = new URL(input);
            if (url.pathname.endsWith("/role.json")) return Response.json("admin");
            if (url.hostname === "generativelanguage.googleapis.com") {
                geminiBody = JSON.parse(init.body);
                return Response.json({
                    candidates: [{
                        content: { parts: [{ text: "The reading is stale." }] }
                    }]
                });
            }
            if (url.pathname.endsWith("/waterLevel.json")) {
                return Response.json({ distance_cm: 55, updated: updatedMs });
            }
            if (url.pathname.endsWith("/sensorData.json")) {
                return Response.json({ distance_cm: 55, updated: updatedMs });
            }
            if (url.pathname.endsWith("/settings/criticalLevel.json")) return Response.json(0.7);
            if (url.pathname.endsWith("/settings/warningLevel.json")) return Response.json(0.4);
            if (url.pathname.endsWith("/history.json")) return Response.json(history);
            throw new Error("Unexpected test URL.");
        });
        const result = await response.json();
        assert.equal(response.status, 200);
        assert.equal(result.reply, "The reading is stale.");

        const systemInstruction = geminiBody.systemInstruction.parts[0].text;
        const analysisMarker = "Verified Firebase analysis: ";
        const analysis = JSON.parse(
            systemInstruction.slice(systemInstruction.lastIndexOf(analysisMarker) + analysisMarker.length)
                .split("\n")[0]
        );
        assert.match(systemInstruction, /NOW: .+, \d{1,2}:\d{2} [AP]M/);
        assert.equal(analysis.current.updatedAt, formatPhilippineTime(new Date(updatedMs)));
        assert.equal(analysis.current.sensorConnection, "offline or delayed");
        assert.equal(analysis.timeFacts.lastReadingTime, formatPhilippineTime(new Date(updatedMs)));
        assert.equal(analysis.timeFacts.readingAge, "2 minutes 30 seconds ago");
        assert.equal(analysis.timeFacts.sensorStatus, "offline or delayed");
        assert.equal(analysis.historyTimestampUnavailable, "time unavailable");
        assert.equal(analysis.historyTimestampUnavailableCount, 1);
        assert.ok(analysis.historyReadings.some(({ time }) =>
            time === formatPhilippineTime(new Date(historySeconds * 1000))
        ));
        assert.ok(analysis.historyReadings.some(({ time }) =>
            time === formatPhilippineTime(new Date(Math.floor(historyMilliseconds / 1000) * 1000))
        ));
        assert.equal(
            analysis.todaySummaryManila.dateManila,
            formatPhilippineDate(now)
        );
        assert.doesNotMatch(systemInstruction, /ISO timestamp:/);
        assert.ok(!systemInstruction.includes(now.toISOString()));
        assert.doesNotMatch(JSON.stringify(analysis), /\d{4}-\d{2}-\d{2}T.*Z/);
    } finally {
        console.info = originalInfo;
    }
});

test("Worker uses the newest current sensor record, never history, for freshness", async (t) => {
    const nowMs = Date.parse("2026-12-07T13:00:00Z");
    const sensorDataUpdated = Date.parse("2026-12-05T12:00:00Z");
    const historyUpdated = Math.floor((nowMs - 10_000) / 1000);
    t.mock.method(Date, "now", () => nowMs);
    const originalInfo = console.info;
    console.info = () => {};
    let geminiBody;
    try {
        const response = await handleAssistantRequest(
            createRequest(
                [{ role: "user", content: "What is the current water level?" }],
                { currentTime: createCurrentTime(new Date(nowMs)) }
            ),
            environment,
            async (input, init = {}) => {
                const url = new URL(input);
                if (url.pathname.endsWith("/role.json")) return Response.json("admin");
                if (url.hostname === "generativelanguage.googleapis.com") {
                    geminiBody = JSON.parse(init.body);
                    return Response.json({
                        candidates: [{
                            content: { parts: [{ text: "The latest recorded level is stale." }] }
                        }]
                    });
                }
                if (url.pathname.endsWith("/waterLevel.json")) {
                    return Response.json({
                        distance_cm: 80,
                        updated: Math.floor(Date.parse("2026-12-04T12:00:00Z") / 1000)
                    });
                }
                if (url.pathname.endsWith("/sensorData.json")) {
                    return Response.json({
                        distance_cm: 45,
                        updated: Math.floor(sensorDataUpdated / 1000)
                    });
                }
                if (url.pathname.endsWith("/settings/criticalLevel.json")) {
                    return Response.json(0.7);
                }
                if (url.pathname.endsWith("/settings/warningLevel.json")) {
                    return Response.json(0.4);
                }
                if (url.pathname.endsWith("/history.json")) {
                    return Response.json({
                        [String(historyUpdated)]: { distance_cm: 1 }
                    });
                }
                throw new Error("Unexpected test URL.");
            }
        );
        const body = await response.json();
        const systemInstruction = geminiBody.systemInstruction.parts[0].text;
        const analysisMarker = "Verified Firebase analysis: ";
        const analysis = JSON.parse(
            systemInstruction.slice(systemInstruction.lastIndexOf(analysisMarker) + analysisMarker.length)
                .split("\n")[0]
        );

        assert.equal(response.status, 200);
        assert.equal(body.reply, "The latest recorded level is stale.");
        assert.equal(analysis.current.levelM, 0.55);
        assert.equal(analysis.current.updatedAt, formatPhilippineTime(new Date(sensorDataUpdated)));
        assert.equal(analysis.current.freshness, "stale");
        assert.equal(analysis.current.sensorConnection, "offline or delayed");
        assert.equal(
            analysis.timeFacts.lastReadingTime,
            formatPhilippineTime(new Date(sensorDataUpdated))
        );
        assert.notEqual(
            analysis.timeFacts.lastReadingTime,
            formatPhilippineTime(new Date(historyUpdated * 1000))
        );
        assert.equal(analysis.timeFacts.sensorStatus, "offline or delayed");
        assert.match(systemInstruction, /READING FRESHNESS: stale/);
    } finally {
        console.info = originalInfo;
    }
});

test("Worker calculates exact Manila time facts from its clock and ISO reading timestamp", async (t) => {
    const nowMs = Date.parse("2026-12-01T13:00:30Z");
    t.mock.method(Date, "now", () => nowMs);
    const originalInfo = console.info;
    console.info = () => {};
    let geminiBody;
    try {
        const request = createRequest(
            [{ role: "user", content: "What time is it and when was the last reading?" }],
            {
                currentTime: {
                    isoTimestamp: "2026-12-01T08:00:30Z",
                    humanReadable: "4:00 PM"
                }
            }
        );
        const response = await handleAssistantRequest(request, environment, async (input, init = {}) => {
            const url = new URL(input);
            if (url.pathname.endsWith("/role.json")) return Response.json("admin");
            if (url.hostname === "generativelanguage.googleapis.com") {
                geminiBody = JSON.parse(init.body);
                return Response.json({
                    candidates: [{
                        content: {
                            parts: [{
                                text: "It is 1:00 PM UTC. The reading was recorded on December 1, 2026, at 12:57:46 UTC."
                            }]
                        }
                    }]
                });
            }
            if (url.pathname.endsWith("/waterLevel.json")) {
                return Response.json({
                    distance_cm: 55,
                    updated: "2026-12-01T12:57:46Z"
                });
            }
            if (url.pathname.endsWith("/sensorData.json")) {
                return Response.json({
                    distance_cm: 55,
                    updated: "2026-12-01T12:57:46Z"
                });
            }
            if (url.pathname.endsWith("/settings/criticalLevel.json")) return Response.json(0.7);
            if (url.pathname.endsWith("/settings/warningLevel.json")) return Response.json(0.4);
            if (url.pathname.endsWith("/history.json")) return Response.json(null);
            throw new Error("Unexpected test URL.");
        });
        const body = await response.json();
        const systemInstruction = geminiBody.systemInstruction.parts[0].text;
        const analysisMarker = "Verified Firebase analysis: ";
        const analysis = JSON.parse(
            systemInstruction.slice(systemInstruction.lastIndexOf(analysisMarker) + analysisMarker.length)
                .split("\n")[0]
        );

        assert.equal(response.status, 200);
        assert.equal(analysis.timeFacts.now, "December 1, 2026, 9:00 PM");
        assert.equal(analysis.timeFacts.lastReadingTime, "December 1, 2026, 8:57 PM");
        assert.equal(analysis.timeFacts.readingAge, "2 minutes 44 seconds ago");
        assert.equal(analysis.timeFacts.sensorStatus, "offline or delayed");
        assert.match(systemInstruction, /NOW: December 1, 2026, 9:00 PM/);
        assert.match(systemInstruction, /LAST READING TIME: December 1, 2026, 8:57 PM/);
        assert.doesNotMatch(JSON.stringify(analysis), /UTC|Z/);
        assert.doesNotMatch(body.reply, /UTC|GMT|Philippine Time|Asia\/Manila|PHT/);
        assert.equal(
            body.reply,
            "It is 9:00 PM. The reading was recorded on December 1, 2026, 8:57 PM."
        );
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
        assert.match(body.diagnostic, /users\/worker-test-admin\/role.*Permission denied/i);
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
            if (url.pathname.endsWith("/role.json")) return Response.json("admin");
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
