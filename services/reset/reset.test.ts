// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.reset on a device (reset.js, erase-at-boot.sh):
// each level against a pretend device, its services (a fake bus holding
// their state) and its disk (a temporary root, the A/B layout's and a plain
// one), and what each level clears and keeps, store by store; the
// confirmation token; the caller's group.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import Module from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const reset = require("./reset.js") as Any;
const BOOT = path.join(__dirname, "erase-at-boot.sh");
const SETTINGS = "org.webosphoenix.settings";

// ---- A pretend device -------------------------------------------------------------

function fresh() {
    return {
        prefs: {
            screenTimeout: 300, systemSounds: false, animationSpeed: "fast",
            locale: { languageCode: "fr", countryCode: "fr" }, timeZone: { ZoneID: "Europe/Paris" },
            wallpaper: { wallpaperName: "Mine", wallpaperFile: "/media/internal/Pictures/mine.jpg" },
            networkProxy: { type: "manual", host: "proxy.example", port: 3128 },
            x_palm_textinput: { spellChecking: "off", shortcuts: [{ shortcut: "omw", text: "on my way" }],
                                userWords: ["Zorp"], removedWords: { blah: 1 } },
            x_palm_virtualkeyboard_prefs: JSON.stringify({ TapSounds: false }),
        } as Record<string, Any>,
        settings: { picture: { backlight: 20 } } as Record<string, Any>,
        wifi: [1, 2],
        vpn: ["Office"],
        wan: { disablewan: "on", roamguard: "disable" },
        roamMode: "homeonly", rat: "gsm",
        launcher: "mine" as "mine" | "default",
        location: ["org.webosphoenix.weather", "org.webosphoenix.assistant"],
        oauth: true, index: true,
        // What Settings writes to services other than the preferences (each
        // set away from its default), and what Reset All Settings keeps.
        audio: { volume: 15, muted: true, streams: { pringtones: 5, palerts: 6, pmedia: 7, pfeedback: 8 } as Record<string, number> },
        radios: { wifi: false, bluetooth: true, offline: true },
        paired: ["00:1d:fe:10:20:01"],
        handlers: { gps: false, network: false },
        hotspot: { wifi: true, usb: true },
        certificates: { trustChanged: true },
        clipboard: { enabled: false, keyboardKey: false, maxItems: 10, keepFor: "forever", clearOnLock: true, sensitive: "skip",
                     detectSecrets: false, excludedApps: ["com.example"] } as Record<string, Any>,
        trackers: { enabled: false, sensitivity: "high", mode: "low-power" },
        updates: { autoDownload: false, channel: "beta" },
        hardware: { reportEnabled: true },
    };
}
type State = ReturnType<typeof fresh>;

