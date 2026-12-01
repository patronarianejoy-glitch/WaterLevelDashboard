import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
    get,
    limitToLast,
    orderByKey,
    ref,
    set,
    query
} from "firebase/database";

const emulatorAddress = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const projectId = process.env.GCLOUD_PROJECT || "demo-waterwatch";
let testEnvironment;

before(async () => {
    if (!emulatorAddress) return;

    const [host, port] = emulatorAddress.split(":");
    const { rules } = JSON.parse(
        await readFile(new URL("../database.rules.json", import.meta.url), "utf8")
    );

    testEnvironment = await initializeTestEnvironment({
        projectId,
        database: {
            host,
            port: Number(port),
            rules: JSON.stringify({ rules })
        }
    });

    await testEnvironment.clearDatabase();
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
        const database = context.database();
        await set(ref(database, "users"), {
            "rules-test-admin": {
                email: "admin@example.com",
                role: "admin",
                name: "Rules Test Admin",
                createdAt: Date.now()
            },
            "rules-test-device": {
                email: "device@example.com",
                role: "device",
                name: "Rules Test Device",
                createdAt: Date.now()
            },
            "rules-test-legacy-resident": {
                email: "resident@example.com",
                role: "resident",
                name: "Legacy Resident",
                createdAt: Date.now()
            }
        });
        await set(ref(database, "waterLevel"), {
            distance_cm: 55,
            status: "Normal",
            updated: Math.floor(Date.now() / 1000)
        });
        await set(ref(database, "sensorData"), {
            distance_cm: 55,
            status: "Normal",
            updated: Math.floor(Date.now() / 1000)
        });
        await set(ref(database, "settings"), {
            criticalLevel: 0.7,
            warningLevel: 0.4
        });
        await set(ref(database, "alerts/rules-test-alert"), {
            status: "Warning",
            message: "Test warning",
            updated: Math.floor(Date.now() / 1000)
        });
        const now = Math.floor(Date.now() / 1000);
        await set(ref(database, "history"), {
            [String(now - 30)]: { distance_cm: 55, status: "Alert" },
            [String(now - 20)]: { distance_cm: 35, status: "Warning" },
            [String(now - 10)]: { distance_cm: 20, status: "Critical" },
            [String(now - 5)]: { distance_cm: 80, status: "Normal" }
        });
    });
});

after(async () => {
    await testEnvironment?.cleanup();
});

test("anonymous guest can read only the approved monitoring data", {
    skip: !emulatorAddress
}, async () => {
    const database = testEnvironment.authenticatedContext(
        "rules-test-guest",
        { firebase: { sign_in_provider: "anonymous" } }
    ).database();

    await assertSucceeds(get(ref(database, "waterLevel")));
    await assertSucceeds(get(ref(database, "sensorData")));
    await assertSucceeds(get(ref(database, "settings/warningLevel")));
    await assertSucceeds(get(ref(database, "settings/criticalLevel")));
    await assertFails(get(ref(database, "settings")));
    await assertFails(get(ref(database, "settings/maxWaterLevel")));
    await assertFails(get(ref(database, "alerts")));
    await assertSucceeds(get(query(
        ref(database, "history"),
        orderByKey(),
        limitToLast(100)
    )));
    await assertFails(get(ref(database, "history")));
    await assertFails(get(query(
        ref(database, "history"),
        orderByKey(),
        limitToLast(101)
    )));
    await assertFails(get(query(ref(database, "history"), limitToLast(100))));
    await assertFails(get(ref(database, "users")));
    await assertFails(get(ref(database, "users/rules-test-guest")));
    await assertFails(get(ref(database, "users/rules-test-admin")));

    await assertFails(set(ref(database, "waterLevel/distance_cm"), 12.5));
    await assertFails(set(ref(database, "settings/warningLevel"), 0.5));
    await assertFails(set(ref(database, "alerts/rules-test-alert/status"), "Normal"));
    await assertFails(set(ref(database, `history/${Date.now()}/status`), "Critical"));
    await assertFails(set(ref(database, "users/rules-test-guest/role"), "admin"));
});

