// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.reset in the simulator (runtime/phoenix-runtime.js):
// the same levels as the device's service (services/reset/reset.js), each
// confirmed with its token, and what each clears and keeps of the simulated
// services' state.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { call, LunaError } from "./bridge";
import { locationPermissions } from "./location";
import { deviceReset, RESET_BAD_TOKEN, RESET_CONFIRM_REQUIRED, type ResetMethod } from "./reset";

const REPO = resolve(__dirname, "../../../..");
const require = createRequire(import.meta.url);
const device = require(resolve(REPO, "services/reset/reset.js")) as { LEVELS: unknown[] };
const hostMessages: { type: string; payload: Record<string, unknown> }[] = [];
const APPS = [{ id: "org.webosphoenix.weather", launchPointId: "org.webosphoenix.weather_default", title: "Weather" }];

beforeAll(() => {
    const w = window as unknown as Record<string, unknown>;
    w.phoenixHost = { postToHost: (type: string, payload: Record<string, unknown>) => hostMessages.push({ type, payload }) };
    new Function(readFileSync(resolve(REPO, "runtime/phoenix-runtime.js"), "utf8")).call(window);
    const files: Record<string, string> = { "/usr/share/phoenix/apps.json": JSON.stringify(APPS) };
    (w.PalmSystem as { getResource: (p: string) => string | undefined }).getResource = (p: string) => files[p];
});
beforeEach(() => {
    localStorage.clear();
    hostMessages.length = 0;
});

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const luna = (uri: string, params: object = {}) => call(uri, params).catch((e) => (e as LunaError).reply) as Promise<Any>;
const SYS = "luna://com.webos.service.systemservice/";
const FILE = "/media/internal/Documents/keep.txt";

// What the user set, one thing in each store.
async function plant() {
    await luna(SYS + "setPreferences", {
        screenTimeout: 300, region: { countryCode: "fr" }, wallpaper: { wallpaperName: "Mine", wallpaperFile: "/media/internal/mine.jpg" },
        networkProxy: { type: "manual", host: "proxy.example", port: 3128 },
        x_palm_textinput: { spellChecking: "off", shortcuts: [{ shortcut: "omw", text: "on my way" }], userWords: ["Zorp"] },
    });
    await luna("luna://com.webos.settingsservice/setSystemSettings", { category: "picture", settings: { backlight: 20 } });
    await luna("luna://com.webos.service.wifi/connect", { ssid: "Sunnyvale Cafe" });
    await luna("luna://com.webos.service.vpn/addProfile", { vpnProfileName: "Mine", vpnAgentGuid: "com.webos.vpn.wireguard",
        vpnProfile: { vpnHost: "mine.example", vpnFormFields: [] } });
    await luna("luna://com.palm.wan/set", { disablewan: "on", roamguard: "disable" });
    await luna("luna://com.palm.telephony/ratSet", { mode: "gsm" });
    await locationPermissions.set("org.webosphoenix.weather", true);
    (window as unknown as { __phoenixRuntime: Any }).__phoenixRuntime.applyHostStatus({ launcherLayout: JSON.stringify({ pages: [["x"]], dock: [], removed: [] }) });
    await luna("luna://org.webosphoenix.filemanager/write", { path: FILE, data: "my file", overwrite: true });
}

