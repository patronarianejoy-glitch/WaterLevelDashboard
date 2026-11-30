const SENSOR_HEIGHT_CM = 100;
const DEFAULT_WARNING_LEVEL_M = 0.4;
const DEFAULT_CRITICAL_LEVEL_M = 0.7;
const MAX_HISTORY_RECORDS = 300;

function numericValue(...values) {
    for (const value of values) {
        if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    return null;
}

function classifyLevel(level, warningLevel, criticalLevel) {
    if (level >= criticalLevel) return "critical";
    if (level >= warningLevel) return "warning";
    return "normal";
}

function readThresholds(settings) {
    return {
        warningLevel: numericValue(
            settings.warningLevel,
            settings.warningThreshold,
            settings.warning_level
        ) ?? DEFAULT_WARNING_LEVEL_M,
        criticalLevel: numericValue(
            settings.criticalLevel,
            settings.criticalThreshold,
            settings.critical_level
        ) ?? DEFAULT_CRITICAL_LEVEL_M
    };
}

function parseHistory(historyNode, nowSeconds) {
    if (!historyNode || typeof historyNode !== "object") return [];
    return Object.entries(historyNode)
        .flatMap(([key, record]) => {
            if (!record || typeof record !== "object" || !/^\d+$/.test(key)) return [];
            const timestamp = Number(key);
            const distanceCm = numericValue(record.distance_cm);
            const date = new Date(timestamp * 1000);
            if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > nowSeconds
                || Number.isNaN(date.getTime()) || distanceCm === null || distanceCm < 0) {
                return [];
            }
            return [{
                timestamp,
                time: date.toISOString(),
                levelM: Math.max(0, SENSOR_HEIGHT_CM - distanceCm) / 100
            }];
        })
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-MAX_HISTORY_RECORDS);
}

function summarizeToday(historyReadings, nowMs) {
    const utcDate = new Date(nowMs).toISOString().slice(0, 10);
    const readings = historyReadings.filter((reading) => reading.time.startsWith(utcDate));
    if (readings.length === 0) {
        return { dateUtc: utcDate, count: 0, minLevelM: null, maxLevelM: null, averageLevelM: null };
    }

    const levels = readings.map((reading) => reading.levelM);
    const sum = levels.reduce((total, level) => total + level, 0);
    return {
        dateUtc: utcDate,
        count: readings.length,
        minLevelM: Math.min(...levels),
        maxLevelM: Math.max(...levels),
        averageLevelM: sum / levels.length
    };
}

function analyzeTrend(historyReadings, nowSeconds) {
    const recent = historyReadings.filter((reading) => nowSeconds - reading.timestamp <= 30 * 60);
    if (recent.length < 2) {
        return {
            direction: "insufficient_data",
            sampleCount: recent.length,
            changeM: null,
            intervalMinutes: null,
            rateMPerMinute: null,
            rapidRise: false
        };
    }

    const first = recent[0];
    const last = recent[recent.length - 1];
    const intervalMinutes = (last.timestamp - first.timestamp) / 60;
    const changeM = last.levelM - first.levelM;
    const rateMPerMinute = intervalMinutes > 0 ? changeM / intervalMinutes : null;
    const direction = changeM > 0.02 ? "increasing"
        : changeM < -0.02 ? "decreasing" : "stable";
    const rapidRise = intervalMinutes > 0 && intervalMinutes <= 30
        && changeM >= 0.1 && rateMPerMinute >= 0.02;

    return {
        direction,
        sampleCount: recent.length,
        changeM,
        intervalMinutes,
        rateMPerMinute,
        rapidRise
    };
}

export function buildSensorAnalysis({
    waterLevelData,
    settings = {},
    historyNode,
    nowMs = Date.now()
}) {
    const nowSeconds = Math.floor(nowMs / 1000);
    const thresholds = readThresholds(settings);
    const historyReadings = parseHistory(historyNode, nowSeconds);
    const distanceCm = numericValue(waterLevelData?.distance_cm);
    const updated = numericValue(waterLevelData?.updated);
    const updatedDate = Number.isSafeInteger(updated) && updated > 0
        ? new Date(updated * 1000)
        : null;
    const hasMeasurement = distanceCm !== null && distanceCm >= 0
        && updatedDate !== null && !Number.isNaN(updatedDate.getTime());
    const waterLevelM = hasMeasurement
        ? Math.max(0, SENSOR_HEIGHT_CM - distanceCm) / 100
        : null;
    const ageSeconds = hasMeasurement && updated <= nowSeconds
        ? nowSeconds - updated
        : null;
    const isFresh = ageSeconds !== null && ageSeconds <= 30;
    const condition = isFresh
        ? classifyLevel(waterLevelM, thresholds.warningLevel, thresholds.criticalLevel)
        : "unavailable";
    const trend = analyzeTrend(historyReadings, nowSeconds);
    const riskIndicators = [];

    if (condition === "critical") {
        riskIndicators.push("Fresh sensor reading is at or above the configured critical threshold.");
    } else if (condition === "warning") {
        riskIndicators.push("Fresh sensor reading has reached the configured warning threshold.");
    } else if (condition === "unavailable") {
        riskIndicators.push("A current flood-risk assessment is unavailable because no fresh valid sensor reading is available.");
    } else {
        riskIndicators.push("Fresh sensor reading is below the configured warning threshold.");
    }
    if (trend.rapidRise) {
        riskIndicators.push("Recent timestamped readings meet the rapid-rise indicator (at least 0.10 m in 30 minutes at 0.02 m/min or faster).");
    }

    const recommendations = condition === "critical"
        ? [
            "Follow official emergency instructions and local disaster-management alerts.",
            "Move to higher ground if authorities advise evacuation; avoid floodwater.",
            "Contact local emergency services if in immediate danger."
        ]
        : condition === "warning" || trend.rapidRise
            ? [
                "Monitor official weather and emergency alerts.",
                "Prepare essential items and review the household evacuation route.",
                "Do not enter floodwater."
            ]
            : condition === "normal"
                ? [
                    "Continue monitoring sensor readings.",
                    "Stay aware of official local weather and disaster-management updates."
                ]
                : [
                    "Check the sensor connection and wait for a fresh valid measurement.",
                    "Follow official local weather and emergency guidance."
                ];

    return {
        current: {
            levelM: waterLevelM,
            updatedAt: hasMeasurement ? updatedDate.toISOString() : null,
            ageSeconds,
            freshness: isFresh ? "fresh" : hasMeasurement ? "stale" : "unavailable",
            condition,
            lastKnownCondition: hasMeasurement
                ? classifyLevel(waterLevelM, thresholds.warningLevel, thresholds.criticalLevel)
                : null
        },
        thresholds,
        trend,
        riskIndicators,
        recommendations,
        todaySummaryUtc: summarizeToday(historyReadings, nowMs),
        historyReadings: historyReadings.slice(-80)
    };
}
