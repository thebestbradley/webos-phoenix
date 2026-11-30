// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The com.webosphoenix.biometric Luna service on a device: registers the
// methods of biometric.js with webos-service (OSE's
// nodejs-module-webos-service), its reader chosen by /etc/phoenix/device.json
// "fingerprint" (backends.js: fprintd over the system D-Bus, or the Halium
// bridge; none without the key). run-js-service starts it (sysbus/); the
// shell subscribes to it at start.
// Its state (the fingers' names and ids, the reader's handle for each, the
// counters; never a template) is /var/lib/phoenix/biometric/state.json (0600).
// fprintd needs a D-Bus client: dbus-next, when the image has it
// (docs/CLICKS-COMMUNICATOR.md, 3: what a device port provides); without it
// the reader says it is not available. fprintd's polkit actions
// (net.reactivated.fprint.device.enroll / .verify) allow root, which
// run-js-service's services are.
// STATUS: written against webos-service's API and fprintd's; not yet run on
// a device.

"use strict";

var crypto = require("crypto");
var fs = require("fs");
var path = require("path");
var Service = require("webos-service");
var bio = require("./biometric");
var backends = require("./backends");

// PHOENIX_BIOMETRIC_DIR: elsewhere (the tests).
var DIR = process.env.PHOENIX_BIOMETRIC_DIR || "/var/lib/phoenix/biometric";
var STATE = path.join(DIR, "state.json");
var DEVICE = process.env.PHOENIX_DEVICE_CONFIG || "/etc/phoenix/device.json";
// The shell's bus name (luna-surfacemanager).
var SHELL_NAMES = ["com.webos.surfacemanager"];
var SYSTEMMANAGER = "com.palm.systemmanager";

var service = new Service(bio.SERVICE);

