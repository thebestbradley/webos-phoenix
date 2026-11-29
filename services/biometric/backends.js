// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fingerprint readers behind com.webosphoenix.biometric (biometric.js):
// one small interface, two backends, chosen by the device's device.json
// ({"fingerprint": {"backend": "fprintd" | "halium", "sensor": "..."}};
// docs/HARDWARE.md). The simulator has a third, its fake reader
// (runtime/phoenix-runtime.js, "com.webosphoenix.biometric").
//
// The interface (a reader):
//   info()          -> Promise<{available, reason?, sensor, stages?}>
//   enroll(onEvent) -> {cancel() -> Promise}   events:
//       {type: "progress", done, needed}  one more touch taken
//       {type: "retry", message}          that touch did not count (too
//                                         short, off-centre, lift and retry)
//       {type: "done", ref}               enrolled; ref is the reader's own
//                                         handle for it (never a template)
//       {type: "failed", message}         ended
//   verify(onEvent) -> {cancel() -> Promise}   until cancelled or failed, events:
//       {type: "match", ref?}             ref when the reader says which
//       {type: "nomatch"}                 a finger it does not know
//       {type: "retry", message}          a partial read (not counted)
//       {type: "failed", message}
//   remove(ref)     -> Promise
//   cancel() and the end of an operation: the promise settles once the
//   reader is free again (fprintd: Stop answered and the claim released),
//   so the next operation can claim it (the service waits for it)
//   list()          -> Promise<[ref]>, optional: the prints the reader holds,
//                      so the service can delete any it does not know before
//                      a read (a reader whose match names no print needs it)
//
// Matching stays inside the reader: libfprint's driver (or the sensor's own
// match-on-chip) for fprintd, Android's HAL in the TEE on a Halium device.
// Phoenix never sees a template, only these events.

"use strict";

// ---- fprintd (net.reactivated.Fprint) ------------------------------------------------
//
// For mainline devices with a reader libfprint supports. fprintd's D-Bus
// API (fprintd's src/device.xml, manager.xml):
//   Manager.GetDefaultDevice() -> o          NoSuchDevice without one
//   Device.Claim(s username)                 tied to this D-Bus connection
//   Device.Release()
//   Device.ListEnrolledFingers(s) -> as      NoEnrolledPrints when none
//   Device.EnrollStart(s finger) / EnrollStop()
//   Device.VerifyStart(s finger) / VerifyStop()   "any": every enrolled one
//   Device.DeleteEnrolledFinger(s finger)    (fprintd 1.92; claimed)
//   signal EnrollStatus(s result, b done)    enroll-stage-passed,
//       enroll-completed, enroll-retry-scan, enroll-swipe-too-short,
//       enroll-finger-not-centered, enroll-remove-and-retry,
//       enroll-duplicate, enroll-data-full, enroll-disconnected,
//       enroll-unknown-error, enroll-failed
//   signal VerifyStatus(s result, b done)    verify-match, verify-no-match,
//       verify-retry-scan, verify-swipe-too-short, verify-finger-not-centered,
//       verify-remove-and-retry, verify-disconnected, verify-unknown-error
//   property num-enroll-stages (i)
// fprintd names prints by finger (the ten below), so Phoenix's own ids map
// to one of those each; Phoenix keeps at most five.
//
// bus: a D-Bus connection (service.js makes one with dbus-next):
//   proxy(service, path, iface) -> Promise<{call(method, ...args) ->
//       Promise<result>, on(signal, fn(...args)), off(signal, fn),
//       get(property) -> Promise<value>}>
// user: the account fprintd keeps the prints for (Phoenix's one user).
var FPRINT = "net.reactivated.Fprint";
var FINGERS = ["right-index-finger", "left-index-finger", "right-thumb", "left-thumb", "right-middle-finger",
               "left-middle-finger", "right-ring-finger", "left-ring-finger", "right-little-finger", "left-little-finger"];
var RETRY = {
    "retry-scan": "Touch the sensor again",
    "swipe-too-short": "Too quick. Touch and hold",
    "finger-not-centered": "Centre your finger on the sensor",
    "remove-and-retry": "Lift your finger, then touch again"
};

function errorName(e) {
    return String(e && (e.type || e.name) || "") + " " + String(e && e.message || e || "");
}