// true while the store still holds what plant() put there.
const HELD: Record<string, () => Promise<boolean>> = {
    preferences: async () => (await luna(SYS + "getPreferences", { keys: ["screenTimeout"] })).screenTimeout === 300,
    systemSettings: async () => (await luna("luna://com.webos.settingsservice/getSystemSettings", { category: "picture", keys: ["backlight"] })).settings?.backlight === 20,
    wifi: async () => ((await luna("luna://com.webos.service.wifi/getprofilelist")).profileList ?? []).some((p: Any) => p.wifiProfile.ssid === "Sunnyvale Cafe"),
    vpn: async () => ((await luna("luna://com.webos.service.vpn/getProfileList")).vpnProfiles ?? []).some((p: Any) => p.vpnProfileName === "Mine"),
    cellular: async () => (await luna("luna://com.palm.wan/getstatus")).disablewan === "on"
        || ((await luna("luna://com.palm.telephony/ratQuery")).extended?.mode === "gsm"),
    keyboard: async () => ((await luna(SYS + "getPreferences", { keys: ["x_palm_textinput"] })).x_palm_textinput?.userWords ?? []).includes("Zorp"),
    launcher: async () => localStorage.getItem("phoenix:shell:launcherLayout") !== null
        && !hostMessages.some((m) => m.type === "launcherLayout" && m.payload.json === "null"),
    location: async () => ((await luna("luna://org.webosphoenix.service.location/getPermissions")).permissions ?? []).some((p: Any) => p.appId === "org.webosphoenix.weather"),
    language: async () => (await luna(SYS + "getPreferences", { keys: ["region"] })).region?.countryCode === "fr",
    wallpaper: async () => (await luna(SYS + "getPreferences", { keys: ["wallpaper"] })).wallpaper?.wallpaperName === "Mine",
    files: async () => (await luna("luna://org.webosphoenix.filemanager/stat", { path: FILE })).returnValue !== false,
};
const STORES = Object.keys(HELD);
const MATRIX: Record<ResetMethod, string> = {
    //                       prf sys wif vpn cel kbd lch loc lng wal fil
    resetKeyboardDictionary: "K   K   K   K   K   C   K   K   K   K   K",
    resetHomeScreen:         "K   K   K   K   K   K   C   K   K   K   K",
    resetLocationPrivacy:    "K   K   K   K   K   K   K   C   K   K   K",
    resetNetworkSettings:    "K   K   C   C   C   K   K   K   K   K   K",
    resetSettings:           "C   C   C   C   C   C   C   C   K   K   K",
    eraseUserData:           "C   C   C   C   C   C   C   C   C   C   K",
    fullErase:               "C   C   C   C   C   C   C   C   C   C   C",
};