function writeAtomic(file, text, mode) {
    fs.mkdirSync(DIR, { recursive: true, mode: 448 });
    fs.writeFileSync(file + ".new", text, { mode: mode });
    fs.renameSync(file + ".new", file);
}
function call(uri, params) {
    return new Promise(function (resolve) {
        service.call(uri, params, function (m) { resolve(m.payload || {}); });
    });
}
function deviceConfig() {
    try { return JSON.parse(fs.readFileSync(DEVICE, "utf8")).fingerprint || null; } catch (e) { return null; }
}
function bootId() {
    try { return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch (e) { return ""; }
}

// dbus-next's system bus as backends.js's connection.
function dbusNext() {
    var dbus = require("dbus-next");
    var bus = dbus.systemBus();
    return {
        proxy: function (name, objectPath, iface) {
            return bus.getProxyObject(name, objectPath).then(function (obj) {
                var i = obj.getInterface(iface);
                var props = obj.getInterface("org.freedesktop.DBus.Properties");
                return {
                    call: function (method) {
                        var args = Array.prototype.slice.call(arguments, 1);
                        return i[method].apply(i, args);
                    },
                    on: function (signal, fn) { i.on(signal, fn); },
                    off: function (signal, fn) { i.removeListener(signal, fn); },
                    get: function (prop) { return props.Get(iface, prop).then(function (v) { return v && v.value; }); }
                };
            });
        }
    };
}

var reader = backends.chooseBackend(deviceConfig(), {
    bus: dbusNext,
    user: "root",
    log: function (m) { console.error("[biometric] " + m); }
});

var core = bio.createBiometric({
    state: {
        load: function () { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch (e) { return null; } },
        save: function (obj) { writeAtomic(STATE, JSON.stringify(obj), 384); }
    },
    reader: reader,
    passcode: {
        verify: function (pass) {
            return call("luna://com.palm.systemmanager/matchDevicePasscode", { passCode: pass }).then(function (r) { return r.returnValue !== false && !!r.succeeded; });
        },
        // A failed reply is an error, never "none" (biometric.js lockMode).
        lockMode: function () {
            return call("luna://com.palm.systemmanager/getDeviceLockMode", {}).then(function (r) {
                if (r.returnValue === false || typeof r.lockMode !== "string")
                    throw new Error("getDeviceLockMode: " + (r.errorText || "no answer"));
                return r.lockMode;
            });
        },
        // The security policy's state (getDeviceLockMode policyState: none,
        // active, pending); a failed reply is an error (taken as pending).
        policy: function () {
            return call("luna://com.palm.systemmanager/getDeviceLockMode", {}).then(function (r) {
                if (r.returnValue === false || typeof r.policyState !== "string")
                    throw new Error("getDeviceLockMode: " + (r.errorText || "no policy state"));
                return r.policyState;
            });
        }
    },
    now: function () { return Date.now(); },
    bootId: bootId,
    random: function () { return crypto.randomBytes(24).toString("base64url"); },
    setTimeout: setTimeout,
    isShell: function (sender) { return SHELL_NAMES.indexOf(String(sender || "")) >= 0; },
    isSystemManager: function (sender) { return String(sender || "") === SYSTEMMANAGER; },
    // A web app's calls come as its app id, WebAppMgr's process number after
    // a dash on some builds.
    appOf: function (sender) { return String(sender || "").replace(/-\d+$/, ""); },
    log: function (m) { console.error("[biometric] " + m); }
});

// Subscriptions by their message's uniqueToken. webos-service has no
// per-message "cancel" event (message.on is not a function: the devmode
// service died of it, N16; Codex on #163): a method's cancel callback, given
// at register, is told which message went. What a cancel stops: the
// status and prompt watchers, an enrolment, a read, and an app's approval
// (its call cancelled: the app went), which the sheet then stops asking.
var live = {};
function cancelled(message) {
    var stop = live[message.uniqueToken];
    delete live[message.uniqueToken];
    if (stop) stop();
}

// The answers after which a stream says no more.
function terminal(name, r) {
    if (!r || r.returnValue === false) return true;
    if (name === "phoenix/verify") return r.event === "match" || (r.event === "nomatch" && r.failuresLeft === 0);
    if (name === "enroll") return r.stage === "done";
    return false;
}

bio.METHODS.forEach(function (name) {
    var streams = bio.STREAMS.indexOf(name) >= 0;
    var cancellable = streams || name === "authenticate";
    service.register(name, function (message) {
        var p = message.payload || {};
        var sender = message.applicationID || message.senderServiceName || message.sender || "";
        var token = message.uniqueToken;
        var emit = null;
        if (streams && p.subscribe && message.isSubscription) {
            // A last answer (a read's match, its last failure, an
            // enrolment done, any refusal) ends the subscription here too:
            // nothing of it stays in live (Codex on #163).
            emit = function (r) {
                if (live[token] !== stop) return;
                message.respond(r);
                if (terminal(name, r)) {
                    delete live[token];
                    core.unwatch(emit);
                }
            };
            var stop = function () {
                core.unwatch(emit);
                if (name === "enroll") core.methods.cancelEnroll({}, sender);
                if (name === "phoenix/verify") core.methods["phoenix/cancelVerify"]({ session: p.session }, sender);
            };
            if (live[token]) live[token]();
            live[token] = stop;
        }
        if (name === "authenticate") {
            var asked = function () { core.methods.cancelAuthenticate({}, sender); };
            live[token] = asked;
        }
        core.methods[name](p, sender, emit).then(function (reply) {
            if (name === "authenticate" && live[token] === asked) delete live[token];
            message.respond(reply);
            // A refused subscription, or one whose first answer is its last,
            // keeps nothing.
            if (emit && live[token] === stop && terminal(name, reply)) {
                delete live[token];
                core.unwatch(emit);
            }
        });
    }, cancellable ? cancelled : undefined);
});

// Kept running: enrolments in progress and the approvals waiting live here.
service.activityManager.create("keepAlive", function () {});

// The open subscriptions and approvals, for the tests.
module.exports = { live: live };