function createFprintdBackend(o) {
    var bus = o.bus, user = o.user || "root", sensor = o.sensor || "";
    var log = o.log || function () {};
    var devicePromise = null;

    function device() {
        if (!devicePromise) {
            devicePromise = bus.proxy(FPRINT, "/net/reactivated/Fprint/Manager", FPRINT + ".Manager").then(function (m) {
                return m.call("GetDefaultDevice");
            }).then(function (path) {
                return bus.proxy(FPRINT, String(path), FPRINT + ".Device");
            });
            // Not cached when it failed: a reader plugged in later is found.
            devicePromise.catch(function () { devicePromise = null; });
        }
        return devicePromise;
    }
    function enrolled(dev) {
        return dev.call("ListEnrolledFingers", user).then(function (l) { return (l || []).map(String); }, function (e) {
            if (/NoEnrolledPrints/.test(errorName(e))) return [];
            throw e;
        });
    }
    function release(dev) {
        return dev.call("Release").catch(function () {});
    }

    // One claimed operation: claim, start, follow the signal, stop and release.
    // start(dev, live) begins it; onStatus(result, done, dev, live) -> "stop"
    // ends it. live() is false once the operation has ended: every step that
    // waited (the claim, the prints' list, a restart after a no-match)
    // checks it before it touches the reader again, so a cancelled
    // operation never starts anything on the next one's claim (Codex on
    // #162). The claim is released once, by whoever ends the operation
    // first, and only while this operation holds it (owned): fprintd ties
    // the claim to the service's one D-Bus connection, so a Release from an
    // old operation would free the next one's.
    // released: settles once the reader is free again (Stop answered and
    // the claim released, or never claimed); cancel() returns it.
    function operation(signal, start, stopMethod, onStatus, onError) {
        var dev = null, ended = false, claiming = true, owned = false;
        var freed;
        var released = new Promise(function (res) { freed = res; });
        function live() { return !ended; }
        // Give the claim back, once.
        function giveBack(stop) {
            if (!owned) return Promise.resolve();
            owned = false;
            var d = dev;
            return (stop ? d.call(stopMethod).catch(function () {}) : Promise.resolve()).then(function () { return release(d); });
        }
        function listener(result, done) {
            if (ended) return;
            var r = onStatus(String(result), !!done, dev, live);
            if (r === "stop") finish();
        }
        function finish() {
            if (ended) return released;
            ended = true;
            if (dev) dev.off(signal, listener);
            // Still claiming: the claim's answer gives it back (below).
            if (claiming) return released;
            giveBack(true).then(freed, freed);
            return released;
        }
        device().then(function (d) {
            dev = d;
            if (ended) {
                claiming = false;
                freed();
                return null;
            }
            return d.call("Claim", user).then(function () {
                claiming = false;
                owned = true;
                if (ended) {
                    giveBack(false).then(freed, freed);
                    return null;
                }
                d.on(signal, listener);
                return start(d, live);
            });
        }).catch(function (e) {
            claiming = false;
            var was = ended;
            ended = true;
            if (dev) dev.off(signal, listener);
            // Released by this operation only if it still holds the claim.
            giveBack(true).then(freed, freed);
            if (was) return;
            onError(/AlreadyInUse/.test(errorName(e)) ? "The reader is in use" : /NoSuchDevice/.test(errorName(e))
                    ? "No fingerprint reader" : "The reader failed: " + String(e && e.message || e));
        });
        return { cancel: finish, released: released };
    }

    return {
        info: function () {
            return device().then(function (d) {
                return d.get("num-enroll-stages").then(function (n) { return n; }, function () { return 0; }).then(function (n) {
                    return { available: true, sensor: sensor, stages: n > 0 ? n : 0 };
                });
            }, function (e) {
                return { available: false, sensor: sensor,
                         reason: /NoSuchDevice/.test(errorName(e)) ? "No fingerprint reader" : "fprintd: " + String(e && e.message || e) };
            });
        },
        enroll: function (onEvent) {
            var stages = 0, done = 0, finger = "";
            var op = operation("EnrollStatus", function (d, live) {
                return Promise.all([enrolled(d), d.get("num-enroll-stages").catch(function () { return 0; })]).then(function (r) {
                    // Cancelled while these were asked: nothing more.
                    if (!live()) return null;
                    stages = r[1] > 0 ? r[1] : 0;
                    finger = FINGERS.filter(function (f) { return r[0].indexOf(f) < 0; })[0] || "";
                    if (!finger) throw new Error("The reader holds no more prints");
                    return d.call("EnrollStart", finger);
                });
            }, "EnrollStop", function (result) {
                var kind = result.replace(/^enroll-/, "");
                if (kind === "stage-passed") {
                    done++;
                    onEvent({ type: "progress", done: done, needed: Math.max(stages, done + 1) });
                    return "";
                }
                if (kind === "completed") {
                    onEvent({ type: "done", ref: finger });
                    return "stop";
                }
                if (RETRY[kind]) {
                    onEvent({ type: "retry", message: RETRY[kind] });
                    return "";
                }
                onEvent({ type: "failed", message: kind === "duplicate" ? "This finger is already enrolled"
                                                  : kind === "data-full" ? "The reader is full"
                                                  : kind === "disconnected" ? "The reader was disconnected"
                                                  : "The reader could not enrol this finger" });
                return "stop";
            }, function (message) { onEvent({ type: "failed", message: message }); });
            return op;
        },
        verify: function (onEvent) {
            var op = operation("VerifyStatus", function (d) {
                return d.call("VerifyStart", "any");
            }, "VerifyStop", function (result, done, d, live) {
                var kind = result.replace(/^verify-/, "");
                if (kind === "match") {
                    // "any": fprintd does not say which finger.
                    onEvent({ type: "match" });
                    return "stop";
                }
                if (kind === "no-match") {
                    onEvent({ type: "nomatch" });
                    // A verify ends at its result: the next touch needs another.
                    // Not once the read was cancelled meanwhile.
                    d.call("VerifyStop").then(function () { return live() ? d.call("VerifyStart", "any") : null; })
                        .catch(function (e) { log("verify restart: " + String(e && e.message || e)); });
                    return "";
                }
                if (RETRY[kind]) {
                    onEvent({ type: "retry", message: RETRY[kind] });
                    return "";
                }
                onEvent({ type: "failed", message: kind === "disconnected" ? "The reader was disconnected" : "The reader failed" });
                return "stop";
            }, function (message) { onEvent({ type: "failed", message: message }); });
            return op;
        },
        // ListEnrolledFingers needs no claim.
        list: function () {
            return device().then(enrolled);
        },
        // Released only when this removal's own claim succeeded: a Claim
        // refused (AlreadyInUse) belongs to someone else.
        remove: function (ref) {
            return device().then(function (d) {
                return d.call("Claim", user).then(function () {
                    return d.call("DeleteEnrolledFinger", String(ref)).then(function () { return release(d); }, function (e) {
                        return release(d).then(function () { throw e; });
                    });
                });
            });
        }
    };
}