describe("the simulator's org.webosphoenix.service.reset", () => {
    it("has the device service's levels", async () => {
        const { levels } = await deviceReset.levels();
        expect(levels).toEqual(JSON.parse(JSON.stringify(device.LEVELS)));
    });

    for (const [method, row] of Object.entries(MATRIX) as [ResetMethod, string][]) {
        it(`${method}: clears and keeps what it says`, async () => {
            await plant();
            for (const s of STORES) expect(await HELD[s](), s).toBe(true);
            const r = await deviceReset.run(method, await deviceReset.confirmation(method));
            expect(r).toMatchObject({ level: expect.any(String), restarting: method === "eraseUserData" || method === "fullErase" });
            const got = [];
            for (const s of STORES) got.push((await HELD[s]()) ? "K" : "C");
            expect(got.join(" ")).toBe(row.split(/\s+/).join(" "));
        });

        it(`${method}: nothing without the confirmation, nor with another level's`, async () => {
            await plant();
            const first = await luna("luna://org.webosphoenix.service.reset/" + method);
            expect(first).toMatchObject({ returnValue: false, errorCode: RESET_CONFIRM_REQUIRED, expiresIn: 60000 });
            expect(first.level.method).toBe(method);
            const other: ResetMethod = method === "fullErase" ? "resetHomeScreen" : "fullErase";
            const wrong = await luna("luna://org.webosphoenix.service.reset/" + method, { token: await deviceReset.confirmation(other) });
            expect(wrong).toMatchObject({ returnValue: false, errorCode: RESET_BAD_TOKEN });
            for (const s of STORES) expect(await HELD[s](), s).toBe(true);
            // A token is good once.
            await deviceReset.run(method, first.token);
            expect(await luna("luna://org.webosphoenix.service.reset/" + method, { token: first.token })).toMatchObject({ errorCode: RESET_BAD_TOKEN });
        });
    }

    it("Reset Keyboard Dictionary: the keyboard forgets what it learned; the shortcuts stay", async () => {
        await plant();
        const before = Date.now();
        await deviceReset.run("resetKeyboardDictionary", await deviceReset.confirmation("resetKeyboardDictionary"));
        const ti = (await luna(SYS + "getPreferences", { keys: ["x_palm_textinput"] })).x_palm_textinput;
        expect(ti.shortcuts).toEqual([{ shortcut: "omw", text: "on my way" }]);
        expect(ti.spellChecking).toBe("off");
        expect(ti.userWords).toEqual([]);
        const kb = JSON.parse((await luna(SYS + "getPreferences", { keys: ["x_palm_virtualkeyboard_prefs"] })).x_palm_virtualkeyboard_prefs);
        expect(kb.ForgetWords).toBeGreaterThanOrEqual(before);
        // The shell hears it (its keyboard's forgetWordsAt).
        expect(([...hostMessages].reverse().find((m) => m.type === "systemStatus")?.payload as Any)?.textAssist?.forgetWords).toBe(kb.ForgetWords);
    });

    it("Reset All Settings: the shell and the pages hear the defaults", async () => {
        await plant();
        await deviceReset.run("resetSettings", await deviceReset.confirmation("resetSettings"));
        const p = [...hostMessages].reverse().find((m) => m.type === "preferences" && "screenTimeout" in m.payload)?.payload;
        expect(p?.screenTimeout).toBe(60);
        expect((await luna(SYS + "getPreferences", { keys: ["x_palm_textinput"] })).x_palm_textinput)
            .toMatchObject({ spellChecking: "autoCorrect", shortcuts: [{ shortcut: "omw", text: "on my way" }], userWords: [] });
    });

    // The owner, 30 November 2026: "Reset does not clear keyboards; the full
    // reset option does. Like iOS."
    it("the keyboards the user added: every reset keeps them, in their order; Reset All Settings puts their settings back; the erases clear them", async () => {
        const rt = (window as unknown as { __phoenixRuntime: Any }).__phoenixRuntime;
        const added = { keyboards: [{ layout: "qwertz", language: "de" }, { layout: "qwerty", language: "en" }], installed: ["phoenix", "classic"] };
        const mine = async () => {
            localStorage.clear();
            hostMessages.length = 0;
            await luna(SYS + "setPreferences", {
                x_palm_virtualkeyboard_prefs: JSON.stringify({ ...added, TapSounds: false, AutoCorrect: false, SwipeTyping: false }),
                x_palm_virtualkeyboard_settings: JSON.stringify({ keyboardId: "classic", layout: "qwerty", language: "en", "keyboard size": -2 }),
            });
        };
        const kb = async () => {
            const p = await luna(SYS + "getPreferences", { keys: ["x_palm_virtualkeyboard_prefs", "x_palm_virtualkeyboard_settings"] });
            return { prefs: JSON.parse(p.x_palm_virtualkeyboard_prefs ?? "{}"), settings: JSON.parse(p.x_palm_virtualkeyboard_settings ?? "{}") };
        };
        for (const method of ["resetKeyboardDictionary", "resetHomeScreen", "resetLocationPrivacy", "resetNetworkSettings"] as ResetMethod[]) {
            await mine();
            await deviceReset.run(method, await deviceReset.confirmation(method));
            expect((await kb()).prefs, method).toMatchObject({ ...added, TapSounds: false, AutoCorrect: false, SwipeTyping: false });
        }
        // Reset All Settings: the two keyboards, as ordered; clicks,
        // auto-correction, swipe typing and the size back to their defaults.
        await mine();
        await deviceReset.run("resetSettings", await deviceReset.confirmation("resetSettings"));
        const after = await kb();
        expect(after.prefs).toEqual({ ...added, ForgetWords: expect.any(Number) });
        expect(after.settings).toEqual({});
        // The shell hears them: the keyboards, the first in use, the size M.
        const status = [...hostMessages].reverse().find((m) => m.type === "systemStatus")?.payload as Any;
        expect(status).toMatchObject({ keyboards: added.keyboards, installedKeyboards: added.installed, keyboardId: "phoenix",
                                       keyboard: added.keyboards[0], keyboardSize: 0, tapSounds: true });
        // The erases: the list goes, the one keyboard a new device has.
        for (const method of ["eraseUserData", "fullErase"] as ResetMethod[]) {
            await mine();
            await deviceReset.run(method, await deviceReset.confirmation(method));
            const gone = await kb();
            expect(gone.prefs.keyboards, method).toBeUndefined();
            expect(gone.prefs.installed, method).toBeUndefined();
        }
        // What is kept is the device service's list (services/reset/reset.js KEPT_KEYBOARD_PREFS).
        expect(rt.keptKeyboardPrefs).toEqual(JSON.parse(JSON.stringify((device as unknown as { KEPT_KEYBOARD_PREFS: string[] }).KEPT_KEYBOARD_PREFS)));
    });

    it("Erase Apps & Data: First Use at the next start", async () => {
        await plant();
        await deviceReset.run("eraseUserData", await deviceReset.confirmation("eraseUserData"));
        expect(hostMessages.some((m) => m.type === "preferences" && m.payload.firstUseComplete === false)).toBe(true);
    });
});

