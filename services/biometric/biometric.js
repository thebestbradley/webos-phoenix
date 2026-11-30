// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// com.webosphoenix.biometric: the fingerprint reader for the lock screen,
// Settings and the apps' approvals (docs/CLICKS-COMMUNICATOR.md, 3;
// docs/SECURITY-APPS.md, "Fingerprint"). Phoenix's own: webOS 1 to 3 had
// no fingerprint reader. The passcode stays what it was there, and a finger
// is only a quicker way past it, never a replacement.
//
// Written against injected dependencies (createBiometric), so the same file
// runs on a device (service.js puts it on the bus, with the fprintd or
// Halium reader of backends.js), in the simulator (the runtime loads it from
// /usr/palm/services/com.webosphoenix.biometric/ with its fake reader) and in
// the shell's QML tests (tst_fingerprint.qml imports it). Plain ES5 with
// Promises and no require, for all three.
//
// What it keeps: each finger's name, its own id, and the reader's handle
// for it (fprintd's finger name, the HAL's fingerId, the simulator's
// template number). Never a template: matching happens inside the reader
// (libfprint's driver, or Android's HAL in the TEE), which keeps the prints.
//
// The passcode fallback. The original's security model is the passcode
// alone: LockWindow asks for it once "Lock after" has passed
// (LockWindow::requiresPasscode, LockWindow.cpp:1316-1327), the device lock
// service checks it and counts the wrong ones (Security::matchPasscode,
// Security.cpp:325-385: three in a row hold the next off for 15 s,
// :43-44; a security policy's maxRetries, the last erasing the device,
// Security::eraseDevice :420-432). A finger never changes any of that; it
// is accepted in place of the passcode only while none of these hold
// (fallbackReason), and the passcode is asked for instead:
//   "restart"   the device restarted since the passcode was last entered
//               (a boot id the device gives)
//   "timeout"   48 hours since the passcode was last entered (or the clock
//               went back past it)
//   "failures"  5 fingers in a row were not recognised
//   "changed"   the passcode was changed (until the new one is entered)
//   "lockdown"  something asked for it (requirePasscode: the kill switch's
//               lockdown, lane 4; phoenix/lockdown)
//   "policy"    a security policy waits for a new passcode (the device lock
//               service's policyState "pending", or it could not say):
//               the original asked for that before anything else
//               (LockWindow::tryUnlock, LockWindow.cpp:1257-1287)
// The last three are one latched state (state.required), which only the
// passcode clears; the strongest reason is kept.
//
// Failed fingers count toward their own limit (5), never toward the
// passcode's tries or a policy's wipe: a finger is not a guess at the
// secret the wipe protects, a reader rejects real fingers often (wet,
// cold, off-centre), and the limit already bounds a stranger to 5 tries
// before the passcode is needed again. Partial reads (too short, moved,
// not centred) are not counted at all: the reader never compared them.
//
// Methods (sysbus/: the ACG groups):
//   getStatus {subscribe} -> {available, reason?, sensor, maxFingers,
//       fingers: [{id, name}], unlockEnabled, lockMode ("unknown" when the
//       device lock could not be read), canUnlock,
//       passcodeRequired: reason | null, failuresLeft}       biometric.manage, .shell
//   authorize {passCode} -> {token, expiresIn}: the passcode, checked by the
//       device lock service (it counts as a try there), for enroll   biometric.manage
//   enroll {token, subscribe} -> {stage: "started", needed}, {stage:
//       "progress", done, needed}, {stage: "retry", message}, {stage: "done",
//       finger: {id, name}}; or returnValue false               biometric.manage
//   cancelEnroll {}                                           biometric.manage
//   rename {id, name}, remove {id}, setUnlockEnabled {enabled} biometric.manage
//   authenticate {reason} -> {approved}: the shell's sheet, "Use fingerprint
//       for <app>: <reason>" (text; past 200 characters cut to fit),
//       with the passcode as its fallback; the app hears only yes or no.
//       NOT_AVAILABLE only when the device has no passcode (confirmed);
//       LOCK_STATE_UNKNOWN when its lock could not be read
//                                                              biometric.authenticate
//   cancelAuthenticate {}: the caller no longer wants its approval (its
//       view went, the app locked): the sheet stops asking and the
//       approval answers no                                    biometric.authenticate
//   phoenix/verify {session, purpose: "unlock" | "prompt", subscribe} ->
//       {event: "started"}, {event: "match", id}, {event: "nomatch",
//       failuresLeft, passcodeRequired?}, {event: "retry", message}; or
//       returnValue false (PASSCODE_REQUIRED with reason, NOT_AVAILABLE)
//   phoenix/cancelVerify {session}
//   phoenix/prompts {subscribe} -> {prompt: {token, appId, reason,
//       fingerprint} | null}: the approval the shell shows
//   phoenix/answer {token, approved, method}                  biometric.shell (the shell alone)
//   phoenix/lockdown {}: the passcode, until entered          biometric.shell, .passcode
//   phoenix/passcode {event: "matched" | "changed" | "removed"}: the device
//       lock service tells of the passcode                    biometric.passcode (com.palm.systemmanager)
//
// STATUS: the core is run by the simulator and the QML tests; on a device
// written, not run (service.js).

