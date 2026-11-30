// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.reset on a device: resetting and erasing, at the
// levels the user chooses (the owner, 29 November 2026: "reset should have
// the same variations that ios has and follow the different levels of
// erasing and reset that ios offers. the user should be able to choose the
// level of erasing"). iOS's Settings > General > Transfer or Reset iPhone >
// Reset has five resets and an erase; webOS had a middle erase that iOS has
// not (Device Info's "Erase Apps & Data", which kept the USB drive's files:
// com.palm.storage/erase/EraseVar, luna-systemui
// app/SystemManagerAlerts/SystemManagerAlerts.js:404, 439, 542, 592; and its
// "Full Erase", erase/EraseAll, core-apps
// com.palm.app.accounts/source/palmID/DeviceEraseConfirmDialog.js:26-36).
// So, from the least to the most:
//
//   resetKeyboardDictionary  the words the keyboard learned and the words
//                            added to the personal dictionary (its shortcuts
//                            are kept)
//   resetHomeScreen          the launcher's pages, tabs and dock as they
//                            first were
//   resetLocationPrivacy     every app's answer to "may it have your
//                            location?": each asks again
//   resetNetworkSettings     Wi-Fi networks and their passwords, VPN
//                            profiles, cellular settings (data, roaming, the
//                            network type), the proxy
//   resetSettings            Reset All Settings: everything above, and every
//                            preference and system setting back to its
//                            default; data, media, accounts and apps kept
//   eraseUserData            Erase Apps & Data (webOS): apps, their data,
//                            accounts and settings; the files on the USB
//                            drive (/media/internal) kept
//   fullErase                Erase All Content and Settings (iOS) = Full
//                            Erase (webOS): the USB drive's files too
//
// and levels {} -> {levels: [{id, method, title, summary, clears, keeps,
// erases, restarts}]}, what each clears and keeps (Settings' Reset page
// lists them from here; describe is its other name).
//
// Every level is two calls: without a token the service does nothing and
// answers {returnValue: false, errorCode: CONFIRM_REQUIRED, token,
// expiresIn}; the same method again with {token} (one use, for that caller
// and that level, within expiresIn) does it. And only a caller holding
// phoenix.reset.management may ask at all (the hub refuses the others: the
// api file; the service checks again, deps.groupsOf: what luna-service2's
// client-permission files give the caller).
//
// The resets change what they reset live, through the services that keep
// it (the settings service, the system service's preferences, connman's
// Wi-Fi profiles, the VPN service, com.palm.wan and the telephony service,
// the shell's layout through org.webosphoenix.shellhost, the location
// permissions). A service a device does not have yet is skipped and named
// in the answer ({skipped: [{store, error}]}), never a failure of the rest.
//
// The erases never delete anything live, under the running services: they
// write which erase is due (deps.flag: /var/lib/phoenix/reset/pending, which
// is /data/phoenix/reset/pending on the A/B layout) and restart; at the next
// boot phoenix-reset.service (erase-at-boot.sh, before /var, /home and
// /media are mounted) clears the data and starts the system clean, into
// First Use. Nothing of the system is touched: the root slots, RAUC's state
// (/data/rauc) and com.palm.update's (/var/lib/phoenix/updates) stay. The
// OAuth service's sealed tokens and the search index go at once, before the
// restart (docs/PRE-IMAGE-CHECKLIST.md R1).
//
// createReset(deps) -> {methods: {name: (params, caller) -> Promise<reply>}}
// deps: {call(uri, params) -> Promise<payload>, groupsOf(caller) -> groups,
//        flag: {write(level)}, restart(), now(), token(), log?}
// STATUS: written against the tests (reset.test.ts); not yet run on a device.

"use strict";

var SERVICE = "org.webosphoenix.service.reset";
var GROUP = "phoenix.reset.management";
var TOKEN_MS = 60000;
// The errors' codes (errorCode is a number on the bus).
var CONFIRM_REQUIRED = 1, BAD_TOKEN = 2, DENIED = 3, FAILED = 4;

// What a level can clear, each one a store on the device (and its
// counterpart in the simulator, runtime/phoenix-runtime.js "reset").
var STORES = {
    preferences:   "Preferences (sounds, screen and lock timing, gestures, Just Type, accessibility)",
    systemSettings: "System settings (brightness)",
    wifi:          "Wi-Fi networks and their passwords",
    vpn:           "VPN profiles",
    cellular:      "Cellular data, data roaming and the network type",
    keyboard:      "Words the keyboard learned and words added to the dictionary",
    launcher:      "The launcher's pages, tabs and dock",
    location:      "Apps' location permissions",
    accounts:      "Accounts and their sign-ins",
    apps:          "Apps you installed",
    appData:       "Apps' data (contacts, messages, memos, calendars)",
    passcode:      "The device's PIN or password",
    files:         "Files on the USB drive (pictures, music, videos, documents)",
    language:      "Language, region and time zone",
    wallpaper:     "Wallpaper",
    system:        "webOS Phoenix itself and its updates"
};