describe("a security policy's last try in the simulator", () => {
    it("erases through the reset service's fullErase with its token, not com.palm.storage's Wipe", async () => {
        const rt = (window as unknown as { __phoenixRuntime: Any }).__phoenixRuntime;
        const seen: Any[] = [];
        const reset = rt.services["org.webosphoenix.service.reset"], storage = rt.services["com.palm.storage"];
        const realErase = reset["/fullErase"], realWipe = storage["/erase/Wipe"];
        reset["/fullErase"] = (p: Any, reply: Any, ctx: Any) => { seen.push({ uri: "fullErase", p }); return realErase(p, reply, ctx); };
        storage["/erase/Wipe"] = (p: Any, reply: Any) => { seen.push({ uri: "Wipe" }); return realWipe(p, reply); };
        try {
            await luna("luna://com.palm.systemmanager/setDevicePasscode", { lockMode: "pin", passCode: "2468" });
            await luna("luna://com.palm.db/put", { objects: [{ _kind: "com.palm.securitypolicy:1", devicePasswordEnabled: true,
                maxDevicePasswordFailedAttempts: 2, minDevicePasswordLength: 4 }] });
            await luna("luna://com.palm.systemmanager/getSecurityPolicy");
            for (let i = 0; i < 2; i++) await luna("luna://com.palm.systemmanager/matchDevicePasscode", { passCode: "0000" });
            await new Promise((r) => setTimeout(r, 50));
            expect(seen.map((s) => s.uri)).toEqual(["fullErase", "fullErase"]);
            expect(seen[0].p).toEqual({});
            expect(typeof seen[1].p.token).toBe("string");
            expect((await luna("luna://com.palm.systemmanager/getDeviceLockMode")).lockMode).toBe("none");
        } finally {
            reset["/fullErase"] = realErase;
            storage["/erase/Wipe"] = realWipe;
        }
    });
});

describe("Reset All Settings in the simulator: the services' settings", () => {
    it("makes the device service's calls (SERVICE_RESETS)", () => {
        const rt = (window as unknown as { __phoenixRuntime: Any }).__phoenixRuntime;
        const dev = require(resolve(REPO, "services/reset/reset.js")) as { SERVICE_RESETS: unknown[] };
        expect(rt.resetServiceCalls).toEqual(JSON.parse(JSON.stringify(dev.SERVICE_RESETS)));
    });

    it("volumes and Mute all sounds, the radios, Location Services, the clipboard, tracker detection: back as new", async () => {
        const A = "luna://com.webos.service.audio/";
        await luna(A + "master/setVolume", { soundOutput: "alsa", volume: 15 });
        await luna(A + "master/muteVolume", { soundOutput: "alsa", mute: true });
        await luna(A + "setInputVolume", { streamType: "pringtones", volume: 5 });
        await luna("luna://com.webos.service.wifi/setstate", { state: "disabled" });
        await luna("luna://com.webos.service.bluetooth2/adapter/setState", { powered: true });
        await luna("luna://com.webos.service.connectionmanager/setstate", { offlineMode: "enabled" });
        await luna("luna://com.webos.service.location/setState", { Handler: "gps", state: false });
        await luna("luna://org.webosphoenix.clipboard/setSettings", { maxItems: 10, clearOnLock: true });
        await luna("luna://org.webosphoenix.trackers/setSensitivity", { sensitivity: "high" });
        const before = await luna(A + "master/getVolume");
        expect(before.volumeStatus).toMatchObject({ volume: 15, muted: true });
        await deviceReset.run("resetSettings", await deviceReset.confirmation("resetSettings"));
        expect((await luna(A + "master/getVolume")).volumeStatus).toMatchObject({ volume: 60, muted: false });
        expect((await luna(A + "getInputVolume", { streamType: "pringtones" })).volume).toBe(80);
        expect((await luna("luna://com.webos.service.wifi/getstatus")).status).not.toBe("serviceDisabled");
        expect((await luna("luna://com.webos.service.bluetooth2/adapter/getStatus")).adapters?.[0]?.powered).toBe(false);
        expect((await luna("luna://com.webos.service.connectionmanager/getstatus")).offlineMode).toBe("disabled");
        expect((await luna("luna://com.webos.service.location/getState", { Handler: "gps" })).state).toBe(true);
        expect((await luna("luna://org.webosphoenix.clipboard/getSettings")).settings).toMatchObject({ maxItems: 100, clearOnLock: false });
        expect((await luna("luna://org.webosphoenix.trackers/getStatus")).sensitivity).toBe("medium");
    });
});