"use strict";

var SERVICE = "com.webosphoenix.biometric";
var MAX_FINGERS = 5;
var MAX_FAILURES = 5;
var PASSCODE_INTERVAL_MS = 48 * 3600 * 1000;
var TOKEN_MS = 10 * 60 * 1000;
var PROMPT_MS = 2 * 60 * 1000;
var NAME_MAX = 32;
var REASON_MAX = 200;
var MAX_PROMPTS = 5;
// An approval's reason as the sheet shows it: control characters are
// spaces, the ends trimmed, and past REASON_MAX characters (code points) it
// is cut to fit with an ellipsis, between graphemes where the engine can
// tell them (Intl.Segmenter), never inside a surrogate pair. Cut, not
// refused (Codex on #162, 4733824035): the limit is the sheet's, and a
// refusal made an app's approval a no it could not get past, a device
// without a passcode included. The apps' client cuts the same way from
// the same limit (apps/shared/luna/src/biometric.ts clampReason; the
// services' test checks they agree).
function clampReason(text) {
    var s = String(text).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    var chars = s.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || [];
    if (chars.length <= REASON_MAX) return s;
    var Seg = typeof Intl !== "undefined" ? Intl.Segmenter : undefined;
    var parts = Seg ? Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), function (g) { return g.segment; }) : chars;
    var out = "", used = 0;
    for (var i = 0; i < parts.length; ++i) {
        var n = (parts[i].match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || []).length;
        if (used + n > REASON_MAX - 1) break;
        out += parts[i];
        used += n;
    }
    return out.trim() + "\u2026";
}

// The latched reasons, weakest first: the strongest one is kept.
var LATCHED = ["failures", "changed", "lockdown"];

var METHODS = ["getStatus", "authorize", "enroll", "cancelEnroll", "rename", "remove", "setUnlockEnabled", "authenticate", "cancelAuthenticate",
               "phoenix/verify", "phoenix/cancelVerify", "phoenix/prompts", "phoenix/answer", "phoenix/lockdown", "phoenix/passcode"];
// The methods that answer more than once (subscribe).
var STREAMS = ["getStatus", "enroll", "phoenix/verify", "phoenix/prompts"];

function ok(o) {
    var r = { returnValue: true };
    for (var k in o || {}) r[k] = o[k];
    return r;
}
function fail(code, text, extra) {
    var r = { returnValue: false, errorCode: code, errorText: text };
    for (var k in extra || {}) r[k] = extra[k];
    return r;
}

function emptyState() {
    return { fingers: [], nextId: 1, unlockEnabled: true, failures: 0, required: null, passcodeBoot: "", lastPasscodeAt: 0,
             pendingRemoval: [] };
}

// Why the passcode is needed in place of a finger now, or null. s: the
// state; now: ms; bootId: this boot's.
function fallbackReason(s, now, bootId) {
    if (s.required) return s.required;
    if (!s.passcodeBoot || s.passcodeBoot !== bootId) return "restart";
    if (!(s.lastPasscodeAt > 0) || now < s.lastPasscodeAt || now - s.lastPasscodeAt >= PASSCODE_INTERVAL_MS) return "timeout";
    return null;
}
// The stronger of two latched reasons.
function stronger(a, b) {
    return LATCHED.indexOf(b) > LATCHED.indexOf(a) ? b : a;
}
function cleanName(name) {
    return String(name === undefined || name === null ? "" : name).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, NAME_MAX);
}
// "Finger N", the lowest N no finger has.
function defaultName(fingers) {
    for (var n = 1; ; ++n) {
        var name = "Finger " + n;
        if (!fingers.some(function (f) { return f.name === name; })) return name;
    }
}