var ALL_RESETS = ["preferences", "systemSettings", "wifi", "vpn", "cellular", "keyboard", "launcher", "location"];
var LEVELS = [
    { id: "keyboard", method: "resetKeyboardDictionary", title: "Reset Keyboard Dictionary",
      summary: "Forgets the words the keyboard learned and the ones you added. Your text shortcuts are kept.",
      clears: ["keyboard"] },
    { id: "homeScreen", method: "resetHomeScreen", title: "Reset Home Screen Layout",
      summary: "Puts the launcher's pages, tabs and dock back as they first were. No app is removed.",
      clears: ["launcher"] },
    { id: "locationPrivacy", method: "resetLocationPrivacy", title: "Reset Location & Privacy",
      summary: "Forgets which apps may use your location; each one asks again.",
      clears: ["location"] },
    { id: "network", method: "resetNetworkSettings", title: "Reset Network Settings",
      summary: "Forgets Wi-Fi networks and passwords, VPN profiles and cellular settings.",
      clears: ["wifi", "vpn", "cellular"] },
    { id: "settings", method: "resetSettings", title: "Reset All Settings",
      summary: "Puts every setting back to its default, network and keyboard included. Your data, files, apps and accounts are kept.",
      clears: ALL_RESETS },
    { id: "eraseUserData", method: "eraseUserData", title: "Erase Apps & Data",
      summary: "Erases your apps, accounts, data and settings, then restarts. The files on the USB drive are kept.",
      clears: ALL_RESETS.concat(["accounts", "apps", "appData", "passcode", "language", "wallpaper"]), erases: true },
    { id: "fullErase", method: "fullErase", title: "Erase All Content and Settings",
      summary: "Erases everything, the files on the USB drive too, then restarts as new (webOS's Full Erase).",
      clears: ALL_RESETS.concat(["accounts", "apps", "appData", "passcode", "language", "wallpaper", "files"]), erases: true }
];
LEVELS.forEach(function (l) {
    l.erases = !!l.erases;
    l.restarts = l.erases;
    l.keeps = Object.keys(STORES).filter(function (s) { return l.clears.indexOf(s) < 0; });
});
var METHODS = ["levels", "describe"].concat(LEVELS.map(function (l) { return l.method; }));

// Every saved preference's default: generated from the one table, the
// simulator's runtime's (tools/gen-reset-defaults.cjs; runtime
// defaultPrefs). luna-sysservice has no reset of its own, so Reset All
// Settings sets each back. Kept by it, as iOS keeps them: the language,
// region and time zone (and taking the zone from the network), the
// wallpapers; and what is data, not a setting: First Use's, Emergency Info.
// apps/shared/luna/src/preferences-reset.test.ts fails when a writer (an
// app, the shell, a service) sets a key that is in neither list.
var DEFAULT_PREFERENCES = require("./default-preferences.json");
var KEPT_PREFERENCES = ["locale", "region", "timeZone", "useNetworkTimeZone", "wallpaper", "dockwallpaper",
                        "firstUse", "firstUseComplete", "emergencyInfo"];
// The settings service's keys Phoenix writes: brightness is reset (its
// description is Phoenix's, meta-phoenix phoenix-settingsservice-conf); the
// language (localeInfo) and the units (Language & Region) are kept.
var SYSTEM_SETTINGS = { reset: { picture: ["backlight"] }, kept: { "": ["localeInfo", "measurementUnits"] } };

function clone(o) { return JSON.parse(JSON.stringify(o)); }
function describe(l) {
    return { id: l.id, method: l.method, title: l.title, summary: l.summary, clears: l.clears.slice(),
             keeps: l.keeps.slice(), erases: l.erases, restarts: l.restarts };
}