function fakeBus(s: State, without: string[] = []) {
    const calls: string[] = [];
    const ok = (x: Any = {}) => ({ returnValue: true, ...x });
    const handlers: Record<string, (p: Any) => Any> = {
        "com.webos.service.systemservice/getPreferences": (p) => {
            const r: Any = ok();
            (p.keys || []).forEach((k: string) => { if (k in s.prefs) r[k] = JSON.parse(JSON.stringify(s.prefs[k])); });
            return r;
        },
        "com.webos.service.systemservice/setPreferences": (p) => { Object.assign(s.prefs, JSON.parse(JSON.stringify(p))); return ok(); },
        "com.webos.settingsservice/resetSystemSettings": (p) => { delete s.settings[p.category]; return ok(); },
        "com.webos.service.wifi/getprofilelist": () => s.wifi.length
            ? ok({ profileList: s.wifi.map((id) => ({ wifiProfile: { profileId: id, ssid: "net" + id } })) })
            : { returnValue: false, errorCode: -1, errorText: "Profile not found" },
        "com.webos.service.wifi/deleteprofile": (p) => { s.wifi = s.wifi.filter((id) => id !== p.profileId); return ok(); },
        "com.webos.service.vpn/getProfileList": () => ok({ vpnProfiles: s.vpn.map((n) => ({ vpnProfileName: n })) }),
        "com.webos.service.vpn/deleteProfile": (p) => { s.vpn = s.vpn.filter((n) => n !== p.vpnProfileName); return ok(); },
        "com.palm.wan/set": (p) => { Object.assign(s.wan, p); return ok(); },
        "com.palm.telephony/roamModeSet": (p) => { s.roamMode = p.mode; return ok(); },
        "com.palm.telephony/ratSet": (p) => { s.rat = p.mode; return ok(); },
        "org.webosphoenix.shellhost/post": (p) => { if (p.type === "resetLauncherLayout") s.launcher = "default"; return ok(); },
        "org.webosphoenix.service.location/getPermissions": () => ok({ permissions: s.location.map((appId) => ({ appId, allowed: true })) }),
        "org.webosphoenix.service.location/removePermission": (p) => { s.location = s.location.filter((a) => a !== p.appId); return ok(); },
        "org.webosphoenix.service.oauth/wipe": () => { s.oauth = false; return ok(); },
        "org.webosphoenix.service.index/wipe": () => { s.index = false; return ok(); },
        "com.webos.service.audio/master/setVolume": (p) => { s.audio.volume = p.volume; return ok(); },
        "com.webos.service.audio/master/muteVolume": (p) => { s.audio.muted = p.mute; return ok(); },
        "com.webos.service.audio/setInputVolume": (p) => { s.audio.streams[p.streamType] = p.volume; return ok(); },
        "com.webos.service.wifi/setstate": (p) => { s.radios.wifi = p.state === "enabled"; return ok(); },
        "com.webos.service.bluetooth2/adapter/setState": (p) => { s.radios.bluetooth = p.powered; return ok(); },
        "com.webos.service.bluetooth2/adapter/unpair": (p) => { s.paired = s.paired.filter((a) => a !== p.address); return ok(); },
        "com.webos.service.connectionmanager/setstate": (p) => { s.radios.offline = p.offlineMode === "enabled"; return ok(); },
        "com.webos.service.location/setState": (p) => { (s.handlers as Any)[p.Handler] = p.state; return ok(); },
        "org.webosphoenix.tethering/setWifi": (p) => { s.hotspot.wifi = p.enabled; return ok(); },
        "org.webosphoenix.tethering/setUsb": (p) => { s.hotspot.usb = p.enabled; return ok(); },
        "com.palm.certificatemanager/restorecertificates": () => { s.certificates.trustChanged = false; return ok(); },
        "org.webosphoenix.clipboard/setSettings": (p) => { Object.assign(s.clipboard, p); return ok(); },
        "org.webosphoenix.trackers/setEnabled": (p) => { s.trackers.enabled = p.enabled; return ok(); },
        "org.webosphoenix.trackers/setSensitivity": (p) => { s.trackers.sensitivity = p.sensitivity; return ok(); },
        "org.webosphoenix.trackers/setScanMode": (p) => { s.trackers.mode = p.mode; return ok(); },
        "com.palm.update/setPreferences": (p) => { Object.assign(s.updates, p); return ok(); },
        "org.webosphoenix.hardware/setPreferences": (p) => { Object.assign(s.hardware, p); return ok(); },
    };
    return {
        calls,
        call: (uri: string, params: Any) => {
            const key = uri.replace(/^luna:\/\//, "");
            calls.push(key);
            const svc = key.split("/")[0];
            if (without.includes(svc) || !handlers[key])
                return Promise.resolve({ returnValue: false, errorCode: -1, errorText: "Unknown service " + svc });
            return Promise.resolve(handlers[key](params));
        },
    };
}

// The disk: one file for each store an erase can reach, where a device keeps it.
const AB_FILES: Record<string, string[]> = {
    preferences: ["data/overlay/var/upper/luna/preferences/systemprefs.db"],
    systemSettings: ["data/overlay/var/upper/db/main/settings.ldb"],
    wifi: ["data/overlay/var/upper/lib/connman/wifi_net1_managed_psk/settings"],
    vpn: ["data/overlay/var/upper/lib/connman/vpn_office.config"],
    cellular: ["data/overlay/var/upper/lib/ofono/cellular.conf"],
    keyboard: ["data/overlay/home/upper/root/.local/share/maliit/phoenix-keyboard.json"],
    launcher: ["data/phoenix/shell/launcher.json"],
    location: ["data/phoenix/location/permissions.json"],
    accounts: ["data/phoenix/account/accounts.json", "data/phoenix/oauth/sealed.bin"],
    apps: ["data/overlay/media/upper/cryptofs/apps/usr/palm/applications/com.example.app/appinfo.json"],
    appData: ["data/overlay/var/upper/db/main/000001.ldb", "data/overlay/var/upper/lib/wam/Default/Cookies"],
    // The passcode, and the fingerprints with it: the fingerprint service's
    // names and ids (/var/lib/phoenix/biometric) and fprintd's prints,
    // <its state directory>/<user>/<driver>/<device id>/<finger number>
    // (fprintd's src/file_storage.c; see erase-at-boot.sh).
    passcode: ["data/phoenix/systemmanager/lock.json", "data/phoenix/biometric/state.json",
               "data/overlay/var/upper/lib/fprint/root/goodixmoc/0/7"],
    files: ["data/overlay/media/upper/internal/Pictures/kept.png", "data/overlay/media/upper/internal/.hidden"],
    language: ["data/overlay/var/upper/luna/preferences/systemprefs.db"],
    wallpaper: ["data/overlay/var/upper/luna/preferences/systemprefs.db"],
    system: ["data/rauc/central.raucs", "data/phoenix/updates/state.json"],
};
const PLAIN_FILES: Record<string, string[]> = {
    preferences: ["var/luna/preferences/systemprefs.db"],
    systemSettings: ["var/db/main/settings.ldb"],
    wifi: ["var/lib/connman/wifi_net1_managed_psk/settings"],
    vpn: ["var/lib/connman/vpn_office.config"],
    cellular: ["var/palm/wan.json"],
    keyboard: ["home/root/.local/share/maliit/phoenix-keyboard.json"],
    launcher: ["var/lib/phoenix/shell/launcher.json"],
    location: ["var/lib/phoenix/location/permissions.json"],
    accounts: ["var/lib/phoenix/account/accounts.json"],
    apps: ["media/cryptofs/apps/usr/palm/applications/com.example.app/appinfo.json"],
    appData: ["var/db/main/000001.ldb", "var/lib/wam/Default/Cookies"],
    passcode: ["var/lib/phoenix/systemmanager/lock.json", "var/lib/phoenix/biometric/state.json",
               "var/lib/fprint/root/goodixmoc/0/7"],
    files: ["media/internal/Pictures/kept.png"],
    language: ["var/luna/preferences/systemprefs.db"],
    wallpaper: ["var/luna/preferences/systemprefs.db"],
    system: ["var/lib/phoenix/updates/state.json", "var/lib/opkg/status", "var/log/messages", "usr/bin/luna-send"],
};
function plant(root: string, files: Record<string, string[]>) {
    for (const list of Object.values(files))
        for (const f of list) {
            fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
            fs.writeFileSync(path.join(root, f), "x");
        }
}
const exists = (root: string, f: string) => fs.existsSync(path.join(root, f));
function bootErase(root: string) {
    return execFileSync("/bin/sh", [BOOT], { env: { ...process.env, PHOENIX_RESET_ROOT: root }, encoding: "utf8" });
}

// What the bus says of each store: true while it still holds what the user set.
const onBus: Record<string, (s: State) => boolean> = {
    preferences: (s) => s.prefs.screenTimeout === 300 && s.prefs.systemSounds === false,
    systemSettings: (s) => !!s.settings.picture,
    wifi: (s) => s.wifi.length > 0,
    vpn: (s) => s.vpn.length > 0,
    cellular: (s) => s.wan.disablewan === "on" || s.roamMode !== "automatic" || s.rat !== "automatic" || s.prefs.networkProxy.type !== "none",
    keyboard: (s) => s.prefs.x_palm_textinput.userWords.length > 0 && !JSON.parse(s.prefs.x_palm_virtualkeyboard_prefs).ForgetWords,
    launcher: (s) => s.launcher === "mine",
    location: (s) => s.location.length > 0,
    accounts: (s) => s.oauth,
    apps: () => true, appData: () => true, passcode: () => true, files: () => true, system: () => true,
    language: (s) => s.prefs.locale.languageCode === "fr" && s.prefs.timeZone.ZoneID === "Europe/Paris",
    wallpaper: (s) => s.prefs.wallpaper.wallpaperName === "Mine",
};

// What each level must clear (C) and keep (K): iOS's resets, webOS's erases.
const STORES = ["preferences", "systemSettings", "wifi", "vpn", "cellular", "keyboard", "launcher", "location",
                "accounts", "apps", "appData", "passcode", "files", "language", "wallpaper", "system"];
const MATRIX: Record<string, string> = {
    //                        prf sys wif vpn cel kbd lch loc acc app dat pas fil lng wal sys
    resetKeyboardDictionary: "K   K   K   K   K   C   K   K   K   K   K   K   K   K   K   K",
    resetHomeScreen:         "K   K   K   K   K   K   C   K   K   K   K   K   K   K   K   K",
    resetLocationPrivacy:    "K   K   K   K   K   K   K   C   K   K   K   K   K   K   K   K",
    resetNetworkSettings:    "K   K   C   C   C   K   K   K   K   K   K   K   K   K   K   K",
    resetSettings:           "C   C   C   C   C   C   C   C   K   K   K   K   K   K   K   K",
    eraseUserData:           "C   C   C   C   C   C   C   C   C   C   C   C   K   C   C   K",
    fullErase:               "C   C   C   C   C   C   C   C   C   C   C   C   C   C   C   K",
};

function device(opts: { without?: string[]; caller?: string; groups?: string[] } = {}) {
    const state = fresh();
    const bus = fakeBus(state, opts.without);
    const flags: string[] = [];
    let restarts = 0, n = 0, t = 1_000_000;
    const core = reset.createReset({
        call: bus.call,
        groupsOf: (c: string) => (c === SETTINGS ? opts.groups ?? ["public", reset.GROUP] : []),
        flag: { write: (level: string) => flags.push(level) },
        restart: () => { restarts++; },
        now: () => t,
        token: () => "token-" + ++n,
    });
    return {
        state, bus, flags, core, restarts: () => restarts,
        advance: (ms: number) => { t += ms; },
        // The level, confirmed: the first answer's token, then the call with it.
        async run(method: string, caller = SETTINGS) {
            const first = await core.methods[method]({}, caller);
            expect(first).toMatchObject({ returnValue: false, errorCode: reset.CONFIRM_REQUIRED });
            return core.methods[method]({ token: first.token }, caller);
        },
    };
}

describe("org.webosphoenix.service.reset: the levels", () => {
    it("lists iOS's five resets and webOS's two erases, least first, each store cleared or kept", async () => {
        const r = await device().core.methods.levels({}, "anyone");
        expect(r.returnValue).toBe(true);
        expect(r.levels.map((l: Any) => l.method)).toEqual(Object.keys(MATRIX));
        expect(r.levels.map((l: Any) => l.title)).toEqual(["Reset Keyboard Dictionary", "Reset Home Screen Layout",
            "Reset Location & Privacy", "Reset Network Settings", "Reset All Settings", "Erase Apps & Data",
            "Erase All Content and Settings"]);
        for (const l of r.levels) {
            expect([...l.clears, ...l.keeps].sort()).toEqual([...STORES].sort());
            expect(l.summary.length).toBeGreaterThan(20);
            // What it says it clears is what the matrix says.
            const row = MATRIX[l.method].split(/\s+/);
            expect(l.clears.sort()).toEqual(STORES.filter((_, i) => row[i] === "C").sort());
            expect(l.erases).toBe(l.method === "eraseUserData" || l.method === "fullErase");
            expect(l.restarts).toBe(l.erases);
        }
        expect(Object.keys(r.stores).sort()).toEqual([...STORES].sort());
        expect((await device().core.methods.describe({}, "anyone")).levels).toEqual((await device().core.methods.levels({}, "anyone")).levels);
    });
});

describe("org.webosphoenix.service.reset: what each level clears and keeps", () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "reset-")); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    for (const layout of ["A/B", "plain root"] as const) {
        for (const [method, row] of Object.entries(MATRIX)) {
            it(`${method} (${layout})`, async () => {
                const files = layout === "A/B" ? AB_FILES : PLAIN_FILES;
                const root = path.join(dir, "root");
                plant(root, files);
                const d = device();
                const answer = await d.run(method);
                expect(answer).toMatchObject({ returnValue: true, restarting: method === "eraseUserData" || method === "fullErase" });
                if (answer.restarting) {
                    // Nothing deleted live: the erase is the next boot's.
                    expect(d.flags).toEqual([method === "fullErase" ? "full" : "erase"]);
                    for (const list of Object.values(files)) for (const f of list) expect(exists(root, f)).toBe(true);
                    const flag = layout === "A/B" ? "data/phoenix/reset/pending" : "var/lib/phoenix/reset/pending";
                    fs.mkdirSync(path.dirname(path.join(root, flag)), { recursive: true });
                    fs.writeFileSync(path.join(root, flag), d.flags[0] + "\n");
                    expect(bootErase(root)).toContain("erased (" + d.flags[0] + ")");
                    expect(exists(root, flag)).toBe(false);
                    await new Promise((r) => setTimeout(r, 1100));
                    expect(d.restarts()).toBe(1);
                } else {
                    expect(d.flags).toEqual([]);
                    expect(answer.skipped).toEqual([]);
                    // No flag: the boot leaves everything.
                    expect(bootErase(root)).toBe("");
                }
                // A store is kept whole or cleared whole: one of its files
                // left behind ("P") is a failure (fprintd's prints, left by
                // an erase that took the passcode).
                const got = STORES.map((store) => {
                    const there = files[store].map((f) => exists(root, f));
                    if (there.some(Boolean) && !there.every(Boolean)) return "P";
                    return onBus[store](d.state) && there.every(Boolean) ? "K" : "C";
                });
                expect(got.join(" ")).toBe(row.split(/\s+/).join(" "));
            });
        }
    }

    it("Reset Keyboard Dictionary keeps Text Assist's shortcuts and options; Reset All Settings puts the options back", async () => {
        let d = device();
        await d.run("resetKeyboardDictionary");
        expect(d.state.prefs.x_palm_textinput).toEqual({ spellChecking: "off", shortcuts: [{ shortcut: "omw", text: "on my way" }],
                                                          userWords: [], removedWords: {} });
        // The keyboard's own preferences: what it learned before now goes; its other settings stay.
        expect(JSON.parse(d.state.prefs.x_palm_virtualkeyboard_prefs)).toEqual({ TapSounds: false, ForgetWords: 1_000_000 });
        d = device();
        await d.run("resetSettings");
        expect(d.state.prefs.x_palm_textinput).toMatchObject({ spellChecking: "autoCorrect", shortcuts: [{ shortcut: "omw", text: "on my way" }],
                                                                userWords: [] });
        // Reset All Settings: the keyboard's settings back to none, then what it learned forgotten.
        expect(JSON.parse(d.state.prefs.x_palm_virtualkeyboard_prefs)).toEqual({ ForgetWords: 1_000_000 });
        // Every preference Phoenix has a default for, back to it, but what iOS keeps too.
        expect(d.state.prefs.screenTimeout).toBe(reset.DEFAULT_PREFERENCES.screenTimeout);
        expect(d.state.prefs.animationSpeed).toBe("normal");
        expect(d.state.prefs.locale.languageCode).toBe("fr");
        expect(d.state.prefs.wallpaper.wallpaperName).toBe("Mine");
        expect(d.state.wan).toEqual({ disablewan: "off", roamguard: "enable" });
    });

    // The owner, 30 November 2026: "Reset does not clear keyboards; the full
    // reset option does. Like iOS."
    it("the keyboards the user added: every reset keeps them, in their order; Reset All Settings puts their settings back; the erases clear them", async () => {
        const added = { keyboards: [{ layout: "qwertz", language: "de" }, { layout: "qwerty", language: "en" }], installed: ["phoenix", "classic"] };
        const mine = () => {
            const d = device();
            d.state.prefs.x_palm_virtualkeyboard_prefs = JSON.stringify({ ...added, TapSounds: false, AutoCorrect: false, SwipeTyping: false });
            d.state.prefs.x_palm_virtualkeyboard_settings = JSON.stringify({ keyboardId: "classic", layout: "qwerty", language: "en", "keyboard size": -2 });
            return d;
        };
        const kb = (d: ReturnType<typeof device>) => JSON.parse(d.state.prefs.x_palm_virtualkeyboard_prefs);
        for (const method of ["resetKeyboardDictionary", "resetHomeScreen", "resetLocationPrivacy", "resetNetworkSettings"]) {
            const d = mine();
            await d.run(method);
            expect(kb(d), method).toMatchObject({ ...added, TapSounds: false, AutoCorrect: false, SwipeTyping: false });
        }
        // Reset All Settings: the two keyboards, as ordered; clicks,
        // auto-correction, swipe typing and the size back to their defaults.
        let d = mine();
        await d.run("resetSettings");
        expect(kb(d)).toEqual({ ...added, ForgetWords: 1_000_000 });
        expect(JSON.parse(d.state.prefs.x_palm_virtualkeyboard_settings)).toEqual({});
        // The erases: the preferences (where the list is) go at the next boot.
        for (const method of ["eraseUserData", "fullErase"]) {
            const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reset-kb-")), "root");
            try {
                const db = path.join(root, PLAIN_FILES.preferences[0]);
                d = mine();
                fs.mkdirSync(path.dirname(db), { recursive: true });
                fs.writeFileSync(db, JSON.stringify(d.state.prefs));
                await d.run(method);
                fs.mkdirSync(path.join(root, "var/lib/phoenix/reset"), { recursive: true });
                fs.writeFileSync(path.join(root, "var/lib/phoenix/reset/pending"), d.flags[0] + "\n");
                expect(JSON.parse(fs.readFileSync(db, "utf8")).x_palm_virtualkeyboard_prefs).toContain("qwertz");
                bootErase(root);
                expect(fs.existsSync(db), method).toBe(false);
            } finally {
                fs.rmSync(path.dirname(root), { recursive: true, force: true });
            }
        }
    });

    it("Reset All Settings puts back every preference but what it keeps: textSize 160, reduceMotion, one value for each other key", async () => {
        const d = device();
        const kept = new Set(reset.KEPT_PREFERENCES);
        const D = reset.DEFAULT_PREFERENCES as Record<string, Any>;
        const odd = (v: Any): Any => typeof v === "boolean" ? !v : typeof v === "number" ? v + 7
            : typeof v === "string" ? v + "-changed" : v === null ? true : Array.isArray(v) ? [...v, "x"]
            : typeof v === "object" ? { ...v, changed: true } : "changed";
        for (const k of Object.keys(D)) if (!kept.has(k)) d.state.prefs[k] = odd(D[k]);
        d.state.prefs.accessibility = { reduceMotion: true, highContrast: false, boldText: false, monoAudio: false, captions: false, textSize: 160 };
        expect(Object.keys(D)).toEqual(expect.arrayContaining(["accessibility", "hardwareKeyboard", "x_palm_virtualkeyboard_settings", "devModeUnlocked"]));
        await d.run("resetSettings");
        for (const k of Object.keys(D)) {
            if (kept.has(k) || k === "x_palm_textinput" || k === "x_palm_virtualkeyboard_prefs") continue;   // the dictionary's, above
            expect(d.state.prefs[k], k).toEqual(D[k]);
        }
        expect(d.state.prefs.accessibility).toMatchObject({ textSize: 100, reduceMotion: false });
    });

    it("Reset All Settings resets every setting Settings writes to a service, through that service", async () => {
        const d = device();
        await d.run("resetSettings");
        // Sounds & Ringtones: the volumes and "Mute all sounds" (com.webos.service.audio).
        expect(d.state.audio).toEqual({ volume: 60, muted: false, streams: { pringtones: 80, palerts: 70, pmedia: 60, pfeedback: 50 } });
        // The radios on and off as on a new device, airplane mode off; the Bluetooth pairings kept (as iOS keeps them).
        expect(d.state.radios).toEqual({ wifi: true, bluetooth: false, offline: false });
        expect(d.state.paired).toEqual(["00:1d:fe:10:20:01"]);
        // Location Services on (Reset Location & Privacy's too).
        expect(d.state.handlers).toEqual({ gps: true, network: true });
        // Personal Hotspot off, the system certificates' trust as shipped (Reset Network Settings' too).
        expect(d.state.hotspot).toEqual({ wifi: false, usb: false });
        expect(d.state.certificates.trustChanged).toBe(false);
        // The clipboard's settings (its clips are data, kept), tracker detection, automatic updates, the hardware report.
        expect(d.state.clipboard).toEqual({ enabled: true, keyboardKey: true, maxItems: 100, keepFor: "week", clearOnLock: false,
                                            sensitive: "mask", detectSecrets: true, excludedApps: [], prune: false });
        expect(d.state.trackers).toEqual({ enabled: true, sensitivity: "medium", mode: "balanced" });
        expect(d.state.updates).toEqual({ autoDownload: true, channel: "beta" });
        expect(d.state.hardware).toEqual({ reportEnabled: false });
    });

    it("Reset Network Settings and Reset Location & Privacy reset their services' settings too, and nothing else", async () => {
        let d = device();
        await d.run("resetNetworkSettings");
        expect(d.state.hotspot).toEqual({ wifi: false, usb: false });
        expect(d.state.certificates.trustChanged).toBe(false);
        expect(d.state.audio.volume).toBe(15);
        expect(d.state.handlers).toEqual({ gps: false, network: false });
        d = device();
        await d.run("resetLocationPrivacy");
        expect(d.state.handlers).toEqual({ gps: true, network: true });
        expect(d.state.radios).toEqual({ wifi: false, bluetooth: true, offline: true });
    });

    it("keeps the clipboard's clips: 105 of them, on the device's own clipboard service (codex review 4735318084)", async () => {
        const host = require("../clipboard/host.js");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reset-clip-"));
        try {
            const clip = host.createHost({ runtimePath: path.join(__dirname, "../../runtime/phoenix-runtime.js"),
                                           storeFile: path.join(dir, "store.json"), busCall: (u: string, p: Any, cb: (r: Any) => void) => cb({ returnValue: true }) });
            const ask = (m: string, p: Any = {}) => new Promise<Any>((resolve) => clip.call(m, p, "org.webosphoenix.settings", resolve, false));
            await ask("setSettings", { maxItems: 200, keepFor: "forever" });
            for (let i = 0; i < 105; i++) await ask("add", { text: "clip " + i });
            const count = async () => ((await ask("history", { limit: 1000 })).clips || []).length;
            expect(await count()).toBe(105);
            const state = fresh();
            const bus = fakeBus(state);
            const core = reset.createReset({
                call: (uri: string, p: Any) => uri.startsWith("luna://org.webosphoenix.clipboard/")
                    ? ask(uri.split("/").pop()!, p) : bus.call(uri, p),
                groupsOf: () => [reset.GROUP], flag: { write: () => {} }, now: () => Date.now(), token: () => "t",
            });
            const first = await core.methods.resetSettings({}, SETTINGS);
            const r = await core.methods.resetSettings({ token: first.token }, SETTINGS);
            expect(r).toMatchObject({ returnValue: true, skipped: [] });
            expect(await count()).toBe(105);
            expect((await ask("getSettings")).settings).toMatchObject({ maxItems: 100, keepFor: "week" });
            clip.flush();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("a service the device does not have is skipped and named; the rest is done", async () => {
        const d = device({ without: ["com.webos.service.vpn", "com.palm.wan", "com.palm.telephony"] });
        const r = await d.run("resetNetworkSettings");
        expect(r.returnValue).toBe(true);
        expect(d.state.wifi).toEqual([]);
        expect(r.skipped.map((s: Any) => s.store)).toEqual(["vpn", "cellular", "cellular", "cellular"]);
        expect(d.state.prefs.networkProxy).toEqual({ type: "none", host: "", port: 0 });
    });

    it("an erase wipes the OAuth tokens and the search index at once (R1), before it restarts", async () => {
        const d = device();
        await d.run("eraseUserData");
        expect(d.state.oauth).toBe(false);
        expect(d.state.index).toBe(false);
        expect(d.bus.calls.indexOf("org.webosphoenix.service.oauth/wipe")).toBeLessThan(d.bus.calls.length);
    });
});

describe("org.webosphoenix.service.reset: the kill switch", () => {
    // The shell's record (DeviceKeys): what the switch holds
    // (killSwitchApplied) and the setting as it was before it
    // (killSwitchPrior), put back when the switch goes off.
    it("Reset All Settings while the switch holds Do Not Disturb: the reset's state comes back when it goes off", async () => {
        const d = device();
        // Do Not Disturb on, then the switch on: it recorded "on".
        Object.assign(d.state.prefs, { muteSound: true, killSwitchApplied: "dnd", killSwitchPrior: "on" });
        await d.run("resetSettings");
        expect(d.state.prefs.killSwitchPrior).toBe("off");
        // Its own record of what it holds is kept, as it is.
        expect(d.state.prefs.killSwitchApplied).toBe("dnd");
    });

    it("... and airplane mode", async () => {
        const d = device();
        Object.assign(d.state.prefs, { airplaneMode: true, killSwitchApplied: "airplane", killSwitchPrior: "on" });
        await d.run("resetSettings");
        expect(d.state.prefs.killSwitchPrior).toBe("off");
        expect(d.state.prefs.killSwitchApplied).toBe("airplane");
    });

    it("the switch off, or on the light (no setting), the record is left as it is", async () => {
        for (const [applied, prior] of [["", "on"], ["", ""], ["light", ""]]) {
            const d = device();
            Object.assign(d.state.prefs, { killSwitchApplied: applied, killSwitchPrior: prior });
            await d.run("resetSettings");
            expect([d.state.prefs.killSwitchApplied, d.state.prefs.killSwitchPrior], applied || "off").toEqual([applied, prior]);
        }
    });

    it("the other resets leave it", async () => {
        for (const method of ["resetNetworkSettings", "resetKeyboardDictionary", "resetHomeScreen", "resetLocationPrivacy"]) {
            const d = device();
            Object.assign(d.state.prefs, { muteSound: true, killSwitchApplied: "dnd", killSwitchPrior: "on" });
            await d.run(method);
            expect(d.state.prefs.killSwitchPrior, method).toBe("on");
        }
    });
});

describe("org.webosphoenix.service.reset: confirmation and the caller", () => {
    for (const method of Object.keys(MATRIX)) {
        it(`${method} does nothing without its confirmation`, async () => {
            const d = device();
            const before = JSON.stringify(d.state);
            const r = await d.core.methods[method]({}, SETTINGS);
            expect(r).toMatchObject({ returnValue: false, errorCode: reset.CONFIRM_REQUIRED, token: "token-1", expiresIn: reset.TOKEN_MS });
            expect(r.level.method).toBe(method);
            expect(JSON.stringify(d.state)).toBe(before);
            expect(d.flags).toEqual([]);
            expect(d.bus.calls).toEqual([]);
        });
    }

    it("a token is for one level, one caller, once, for a minute", async () => {
        const d = device({ groups: [reset.GROUP] });
        const before = JSON.stringify(d.state);
        const t1 = (await d.core.methods.resetNetworkSettings({}, SETTINGS)).token;
        // Another level's token: refused.
        expect(await d.core.methods.fullErase({ token: t1 }, SETTINGS)).toMatchObject({ returnValue: false, errorCode: reset.BAD_TOKEN });
        // A made-up one.
        expect(await d.core.methods.resetNetworkSettings({ token: "guess" }, SETTINGS)).toMatchObject({ errorCode: reset.BAD_TOKEN });
        expect(d.flags).toEqual([]);
        expect(JSON.stringify(d.state)).toBe(before);
        expect(await d.core.methods.resetNetworkSettings({ token: t1 }, SETTINGS)).toMatchObject({ returnValue: true });
        // Once.
        expect(await d.core.methods.resetNetworkSettings({ token: t1 }, SETTINGS)).toMatchObject({ errorCode: reset.BAD_TOKEN });
        // Expired.
        const t2 = (await d.core.methods.fullErase({}, SETTINGS)).token;
        d.advance(reset.TOKEN_MS + 1);
        expect(await d.core.methods.fullErase({ token: t2 }, SETTINGS)).toMatchObject({ errorCode: reset.BAD_TOKEN });
        expect(d.flags).toEqual([]);
    });

    it("refuses a caller without phoenix.reset.management, even with another caller's token", async () => {
        const d = device();
        const t = (await d.core.methods.fullErase({}, SETTINGS)).token;
        for (const method of Object.keys(MATRIX)) {
            expect(await d.core.methods[method]({}, "com.example.app")).toMatchObject({ returnValue: false, errorCode: reset.DENIED });
            expect(await d.core.methods[method]({ token: t }, "com.example.app")).toMatchObject({ errorCode: reset.DENIED });
        }
        const held = device({ groups: ["public"] });
        expect(await held.core.methods.fullErase({}, SETTINGS)).toMatchObject({ errorCode: reset.DENIED });
        expect(d.flags).toEqual([]);
        expect(held.flags).toEqual([]);
        // Asking what the levels are needs no more than the hub's own check.
        expect((await d.core.methods.levels({}, "com.example.app")).returnValue).toBe(true);
    });
});

describe("org.webosphoenix.service.reset: the erase at boot", () => {
    let root: string;
    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "reset-boot-")); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it("does nothing without a flag, and nothing for a level it does not know", () => {
        plant(root, AB_FILES);
        expect(bootErase(root)).toBe("");
        fs.mkdirSync(path.join(root, "data/phoenix/reset"), { recursive: true });
        fs.writeFileSync(path.join(root, "data/phoenix/reset/pending"), "everything\n");
        expect(bootErase(root)).toContain("unknown level");
        expect(exists(root, "data/phoenix/reset/pending")).toBe(false);
        for (const list of Object.values(AB_FILES)) for (const f of list) expect(exists(root, f)).toBe(true);
    });

    it("keeps the overlays' directories and the A/B state, so the boot goes on to mount them", () => {
        plant(root, AB_FILES);
        for (const d of ["var/work/work", "home/work", "media/work"]) fs.mkdirSync(path.join(root, "data/overlay", d), { recursive: true });
        fs.mkdirSync(path.join(root, "data/phoenix/reset"), { recursive: true });
        fs.writeFileSync(path.join(root, "data/phoenix/reset/pending"), "full\n");
        bootErase(root);
        for (const d of ["var/upper", "var/work", "home/upper", "media/upper", "media/work"])
            expect(fs.statSync(path.join(root, "data/overlay", d)).isDirectory()).toBe(true);
        expect(fs.readdirSync(path.join(root, "data/overlay/media/upper"))).toEqual([]);
        expect(fs.readdirSync(path.join(root, "data/overlay/var/work"))).toEqual([]);
        expect(fs.readdirSync(path.join(root, "data/phoenix"))).toEqual(["updates"]);
        expect(exists(root, "data/rauc/central.raucs")).toBe(true);
    });
});