// ---- Halium (Android's fingerprint HAL) ----------------------------------------------
//
// On a Halium device (the Clicks Communicator's reader is in its space bar,
// driven by the vendor's Android HAL) the reader is Android's
// android.hardware.biometrics.fingerprint: IBiometricsFingerprint@2.1-2.3
// (HIDL) or IFingerprint (AIDL, Android 12 on), reached through a small
// native bridge Phoenix's device port builds (libhybris and the HAL's
// binder; docs/CLICKS-COMMUNICATOR.md, 3, "What the Halium port must
// provide"). Not built yet: no device. This stub says so; the bridge it
// will talk to is a process speaking JSON lines on its standard input and
// output:
//   -> {"op": "info"}                      <- {"available", "sensor", "stages"}
//   -> {"op": "enroll", "hat": base64}     <- {"event": "progress", "remaining"} ...
//                                             {"event": "done", "fingerId"}
//   -> {"op": "verify"}                    <- {"event": "match", "fingerId"} |
//                                             {"event": "nomatch"} | {"event": "acquired", "info"}
//   -> {"op": "cancel"}
//   -> {"op": "remove", "fingerId"}        <- {"ok": true}
//   any                                    <- {"event": "error", "message"}
// hat: the HardwareAuthToken Android's Gatekeeper gives for the passcode
// (IGatekeeper verify), which the HAL needs before it enrols.
function createHaliumBackend(o) {
    var sensor = (o && o.sensor) || "";
    var why = "The fingerprint reader needs this device's Halium bridge, which is not built yet";
    function refuse(onEvent) {
        Promise.resolve().then(function () { onEvent({ type: "failed", message: why }); });
        return { cancel: function () { return Promise.resolve(); } };
    }
    return {
        info: function () { return Promise.resolve({ available: false, sensor: sensor, reason: why }); },
        enroll: refuse,
        verify: refuse,
        remove: function () { return Promise.resolve(); }
    };
}

// No reader (a device.json without "fingerprint").
function createNoReader() {
    function refuse(onEvent) {
        Promise.resolve().then(function () { onEvent({ type: "failed", message: "No fingerprint reader" }); });
        return { cancel: function () { return Promise.resolve(); } };
    }
    return {
        info: function () { return Promise.resolve({ available: false, sensor: "", reason: "No fingerprint reader" }); },
        enroll: refuse,
        verify: refuse,
        remove: function () { return Promise.resolve(); }
    };
}

// device.json's "fingerprint" -> a reader. make: {bus() -> a D-Bus
// connection (fprintd), user, log}.
function chooseBackend(config, make) {
    var c = config && typeof config === "object" ? config : null;
    if (!c) return createNoReader();
    if (c.backend === "fprintd") {
        var bus = null;
        try { bus = make.bus(); } catch (e) { bus = null; }
        if (!bus) {
            var r = createNoReader();
            r.info = function () { return Promise.resolve({ available: false, sensor: c.sensor || "", reason: "No D-Bus client for fprintd" }); };
            return r;
        }
        return createFprintdBackend({ bus: bus, user: make.user, sensor: c.sensor || "", log: make.log });
    }
    if (c.backend === "halium") return createHaliumBackend({ sensor: c.sensor || "" });
    return createNoReader();
}

module.exports = {
    FINGERS: FINGERS, createFprintdBackend: createFprintdBackend, createHaliumBackend: createHaliumBackend,
    createNoReader: createNoReader, chooseBackend: chooseBackend
};