test("legacy resident role does not grant guest or admin permissions", {
    skip: !emulatorAddress
}, async () => {
    const database = testEnvironment.authenticatedContext(
        "rules-test-legacy-resident",
        { email: "resident@example.com" }
    ).database();

    await assertSucceeds(get(ref(database, "users/rules-test-legacy-resident/role")));
    await assertFails(get(ref(database, "waterLevel")));
    await assertFails(get(ref(database, "settings/warningLevel")));
    await assertFails(get(ref(database, "history")));
});

test("device can make the five separate firmware writes without history overwrites", {
    skip: !emulatorAddress
}, async () => {
    const database = testEnvironment.authenticatedContext(
        "rules-test-device",
        { email: "device@example.com" }
    ).database();
    const profile = await get(ref(database, "users/rules-test-device"));
    assert.equal(profile.val()?.role, "device");
    await assertFails(get(ref(database, "waterLevel")));
    await assertFails(get(ref(database, "settings/warningLevel")));
    await assertFails(get(ref(database, "history")));

    const timestamp = Math.floor(Date.now() / 1000) + 10;
    const writes = [
        ["waterLevel/distance_cm", 42.5],
        ["waterLevel/status", "Normal"],
        ["waterLevel/updated", timestamp],
        [`history/${timestamp}/distance_cm`, 42.5],
        [`history/${timestamp}/status`, "Alert"]
    ];

    for (const [path, value] of writes) {
        await assertSucceeds(set(ref(database, path), value));
    }
    await assertFails(set(ref(database, `history/${timestamp}/distance_cm`), 99));
    await assertFails(set(ref(database, `history/${timestamp}/updated`), timestamp));
    await assertFails(set(ref(database, "waterLevel/distance_cm"), -1));
    await assertFails(set(ref(database, "waterLevel/status"), "Unknown"));

    await testEnvironment.withSecurityRulesDisabled(async (context) => {
        const history = await get(ref(context.database(), `history/${timestamp}`));
        assert.deepEqual(history.val(), { distance_cm: 42.5, status: "Alert" });
    });
    await assertFails(set(ref(database, "users/rules-test-device/role"), "admin"));
});

test("administrator can use dashboard paths but cannot list or modify users", {
    skip: !emulatorAddress
}, async () => {
    const database = testEnvironment.authenticatedContext(
        "rules-test-admin",
        { email: "admin@example.com" }
    ).database();

    await assertSucceeds(get(ref(database, "users/rules-test-admin/role")));
    await assertFails(get(ref(database, "users")));
    await assertFails(get(ref(database, "users/rules-test-device")));
    await assertSucceeds(get(ref(database, "settings")));
    await assertSucceeds(get(ref(database, "history")));
    await assertSucceeds(get(ref(database, "alerts")));
    await assertSucceeds(set(ref(database, "waterLevel/distance_cm"), 45));
    await assertSucceeds(set(ref(database, "sensorData/status"), "Warning"));
    await assertSucceeds(set(ref(database, "settings/warningLevel"), 0.45));
    await assertSucceeds(set(ref(database, "alerts/rules-test-alert/status"), "Normal"));
    await assertSucceeds(set(ref(database, `history/${Date.now()}/distance_cm`), 45));
    await assertFails(set(ref(database, "users/rules-test-device/role"), "resident"));
});

test("unauthenticated users cannot read or write protected paths", {
    skip: !emulatorAddress
}, async () => {
    const database = testEnvironment.unauthenticatedContext().database();

    for (const path of [
        "waterLevel",
        "sensorData",
        "settings",
        "settings/criticalLevel",
        "history",
        "alerts",
        "users"
    ]) {
        await assertFails(get(ref(database, path)));
    }
    await assertFails(set(ref(database, "waterLevel/status"), "Normal"));
});