function createReset(deps) {
    var log = deps.log || function () {};
    var now = deps.now || function () { return Date.now(); };
    var tokens = {};   // token -> {caller, level, until}

    function fail(code, text, extra) {
        var r = { returnValue: false, errorCode: code, errorText: text };
        for (var k in extra || {}) r[k] = extra[k];
        return r;
    }
    function ok(extra) {
        var r = { returnValue: true };
        for (var k in extra || {}) r[k] = extra[k];
        return r;
    }
    // A call's answer, failed or not: the payload, or {returnValue: false}.
    function ask(uri, params) {
        return Promise.resolve().then(function () { return deps.call(uri, params || {}); })
            .then(function (r) { return r || fail(-1, "no answer"); },
                  function (e) { return fail(-1, String(e && e.message || e)); });
    }

    // ---- The live resets: each pushes {store, error} into skipped for what it could not do.
    function needed(r, store, skipped) {
        if (r.returnValue === false) skipped.push({ store: store, error: r.errorText || "failed" });
        return r.returnValue !== false;
    }
    function resetKeyboard(skipped) {
        var keys = ["x_palm_textinput", "x_palm_virtualkeyboard_prefs"];
        return ask("luna://com.webos.service.systemservice/getPreferences", { keys: keys }).then(function (r) {
            if (!needed(r, "keyboard", skipped)) return;
            // The words added to the dictionary go (Text Assist's shortcuts stay).
            var ti = r.x_palm_textinput && typeof r.x_palm_textinput === "object" ? clone(r.x_palm_textinput) : {};
            ti.userWords = [];
            ti.removedWords = {};
            // The keyboard drops what it learned before ForgetWords, in its
            // own preferences (a JSON string; Settings' Forget Learned Words:
            // DeviceKeyboard.js textAssist forgetWords, VirtualKeyboard.qml
            // _forgetIfAsked).
            var kb = r.x_palm_virtualkeyboard_prefs;
            if (typeof kb === "string") { try { kb = JSON.parse(kb); } catch (e) { kb = null; } }
            kb = kb && typeof kb === "object" ? kb : {};
            kb.ForgetWords = now();
            return ask("luna://com.webos.service.systemservice/setPreferences", { x_palm_textinput: ti, x_palm_virtualkeyboard_prefs: JSON.stringify(kb) })
                .then(function (s) { needed(s, "keyboard", skipped); });
        });
    }
    function resetLauncher(skipped) {
        // The shell keeps the layout; it builds it again from the apps
        // (Shell.restoreLauncherLayout, null).
        return ask("luna://org.webosphoenix.shellhost/post", { type: "resetLauncherLayout", payload: {} })
            .then(function (r) { needed(r, "launcher", skipped); });
    }
    function resetLocation(skipped) {
        var P = "luna://org.webosphoenix.service.location/";
        return ask(P + "getPermissions", {}).then(function (r) {
            if (!needed(r, "location", skipped)) return;
            return (r.permissions || []).reduce(function (p, perm) {
                return p.then(function () {
                    return ask(P + "removePermission", { appId: perm.appId }).then(function (x) { needed(x, "location", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetWifi(skipped) {
        var W = "luna://com.webos.service.wifi/";
        return ask(W + "getprofilelist", {}).then(function (r) {
            // webos-connman-adapter answers "Profile not found" with none.
            var list = r.returnValue === false ? [] : r.profileList || [];
            if (r.returnValue === false && !/not found/i.test(r.errorText || "")) needed(r, "wifi", skipped);
            return list.reduce(function (p, e) {
                var id = e.wifiProfile ? e.wifiProfile.profileId : e.profileId;
                return p.then(function () {
                    return ask(W + "deleteprofile", { profileId: id }).then(function (x) { needed(x, "wifi", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetVpn(skipped) {
        var V = "luna://com.webos.service.vpn/";
        return ask(V + "getProfileList", {}).then(function (r) {
            if (!needed(r, "vpn", skipped)) return;
            return (r.vpnProfiles || []).reduce(function (p, e) {
                return p.then(function () {
                    return ask(V + "deleteProfile", { vpnProfileName: e.vpnProfileName }).then(function (x) { needed(x, "vpn", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetCellular(skipped) {
        // The defaults: data on, data roaming off, voice roaming and the
        // network type automatic (NetworkPref.js; the runtime's telephony).
        return ask("luna://com.palm.wan/set", { disablewan: "off", roamguard: "enable" })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.palm.telephony/roamModeSet", { mode: "automatic" }); })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.palm.telephony/ratSet", { mode: "automatic" }); })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.webos.service.systemservice/setPreferences", { networkProxy: clone(DEFAULT_PREFERENCES.networkProxy) }); })
            .then(function (r) { needed(r, "cellular", skipped); });
    }
    function resetNetwork(skipped) {
        return resetWifi(skipped).then(function () { return resetVpn(skipped); })
            .then(function () { return resetCellular(skipped); });
    }
    function resetPreferences(skipped) {
        var keys = Object.keys(DEFAULT_PREFERENCES).filter(function (k) { return KEPT_PREFERENCES.indexOf(k) < 0; });
        return ask("luna://com.webos.service.systemservice/getPreferences", { keys: keys }).then(function (r) {
            if (!needed(r, "preferences", skipped)) return;
            var set = {};
            keys.forEach(function (k) {
                var d = clone(DEFAULT_PREFERENCES[k]);
                // Text Assist's options go back; its shortcuts are kept.
                if (k === "x_palm_textinput" && r[k] && Array.isArray(r[k].shortcuts)) d.shortcuts = r[k].shortcuts;
                if (JSON.stringify(r[k]) !== JSON.stringify(d)) set[k] = d;
            });
            if (!Object.keys(set).length) return;
            return ask("luna://com.webos.service.systemservice/setPreferences", set).then(function (s) { needed(s, "preferences", skipped); });
        }).then(function () {
            return Object.keys(SYSTEM_SETTINGS.reset).reduce(function (p, category) {
                return p.then(function () {
                    return ask("luna://com.webos.settingsservice/resetSystemSettings", { category: category, keys: SYSTEM_SETTINGS.reset[category] })
                        .then(function (x) { needed(x, "systemSettings", skipped); });
                });
            }, Promise.resolve());
        });
    }
    // The order: the preferences first (they put x_palm_textinput back),
    // then the keyboard's words over them.
    var LIVE = {
        keyboard: resetKeyboard,
        homeScreen: resetLauncher,
        locationPrivacy: resetLocation,
        network: resetNetwork,
        settings: function (skipped) {
            return resetPreferences(skipped).then(function () { return resetNetwork(skipped); })
                .then(function () { return resetKeyboard(skipped); })
                .then(function () { return resetLauncher(skipped); })
                .then(function () { return resetLocation(skipped); });
        }
    };

    function erase(level) {
        // Phoenix's own secrets at once (docs/PRE-IMAGE-CHECKLIST.md R1),
        // then the rest at the next boot.
        return ask("luna://org.webosphoenix.service.oauth/wipe", {}).then(function () {
            return ask("luna://org.webosphoenix.service.index/wipe", {});
        }).then(function () {
            deps.flag.write(level === "fullErase" ? "full" : "erase");
            log(level + ": scheduled for the next boot; restarting");
            return ok({ level: level, restarting: true });
        });
    }

    function run(l, p, caller) {
        var groups = (deps.groupsOf && deps.groupsOf(caller)) || [];
        if (groups.indexOf(GROUP) < 0)
            return Promise.resolve(fail(DENIED, "Not permitted: " + (caller || "this caller") + " does not hold " + GROUP));
        var t = now();
        Object.keys(tokens).forEach(function (k) { if (tokens[k].until < t) delete tokens[k]; });
        if (p.token === undefined || p.token === null || p.token === "") {
            var token = deps.token();
            tokens[token] = { caller: String(caller || ""), level: l.id, until: t + TOKEN_MS };
            return Promise.resolve(fail(CONFIRM_REQUIRED, "Confirm " + l.title + ": call " + l.method + " again with this token",
                                        { token: token, expiresIn: TOKEN_MS, level: describe(l) }));
        }
        var held = tokens[String(p.token)];
        if (!held || held.caller !== String(caller || "") || held.level !== l.id)
            return Promise.resolve(fail(BAD_TOKEN, "That confirmation is not for " + l.title + ", or it expired"));
        delete tokens[String(p.token)];
        if (l.erases) {
            return erase(l.id).then(function (r) {
                if (deps.restart) setTimeout(deps.restart, 1000);   // a moment for the answer to reach the caller
                return r;
            }, function (e) { return fail(FAILED, "Could not schedule the erase: " + (e && e.message || e)); });
        }
        var skipped = [];
        return LIVE[l.id](skipped).then(function () {
            log(l.id + " done" + (skipped.length ? "; skipped " + JSON.stringify(skipped) : ""));
            return ok({ level: l.id, restarting: false, skipped: skipped });
        });
    }

    var methods = {
        levels: function () { return Promise.resolve(ok({ levels: LEVELS.map(describe), stores: clone(STORES) })); },
        describe: function () { return methods.levels(); }
    };
    LEVELS.forEach(function (l) {
        methods[l.method] = function (p, caller) { return run(l, p || {}, caller); };
    });
    return { methods: methods };
}

module.exports = {
    SERVICE: SERVICE, GROUP: GROUP, METHODS: METHODS, LEVELS: LEVELS, STORES: STORES, TOKEN_MS: TOKEN_MS,
    DEFAULT_PREFERENCES: DEFAULT_PREFERENCES, KEPT_PREFERENCES: KEPT_PREFERENCES, SYSTEM_SETTINGS: SYSTEM_SETTINGS,
    CONFIRM_REQUIRED: CONFIRM_REQUIRED, BAD_TOKEN: BAD_TOKEN, DENIED: DENIED, FAILED: FAILED,
    createReset: createReset
};