describe("org.webosphoenix.service.reset: the fingerprints", () => {
    let root: string;
    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "reset-fprint-")); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    // fprintd's prints for two fingers of Phoenix's user (backends.js: root),
    // and the fingerprint service's names for them.
    const PRINTS = ["lib/fprint/root/goodixmoc/0/7", "lib/fprint/root/goodixmoc/0/2", "lib/phoenix/biometric/state.json"];
    const where = (layout: string, f: string) =>
        layout === "A/B" ? (f.startsWith("lib/phoenix/") ? "data/phoenix/" + f.slice(12) : "data/overlay/var/upper/" + f) : "var/" + f;

    for (const layout of ["A/B", "plain root"]) {
        for (const method of ["eraseUserData", "fullErase"]) {
            it(`${method} removes the enrolled fingerprints, fprintd's folder with them (${layout})`, async () => {
                const d = device();
                for (const f of PRINTS) plant(root, { p: [where(layout, f)] });
                await d.run(method);
                const flag = layout === "A/B" ? "data/phoenix/reset/pending" : "var/lib/phoenix/reset/pending";
                fs.mkdirSync(path.dirname(path.join(root, flag)), { recursive: true });
                fs.writeFileSync(path.join(root, flag), d.flags[0] + "\n");
                bootErase(root);
                for (const f of PRINTS) expect(exists(root, where(layout, f)), where(layout, f)).toBe(false);
                if (layout === "plain root") {
                    // fprintd's state directory itself stays (its unit's
                    // StateDirectory=, mode 0700), empty.
                    expect(fs.readdirSync(path.join(root, "var/lib/fprint"))).toEqual([]);
                }
            });
        }
    }

    it("Reset All Settings keeps them, as iOS keeps Touch ID's", async () => {
        const d = device();
        for (const f of PRINTS) plant(root, { p: [where("plain root", f)] });
        expect(await d.run("resetSettings")).toMatchObject({ returnValue: true, restarting: false });
        expect(bootErase(root)).toBe("");
        for (const f of PRINTS) expect(exists(root, where("plain root", f))).toBe(true);
    });
});

describe("org.webosphoenix.service.reset's service.js on webos-service", () => {
    it("registers every method; a caller luna-service2 gives no group is refused", async () => {
        const methods: Record<string, (m: Any) => void> = {};
        class Service { constructor(public name: string) {} register(name: string, fn: (m: Any) => void) { methods[name] = fn; } call() { /* none */ } }
        const M = Module as Any;
        const load = M._load;
        M._load = function (request: string, ...rest: Any[]) { return request === "webos-service" ? Service : load.call(this, request, ...rest); };
        try {
            delete require.cache[require.resolve("./service.js")];
            require("./service.js");
        } finally { M._load = load; }
        expect(Object.keys(methods).sort()).toEqual([...reset.METHODS].sort());
        const replies: Any[] = [];
        methods.fullErase({ payload: {}, applicationID: "com.example.nobody", respond: (r: Any) => replies.push(r) });
        await new Promise((r) => setTimeout(r, 20));
        expect(replies[0]).toMatchObject({ returnValue: false, errorCode: reset.DENIED });
    });
});
