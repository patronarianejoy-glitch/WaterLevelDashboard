import test from "node:test";
import assert from "node:assert/strict";
import { buildSensorAnalysis } from "./analysis.js";

const nowMs = Date.UTC(2026, 10, 25, 12, 0, 0);
const nowSeconds = nowMs / 1000;

function historyFromLevels(levels) {
    return Object.fromEntries(levels.map(({ minutesAgo, levelM }) => {
        const timestamp = nowSeconds - minutesAgo * 60;
        return [String(timestamp), { distance_cm: 100 - levelM * 100 }];
    }));
}

test("classifies a fresh sensor reading using configured thresholds", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 25, updated: nowSeconds },
        settings: { warningLevel: 0.4, criticalLevel: 0.7 },
        nowMs
    });

    assert.equal(result.current.levelM, 0.75);
    assert.equal(result.current.condition, "critical");
});

test("applies the warning threshold inclusively", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 60, updated: nowSeconds },
        settings: { warningLevel: 0.4, criticalLevel: 0.7 },
        nowMs
    });

    assert.equal(result.current.levelM, 0.4);
    assert.equal(result.current.condition, "warning");
});

test("does not describe a stale sensor measurement as a current status", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 20, updated: nowSeconds - 60 },
        settings: { warningLevel: 0.4, criticalLevel: 0.7 },
        nowMs
    });

    assert.equal(result.current.freshness, "stale");
    assert.equal(result.current.condition, "unavailable");
    assert.equal(result.current.lastKnownCondition, "critical");
});

test("detects a rapid increase only from timestamped history", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 40, updated: nowSeconds },
        historyNode: historyFromLevels([
            { minutesAgo: 10, levelM: 0.2 },
            { minutesAgo: 5, levelM: 0.31 },
            { minutesAgo: 1, levelM: 0.4 }
        ]),
        nowMs
    });

    assert.equal(result.trend.direction, "increasing");
    assert.equal(result.trend.rapidRise, true);
});

test("reports missing sensor readings and empty history without inventing values", () => {
    const result = buildSensorAnalysis({ waterLevelData: null, nowMs });

    assert.equal(result.current.levelM, null);
    assert.equal(result.current.condition, "unavailable");
    assert.equal(result.todaySummaryUtc.count, 0);
    assert.equal(result.todaySummaryUtc.averageLevelM, null);
});

test("rejects measurements with invalid timestamps", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 25, updated: Number.MAX_SAFE_INTEGER },
        nowMs
    });

    assert.equal(result.current.levelM, null);
    assert.equal(result.current.freshness, "unavailable");
});

test("does not treat a future-dated sensor measurement as fresh", () => {
    const result = buildSensorAnalysis({
        waterLevelData: { distance_cm: 25, updated: nowSeconds + 60 },
        nowMs
    });

    assert.equal(result.current.freshness, "stale");
    assert.equal(result.current.condition, "unavailable");
});

test("summarizes available records for today's UTC date", () => {
    const result = buildSensorAnalysis({
        historyNode: historyFromLevels([
            { minutesAgo: 20, levelM: 0.2 },
            { minutesAgo: 10, levelM: 0.4 }
        ]),
        nowMs
    });

    assert.equal(result.todaySummaryUtc.count, 2);
    assert.equal(result.todaySummaryUtc.minLevelM, 0.2);
    assert.equal(result.todaySummaryUtc.maxLevelM, 0.4);
    assert.ok(Math.abs(result.todaySummaryUtc.averageLevelM - 0.3) < 1e-10);
});