describe("Reset All Settings keeps the user's data (codex review 4735318084)", () => {
    it("105 clips, a certificate the user added, an ignored tracker, a Bluetooth pairing, the hotspot's name and password", async () => {
        const rt = (window as unknown as { __phoenixRuntime: Any }).__phoenixRuntime;
        const C = "luna://org.webosphoenix.clipboard/";
        const clips = async () => ((await luna(C + "history", { limit: 1000 })).clips ?? []).length;
        // The clipboard: the user keeps 200; 105 copies.
        await luna(C + "setSettings", { maxItems: 200, keepFor: "forever" });
        for (let i = 0; i < 105; i++) await luna(C + "add", { text: `clip ${i}`, source: "org.webosphoenix.settings" });
        expect(await clips()).toBe(105);
        // A certificate the user added (Settings > Certificates), from the USB drive.
        const keys = require(resolve(REPO, "services/nova/lib/keys.js"));
        const { generateKeyPairSync } = require("node:crypto");
        const pem = keys.selfSigned(generateKeyPairSync("ed25519").privateKey, "Reset Test CA");
        await luna("luna://org.webosphoenix.filemanager/write", { path: "/media/internal/Downloads/test-ca.pem", data: pem, overwrite: true });
        const added = await luna("luna://com.palm.certificatemanager/addcertificate", { certificateFilename: "/media/internal/Downloads/test-ca.pem" });
        expect(added.returnValue, JSON.stringify(added)).toBe(true);
        const userCerts = async () => JSON.stringify(await luna("luna://com.palm.certificatemanager/listcertificates")).match(/user-\d+/g) ?? [];
        const before = await userCerts();
        expect(before.length).toBeGreaterThan(0);
        // Bluetooth on, a device paired, an AirTag that followed, ignored.
        await luna("luna://com.webos.service.bluetooth2/adapter/setState", { powered: true });
        await luna("luna://com.webos.service.bluetooth2/adapter/pair", { address: "00:1d:fe:10:20:01" });
        await new Promise((r) => setTimeout(r, 1300));
        rt.applyHostStatus({ simTracker: { follow: 1, kind: "airtag", at: Date.now() } }, { writer: true });
        const tr = await luna("luna://org.webosphoenix.trackers/getStatus");
        const tag = (tr.trackers ?? [])[0];
        expect(tag?.id).toBeTruthy();
        await luna("luna://org.webosphoenix.trackers/ignore", { id: tag.id });
        // The hotspot: a name and a password the user chose.
        await luna("luna://org.webosphoenix.tethering/setWifi", { ssid: "My Hotspot", passphrase: "a long secret", security: "wpa2", enabled: true });

        await deviceReset.run("resetSettings", await deviceReset.confirmation("resetSettings"));

        expect(await clips()).toBe(105);
        expect(await userCerts()).toEqual(before);
        const paired = await luna("luna://com.webos.service.bluetooth2/adapter/getStatus");
        expect(JSON.stringify(paired)).toBeTruthy();
        expect(JSON.parse(localStorage.getItem("phoenix:settings:state") ?? "{}").bluetooth.paired).toContain("00:1d:fe:10:20:01");
        expect(((await luna("luna://org.webosphoenix.trackers/getStatus")).trackers ?? []).find((t: Any) => t.id === tag.id)?.ignored).toBe(true);
        const hot = await luna("luna://org.webosphoenix.tethering/getStatus");
        expect(hot.wifi).toMatchObject({ enabled: false, ssid: "My Hotspot", passphrase: "a long secret" });
        // The settings are back (100, a week), for the clips saved from now on: the old ones stay.
        expect((await luna(C + "getSettings")).settings).toMatchObject({ maxItems: 100, keepFor: "week" });
        await luna(C + "add", { text: "after the reset", source: "org.webosphoenix.settings" });
        expect(await clips()).toBe(106);
        // A setting the user changes afterwards applies to every clip, as before.
        await luna(C + "setSettings", { maxItems: 50 });
        expect(await clips()).toBe(50);
    });
});