// deps:
//   state      {load() -> object | null, save(object)}    (0600 on a device)
//   reader     backends.js's interface: info() -> Promise<{available, reason?,
//              sensor?}>, enroll(onEvent) -> {cancel()}, verify(onEvent) ->
//              {cancel()}, remove(ref) -> Promise
//   passcode   {verify(passCode) -> Promise<bool>, lockMode() -> Promise<"none" | "pin" | "password">}
//   now        () -> ms
//   bootId     () -> string, new at every boot
//   random     () -> string, unguessable (a token)
//   isShell    (sender) -> bool
//   isSystemManager (sender) -> bool
//   appOf      (sender) -> the app id an approval is for
//   setTimeout optional (fn, ms): an unanswered approval is a no after 2 minutes
//   prompts    optional: where approvals wait for the shell (the simulator's
//              pages share one; createPromptBroker otherwise)
//   log        optional (message)
function createBiometric(deps) {
    var statusWatchers = [];
    // Without a prototype: a token named "constructor" or "__proto__" must
    // find nothing (Codex on #162).
    var tokens = Object.create(null);
    // ---- Requests that can be cancelled -------------------------------------
    // Every one (an approval, a read, an enrolment) registers a record under
    // its key before its first wait: "auth:" + the app, "verify:" + the
    // session, "enroll". A cancel (or a newer request of the same key, or
    // the service ending them) marks it dead, stops its reader handle, and
    // tells its subscriber; every continuation checks it is live before it
    // acts (queues a sheet, starts the reader, answers). Codex on #162 found
    // the gap three times, method by method: an approval, a read and an
    // enrolment cancelled during their set-up went on all the same.
    var requests = {};
    function register(key, extra) {
        var r = { key: key, dead: false, handle: null, emit: function () {} };
        for (var k in extra || {}) r[k] = extra[k];
        requests[key] = r;
        return r;
    }
    function isLive(r) { return !r.dead && requests[r.key] === r; }
    // Done: off the list (its handle, if any, is the caller's to stop).
    function settleRequest(r) { if (requests[r.key] === r) delete requests[r.key]; }
    function cancelRequest(key, reply) {
        var r = requests[key];
        if (!r) return false;
        r.dead = true;
        delete requests[key];
        stopHandle(r.handle);
        if (reply) r.emit(reply);
        return true;
    }
    function keysStarting(prefix) { return Object.keys(requests).filter(function (k) { return k.indexOf(prefix) === 0; }); }
    function enrolling() { return requests.enroll || null; }
    var broker = deps.prompts || createPromptBroker({ now: deps.now, random: deps.random, setTimeout: deps.setTimeout });
    var promptWatchers = new Map();   // emit -> its phoenix/prompts wrapper in the broker
    var log = deps.log || function () {};

    function load() {
        var s = deps.state.load() || emptyState();
        var e = emptyState();
        for (var k in e) if (s[k] === undefined) s[k] = e[k];
        if (!Array.isArray(s.fingers)) s.fingers = [];
        if (!Array.isArray(s.pendingRemoval)) s.pendingRemoval = [];
        return s;
    }
    function save(s) {
        deps.state.save(s);
        notifyStatus();
    }
    function reason(s) { return fallbackReason(s, deps.now(), deps.bootId()); }
    // The device's lock mode: "none", "pin", "password", or "unknown" when
    // the device lock service could not say. Only a confirmed "none" means
    // no passcode; a failed query never does (Codex on #162: it read as
    // "none", authenticate answered NOT_AVAILABLE and Passwords showed the
    // secret without asking).
    function lockMode() {
        return Promise.resolve().then(function () { return deps.passcode.lockMode(); }).then(function (m) {
            return m === "none" || m === "pin" || m === "password" ? m : "unknown";
        }, function () { return "unknown"; });
    }
    function hasPasscode(mode) { return mode === "pin" || mode === "password"; }
    // A security policy (Exchange's: EASPolicyManager) waiting for a new
    // passcode: the original asks for that before anything else, the
    // padlock and the passcode included (LockWindow::tryUnlock,
    // LockWindow.cpp:1257-1287; StateNewPinDialog), so no finger counts
    // until it is set (Codex on #163). True when pending, or when the
    // device lock service could not say (fail closed). deps.passcode.policy
    // is optional: without it there are no policies.
    function policyPending() {
        if (typeof deps.passcode.policy !== "function") return Promise.resolve(false);
        return Promise.resolve().then(function () { return deps.passcode.policy(); }).then(function (p) {
            return p !== "none" && p !== "active";
        }, function () { return true; });
    }
    function lockUnknown() { return fail("LOCK_STATE_UNKNOWN", "The device lock could not be read; try again"); }

    function status() {
        var s = load();
        return Promise.all([Promise.resolve(deps.reader.info()).catch(function (e) { return { available: false, reason: String(e && e.message || e) }; }),
                            lockMode(), policyPending()]).then(function (r) {
            var info = r[0] || {}, mode = r[1], policy = r[2];
            // The policy's reason comes after the latched ones (a lockdown
            // stays the reason shown) and before a restart's or the time's.
            var why = s.required || (policy ? "policy" : reason(s));
            var out = ok({ available: !!info.available, sensor: info.sensor || "", maxFingers: MAX_FINGERS,
                           fingers: s.fingers.map(function (f) { return { id: f.id, name: f.name }; }),
                           unlockEnabled: s.unlockEnabled !== false, lockMode: mode,
                           canUnlock: !!info.available && s.fingers.length > 0 && s.unlockEnabled !== false && hasPasscode(mode) && !policy,
                           passcodeRequired: why, failuresLeft: Math.max(0, MAX_FAILURES - (s.failures | 0)) });
            if (!info.available) out.reason = info.reason || "No fingerprint reader";
            return out;
        });
    }
    var lastStatus = "";
    function notifyStatus() {
        if (!statusWatchers.length) return;
        status().then(function (r) {
            var text = JSON.stringify(r);
            if (text === lastStatus) return;
            lastStatus = text;
            statusWatchers.slice().forEach(function (w) { w(r); });
        });
    }

    // The passcode is needed for a finger to count, from now until it is
    // entered (the lockdown hook; also the latched reasons above).
    function requirePasscode(why) {
        var s = load();
        s.required = s.required ? stronger(s.required, why) : why;
        endSessions(fail("PASSCODE_REQUIRED", "Enter the passcode", { passcodeRequired: s.required }));
        save(s);
    }
    function endSessions(reply) {
        keysStarting("verify:").forEach(function (k) { cancelRequest(k, reply); });
    }
    function stopEnrolling(reply) {
        cancelRequest("enroll", reply);
    }

    // ---- The reader's prints: one operation at a time ------------------------------
    // fprintd ties each operation to a claim of the reader, one at a time
    // (AlreadyInUse otherwise): removals, and the enrolments and reads that
    // wait for them, go in turn. A print Phoenix let go of stays listed in
    // pendingRemoval until the reader has really deleted it (Codex on #162:
    // removals run at once failed silently and left a print that a later
    // "any" verify matched).
    var chain = Promise.resolve();
    function serial(fn) {
        var next = chain.then(fn, fn);
        chain = next.then(function () {}, function () {});
        return next;
    }
    // An operation's end: the reader's own clean-up (fprintd's Stop and
    // release) goes in the line, so the next claim waits for it (Codex on
    // #162: an enrolment claimed the reader a stopping read still held).
    function stopHandle(h) {
        if (!h) return;
        var done;
        try { done = h.cancel(); } catch (e) { done = null; }
        serial(function () { return done; });
    }
    function removeFromReader(ref) {
        return serial(function () { return deps.reader.remove(ref); });
    }
    // Every pending removal, in turn; true when none is left.
    function drainRemovals() {
        var refs = load().pendingRemoval.slice();
        return refs.reduce(function (p, ref) {
            return p.then(function () {
                return removeFromReader(ref).then(function () {
                    var s = load();
                    s.pendingRemoval = s.pendingRemoval.filter(function (r) { return r !== ref; });
                    save(s);
                }, function (e) {
                    log("the reader kept a removed print: " + String(e && e.message || e));
                });
            });
        }, serial(function () {})).then(function () { return load().pendingRemoval.length === 0; });
    }
    // The reader holds only Phoenix's own prints: pending removals done and,
    // where the reader can list its prints (fprintd), any it holds that
    // Phoenix does not know (from before a wipe, another tool) deleted too.
    // False while one is left: no finger is read then, since a reader that
    // matches "any" (fprintd) would let that print unlock.
    function readerClean() {
        return drainRemovals().then(function (empty) {
            if (!empty) return false;
            if (typeof deps.reader.list !== "function") return true;
            return serial(function () { return deps.reader.list(); }).then(function (held) {
                var known = load().fingers.map(function (f) { return f.ref; });
                var strangers = (held || []).filter(function (r) { return known.indexOf(r) < 0; });
                if (!strangers.length) return true;
                var s = load();
                strangers.forEach(function (r) { if (s.pendingRemoval.indexOf(r) < 0) s.pendingRemoval.push(r); });
                save(s);
                return drainRemovals();
            }, function () { return false; });
        });
    }
    // Enrolling needs a fresh passcode: a change or removal revokes every
    // token and ends an enrolment underway (Codex on #162).
    // Bumped on every revocation: an authorize that began before it issues
    // no token after it (Codex on #163).
    var passcodeGeneration = 0;
    function revokeEnrolment(why) {
        passcodeGeneration++;
        tokens = Object.create(null);
        stopEnrolling(fail("NOT_AUTHORIZED", why));
    }

    // Only a token authorize issued: an own entry holding its expiry time.
    function validToken(t) {
        if (typeof t !== "string" || !t) return false;
        if (!Object.prototype.hasOwnProperty.call(tokens, t)) return false;
        var exp = tokens[t];
        if (typeof exp !== "number" || !(exp > 0)) return false;
        if (deps.now() > exp) {
            delete tokens[t];
            return false;
        }
        return true;
    }

    // ---- The device lock service's news of the passcode -------------------------
    function passcodeEvent(ev) {
        var s = load();
        if (ev === "matched") {
            s.failures = 0;
            s.required = null;
            s.passcodeBoot = deps.bootId();
            s.lastPasscodeAt = deps.now();
            save(s);
            return Promise.resolve(ok());
        }
        if (ev === "changed") {
            revokeEnrolment("The passcode changed");
            s = load();
            s.required = s.required ? stronger(s.required, "changed") : "changed";
            save(s);
            endSessions(fail("PASSCODE_REQUIRED", "Enter the passcode", { passcodeRequired: s.required }));
            return Promise.resolve(ok());
        }
        if (ev === "removed") {
            // No passcode, no fingers: a finger only ever stands in for one.
            revokeEnrolment("The passcode was turned off");
            endSessions(fail("NOT_AVAILABLE", "No fingerprints"));
            s = load();
            s.fingers.forEach(function (f) { if (s.pendingRemoval.indexOf(f.ref) < 0) s.pendingRemoval.push(f.ref); });
            s.fingers = [];
            s.failures = 0;
            s.required = null;
            save(s);
            // One at a time; any the reader keeps stay pending (readerClean).
            return drainRemovals().then(function () { return ok(); });
        }
        return Promise.resolve(fail("BAD_PARAMS", "event: matched, changed or removed"));
    }

    var methods = {
        getStatus: function (p, sender, emit) {
            // Watching from now, before the status is asked: a cancel
            // during it (unwatch) leaves no watcher behind.
            if (p.subscribe && emit) statusWatchers.push(emit);
            return status().then(function (r) {
                if (p.subscribe && emit) r.subscribed = true;
                return r;
            });
        },
        authorize: function (p) {
            var generation = passcodeGeneration;
            return lockMode().then(function (mode) {
                if (mode === "none") return fail("NO_PASSCODE", "Set a PIN or password first");
                if (!hasPasscode(mode)) return lockUnknown();
                return Promise.resolve(deps.passcode.verify(String(p.passCode || ""))).then(function (good) {
                    if (!good) return fail("WRONG_PASSCODE", "Incorrect passcode");
                    if (generation !== passcodeGeneration) return fail("NOT_AUTHORIZED", "The passcode changed; enter it again");
                    var t = deps.random();
                    tokens[t] = deps.now() + TOKEN_MS;
                    return ok({ token: t, expiresIn: TOKEN_MS / 1000 });
                });
            });
        },
        enroll: function (p, sender, emit) {
            if (!validToken(p.token)) return Promise.resolve(fail("NOT_AUTHORIZED", "Enter the passcode first"));
            if (enrolling()) return Promise.resolve(fail("BUSY", "Already enrolling a finger"));
            var s = load();
            if (s.fingers.length >= MAX_FINGERS) return Promise.resolve(fail("FULL", "At most " + MAX_FINGERS + " fingerprints"));
            // Held from now, before anything waits, so cancelEnroll (or a
            // passcode change) during the set-up stops it before the reader
            // starts (Codex on #162). Until then it has no handle and its
            // replies go to no one: the answer below says CANCELLED.
            var mine = register("enroll");
            var gone = function () { return !isLive(mine); };
            var release = function (r) { settleRequest(mine); return r; };
            return Promise.all([Promise.resolve(deps.reader.info()), lockMode()]).then(function (r) {
                if (gone()) return fail("CANCELLED", "Cancelled");
                if (!r[0] || !r[0].available) return release(fail("NOT_AVAILABLE", (r[0] && r[0].reason) || "No fingerprint reader"));
                if (r[1] === "none") return release(fail("NO_PASSCODE", "Set a PIN or password first"));
                if (!hasPasscode(r[1])) return release(lockUnknown());
                // One user of the reader at a time (fprintd's claim): a
                // verify in progress gives way, and removals finish first.
                endSessions(fail("CANCELLED", "The reader is enrolling"));
                return serial(function () {}).then(function () {
                if (gone()) return fail("CANCELLED", "Cancelled");
                mine.emit = emit || function () {};
                if (!validToken(p.token)) return release(fail("NOT_AUTHORIZED", "Enter the passcode first"));
                var needed = 0;
                mine.handle = deps.reader.enroll(function (ev) {
                    if (!isLive(mine)) return;
                    if (ev.type === "progress") {
                        needed = ev.needed;
                        mine.emit(ok({ stage: "progress", done: ev.done, needed: ev.needed }));
                    } else if (ev.type === "retry") {
                        mine.emit(ok({ stage: "retry", message: ev.message || "Try again" }));
                    } else if (ev.type === "done") {
                        settleRequest(mine);
                        stopHandle(mine.handle);
                        var s2 = load();
                        if (s2.fingers.length >= MAX_FINGERS) {
                            // Off the reader, in turn and kept until it is
                            // gone (it was removed at once, beside the
                            // enrolment's own release, and its failure
                            // ignored: a print left for "any" to match).
                            if (s2.pendingRemoval.indexOf(ev.ref) < 0) s2.pendingRemoval.push(ev.ref);
                            save(s2);
                            drainRemovals();
                            mine.emit(fail("FULL", "At most " + MAX_FINGERS + " fingerprints"));
                            return;
                        }
                        var f = { id: "f" + s2.nextId, name: defaultName(s2.fingers), ref: ev.ref };
                        s2.nextId++;
                        s2.fingers.push(f);
                        save(s2);
                        log("enrolled " + f.id);
                        mine.emit(ok({ stage: "done", finger: { id: f.id, name: f.name }, needed: needed, done: needed }));
                    } else if (ev.type === "failed") {
                        settleRequest(mine);
                        stopHandle(mine.handle);
                        mine.emit(fail("FAILED", ev.message || "The reader could not enrol this finger"));
                    }
                });
                var first = ok({ stage: "started", needed: r[0].stages || 0 });
                if (p.subscribe) first.subscribed = true;
                return first;
                });
            });
        },
        cancelEnroll: function () {
            stopEnrolling(fail("CANCELLED", "Cancelled"));
            return Promise.resolve(ok());
        },
        rename: function (p) {
            var s = load(), name = cleanName(p.name);
            var f = s.fingers.filter(function (x) { return x.id === p.id; })[0];
            if (!f) return Promise.resolve(fail("NOT_FOUND", "No such fingerprint"));
            if (!name) return Promise.resolve(fail("BAD_PARAMS", "A name is needed"));
            f.name = name;
            save(s);
            return Promise.resolve(ok({ finger: { id: f.id, name: f.name } }));
        },
        remove: function (p) {
            var s = load();
            var f = s.fingers.filter(function (x) { return x.id === p.id; })[0];
            if (!f) return Promise.resolve(fail("NOT_FOUND", "No such fingerprint"));
            // Off the reader first: a print the reader still has would match.
            return removeFromReader(f.ref).then(function () {
                var s2 = load();
                s2.fingers = s2.fingers.filter(function (x) { return x.id !== p.id; });
                save(s2);
                if (!s2.fingers.length) endSessions(fail("NOT_AVAILABLE", "No fingerprints"));
                return ok();
            }, function (e) {
                return fail("FAILED", "The reader kept it: " + String(e && e.message || e));
            });
        },
        setUnlockEnabled: function (p) {
            if (typeof p.enabled !== "boolean") return Promise.resolve(fail("BAD_PARAMS", "enabled: true or false"));
            var s = load();
            s.unlockEnabled = p.enabled;
            save(s);
            if (!p.enabled) {
                keysStarting("verify:").forEach(function (k) {
                    if (requests[k].purpose === "unlock") cancelRequest(k, fail("NOT_AVAILABLE", "Unlock with fingerprint is off"));
                });
            }
            return Promise.resolve(ok());
        },
        // An app's approval: the shell's sheet answers it.
        authenticate: function (p, sender) {
            // Not text, or nothing but spaces: BAD_PARAMS. Too long: cut to
            // fit (clampReason), never refused.
            var why = typeof p.reason === "string" ? clampReason(p.reason) : "";
            if (!why)
                return Promise.resolve(fail("BAD_PARAMS", "reason: what the approval is for, as text (past " + REASON_MAX + " characters it is cut)"));
            var appId = String(deps.appOf(sender) || "");
            // One per app, registered before anything waits: a cancel during
            // the set-up (status, the lock mode) queues no sheet and answers
            // no; a second meanwhile is BUSY, as one waiting on the sheet is.
            var key = "auth:" + appId;
            if (requests[key]) return Promise.resolve(fail("BUSY", "This app is already asking"));
            var mine = register(key);
            var no = function () { return ok({ approved: false }); };
            return Promise.all([status(), lockMode()]).then(function (r) {
                if (!isLive(mine)) return no();
                var st = r[0];
                // Nothing to approve with: no passcode, confirmed (an app
                // then goes on as it would without the API). A lock that
                // could not be read is an error, never "no passcode".
                if (r[1] === "none") { settleRequest(mine); return fail("NOT_AVAILABLE", "No passcode is set"); }
                if (!hasPasscode(r[1])) { settleRequest(mine); return lockUnknown(); }
                var fingerprint = st.available && st.fingers.length > 0 && !st.passcodeRequired;
                return broker.ask({ appId: appId, reason: why, fingerprint: fingerprint }).then(function (a) {
                    var live = isLive(mine);
                    settleRequest(mine);
                    if (!live) return no();
                    if (a && a.error) return fail(a.error, a.errorText || a.error);
                    return ok({ approved: !!(a && a.approved) });
                });
            }, function (e) {
                settleRequest(mine);
                return fail("FAILED", String(e && e.message || e));
            });
        },
        // The caller's approval withdrawn (Codex on #162: a Copy waiting for
        // the sheet when Passwords locked was still asked about, and its
        // yes copied the password into a locked vault's session).
        cancelAuthenticate: function (p, sender) {
            var appId = String(deps.appOf(sender) || "");
            cancelRequest("auth:" + appId);
            broker.withdraw(appId);
            return Promise.resolve(ok());
        },
        "phoenix/verify": function (p, sender, emit) {
            if (!deps.isShell(sender)) return Promise.resolve(fail("DENIED", "Only the shell reads fingers"));
            var session = String(p.session || "default"), purpose = p.purpose === "prompt" ? "prompt" : "unlock";
            var s = load();
            // The session is registered now, before anything waits (status,
            // the reader's clean-up): cancelVerify, a newer read of the same
            // session, or endSessions during the set-up make it give up
            // before the reader starts (Codex on #162: it started after its
            // caller had gone, and on fprintd kept the claim). Its replies go
            // to no one until it starts: the answer says CANCELLED.
            var key = "verify:" + session;
            cancelRequest(key);
            var mine = register(key, { purpose: purpose });
            function gone() { return !isLive(mine); }
            function release(r) { settleRequest(mine); return r; }
            function end() {
                if (!isLive(mine)) return false;
                settleRequest(mine);
                stopHandle(mine.handle);
                return true;
            }
            return status().then(function (st) {
                if (gone()) return fail("CANCELLED", "Cancelled");
                if (!st.available) return release(fail("NOT_AVAILABLE", st.reason || "No fingerprint reader"));
                if (!s.fingers.length) return release(fail("NOT_AVAILABLE", "No fingerprints"));
                if (st.lockMode === "none") return release(fail("NOT_AVAILABLE", "No passcode is set"));
                if (!hasPasscode(st.lockMode)) return release(lockUnknown());
                if (purpose === "unlock" && s.unlockEnabled === false) return release(fail("NOT_AVAILABLE", "Unlock with fingerprint is off"));
                if (st.passcodeRequired) return release(fail("PASSCODE_REQUIRED", "Enter the passcode", { passcodeRequired: st.passcodeRequired }));
                if (enrolling()) return release(fail("BUSY", "The reader is enrolling"));
                return readerClean().then(function (clean) {
                if (gone()) return fail("CANCELLED", "Cancelled");
                if (!clean) return release(fail("NOT_AVAILABLE", "The reader still holds a removed fingerprint"));
                if (enrolling()) return release(fail("BUSY", "The reader is enrolling"));
                mine.emit = emit || function () {};
                mine.handle = deps.reader.verify(function (ev) {
                    if (!isLive(mine) || mine.matched) return;
                    var s2 = load();
                    if (ev.type === "match") {
                        var hasRef = ev.ref !== undefined && ev.ref !== null;
                        var f = s2.fingers.filter(function (x) { return hasRef && x.ref === ev.ref; })[0];
                        // A print the reader has and Phoenix does not (left
                        // from before a wipe): not one of the user's. A match
                        // that names no print (fprintd's "any") counts only
                        // from a reader that lists its prints, which
                        // readerClean checked hold Phoenix's alone.
                        if ((hasRef && !f) || (!hasRef && typeof deps.reader.list !== "function")) ev = { type: "nomatch" };
                        else {
                            // Checked again at the match: a reason (or a
                            // security policy) may have come while the
                            // finger was down.
                            var why = reason(s2);
                            if (why) {
                                end();
                                mine.emit(fail("PASSCODE_REQUIRED", "Enter the passcode", { passcodeRequired: why }));
                                return;
                            }
                            var id = f ? f.id : "";
                            // The finger is done: the reader stops, but the
                            // request stays registered until the policy check
                            // answers, so a lockdown or a cancel meanwhile
                            // still ends it, and the reasons are checked
                            // again then (Codex on #162: a lockdown during
                            // the check still gave a match).
                            mine.matched = true;
                            stopHandle(mine.handle);
                            mine.handle = null;
                            policyPending().then(function (pending) {
                                if (!isLive(mine)) return;
                                settleRequest(mine);
                                var s3 = load(), why2 = reason(s3);
                                if (why2 || pending) {
                                    mine.emit(fail("PASSCODE_REQUIRED", "Enter the passcode", { passcodeRequired: why2 || "policy" }));
                                    return;
                                }
                                s3.failures = 0;
                                save(s3);
                                mine.emit(ok({ event: "match", id: id }));
                            });
                            return;
                        }
                    }
                    if (ev.type === "nomatch") {
                        s2.failures = (s2.failures | 0) + 1;
                        var left = Math.max(0, MAX_FAILURES - s2.failures);
                        if (!left) {
                            s2.required = s2.required ? stronger(s2.required, "failures") : "failures";
                            end();
                        }
                        save(s2);
                        var r = ok({ event: "nomatch", failuresLeft: left });
                        if (!left) r.passcodeRequired = s2.required;
                        mine.emit(r);
                    } else if (ev.type === "retry") {
                        mine.emit(ok({ event: "retry", message: ev.message || "Try again" }));
                    } else if (ev.type === "failed") {
                        end();
                        mine.emit(fail("FAILED", ev.message || "The reader stopped"));
                    }
                });
                var first = ok({ event: "started", session: session, failuresLeft: st.failuresLeft });
                if (p.subscribe) first.subscribed = true;
                return first;
                });
            });
        },
        "phoenix/cancelVerify": function (p, sender) {
            if (!deps.isShell(sender)) return Promise.resolve(fail("DENIED", "Only the shell reads fingers"));
            cancelRequest("verify:" + String(p.session || "default"), fail("CANCELLED", "Cancelled"));
            return Promise.resolve(ok());
        },
        "phoenix/prompts": function (p, sender, emit) {
            if (!deps.isShell(sender)) return Promise.resolve(fail("DENIED", "Only the shell shows approvals"));
            if (p.subscribe && emit) {
                // The broker removes watchers by identity, so keep the
                // wrapper by its emit for unwatch; a resubscription with
                // the same emit replaces the one before it.
                var wrapper = function (prompt) { emit(ok({ subscribed: true, prompt: prompt })); };
                if (promptWatchers.has(emit)) broker.unwatch(promptWatchers.get(emit));
                promptWatchers.set(emit, wrapper);
                broker.watch(wrapper);
            }
            var r = ok({ prompt: broker.current() });
            if (p.subscribe) r.subscribed = true;
            return Promise.resolve(r);
        },
        "phoenix/answer": function (p, sender) {
            if (!deps.isShell(sender)) return Promise.resolve(fail("DENIED", "Only the shell answers approvals"));
            if (!broker.answer(String(p.token || ""), !!p.approved))
                return Promise.resolve(fail("NOT_FOUND", "No such approval"));
            return Promise.resolve(ok());
        },
        "phoenix/lockdown": function (p, sender) {
            if (!deps.isShell(sender) && !deps.isSystemManager(sender))
                return Promise.resolve(fail("DENIED", "Only the system asks for the passcode"));
            requirePasscode("lockdown");
            return Promise.resolve(ok());
        },
        "phoenix/passcode": function (p, sender) {
            if (!deps.isSystemManager(sender)) return Promise.resolve(fail("DENIED", "Only the device lock service tells of the passcode"));
            return passcodeEvent(p.event);
        }
    };

    function unwatch(emit) {
        statusWatchers = statusWatchers.filter(function (w) { return w !== emit; });
        if (promptWatchers.has(emit)) {
            broker.unwatch(promptWatchers.get(emit));
            promptWatchers.delete(emit);
        }
    }

    return {
        methods: methods,
        unwatch: unwatch,
        // The simulator's runtime and the tests: the same as the bus methods.
        passcodeEvent: passcodeEvent,
        requirePasscode: requirePasscode,
        status: status,
        notifyStatus: notifyStatus,
        broker: broker
    };
}

// Where approvals wait for the shell: one at a time, in turn (at most
// MAX_PROMPTS), one per app. ask() -> Promise<{approved} | {error}>.
// store (optional): {get() -> {queue: [...], answers: {token: bool}},
// set(obj), onChange(fn)}, for pages that share it (the simulator's).
function createPromptBroker(o) {
    var watchers = [];
    var local = { queue: [], answers: {} };
    var store = o.store || { get: function () { return local; }, set: function (v) { local = v; }, onChange: null };
    var waiting = {};   // token -> resolve, in this process
    var lastShown = "";

    function read() {
        var v = store.get() || {};
        return { queue: Array.isArray(v.queue) ? v.queue : [], answers: v.answers || {} };
    }
    function current() {
        var q = read().queue, now = o.now();
        var live = q.filter(function (x) { return x.expires > now; });
        return live.length ? { token: live[0].token, appId: live[0].appId, reason: live[0].reason, fingerprint: !!live[0].fingerprint } : null;
    }
    function changed() {
        var c = current(), text = JSON.stringify(c);
        if (text !== lastShown) {
            lastShown = text;
            watchers.slice().forEach(function (w) { w(c); });
        }
        // An answer for one of this process's.
        var v = read();
        Object.keys(waiting).forEach(function (t) {
            if (v.answers[t] !== undefined) {
                var a = v.answers[t];
                var fn = waiting[t];
                delete waiting[t];
                delete v.answers[t];
                store.set(v);
                fn(typeof a === "object" ? a : { approved: !!a });
            }
        });
    }
    if (store.onChange) store.onChange(changed);

    function settle(v, token, answer) {
        v.queue = v.queue.filter(function (x) { return x.token !== token; });
        v.answers[token] = answer;
        store.set(v);
    }

    return {
        ask: function (req) {
            var v = read(), now = o.now();
            v.queue = v.queue.filter(function (x) { return x.expires > now; });
            if (v.queue.some(function (x) { return x.appId === req.appId; }))
                return Promise.resolve({ error: "BUSY", errorText: "This app is already asking" });
            if (v.queue.length >= MAX_PROMPTS)
                return Promise.resolve({ error: "BUSY", errorText: "Too many approvals waiting" });
            var token = o.random();
            v.queue.push({ token: token, appId: req.appId, reason: req.reason, fingerprint: !!req.fingerprint, expires: now + PROMPT_MS });
            store.set(v);
            return new Promise(function (resolve) {
                waiting[token] = resolve;
                changed();
                // Unanswered (no shell): no.
                if (o.setTimeout) o.setTimeout(function () {
                    if (!waiting[token]) return;
                    var v2 = read();
                    settle(v2, token, { approved: false });
                    changed();
                }, PROMPT_MS);
            });
        },
        answer: function (token, approved) {
            var v = read();
            if (!v.queue.some(function (x) { return x.token === token; })) return false;
            settle(v, token, { approved: approved });
            changed();
            return true;
        },
        // An app's waiting approval, gone: it answers no.
        withdraw: function (appId) {
            var v = read(), mine = v.queue.filter(function (x) { return x.appId === appId; });
            if (!mine.length) return false;
            mine.forEach(function (x) { settle(read(), x.token, { approved: false }); });
            changed();
            return true;
        },
        current: current,
        watch: function (fn) { watchers.push(fn); },
        unwatch: function (fn) { watchers = watchers.filter(function (w) { return w !== fn; }); },
        changed: changed
    };
}

var api = {
    SERVICE: SERVICE, METHODS: METHODS, STREAMS: STREAMS, MAX_FINGERS: MAX_FINGERS, MAX_FAILURES: MAX_FAILURES,
    PASSCODE_INTERVAL_MS: PASSCODE_INTERVAL_MS, TOKEN_MS: TOKEN_MS, REASON_MAX: REASON_MAX, clampReason: clampReason,
    createBiometric: createBiometric, createPromptBroker: createPromptBroker, fallbackReason: fallbackReason, emptyState: emptyState
};
if (typeof module !== "undefined" && module.exports) module.exports = api;
