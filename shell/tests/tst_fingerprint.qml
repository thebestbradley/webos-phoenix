// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Fingerprint (docs/CLICKS-COMMUNICATOR.md, 3): the fingerprint service's
// own rules (services/biometric/biometric.js, imported here as the device
// and the simulator run it) under the shell's lock screen and approval
// sheet, over a fake reader:
//   - the passcode in place of a finger after a restart, after 48 hours,
//     after 5 failed fingers, once the passcode changed, and in a lockdown;
//     the passcode clears each; failed fingers never cost the passcode's tries
//   - a finger unlocks from the lock screen (and with the PIN pad up)
//   - enrolling: the passcode first, the touches with a lift between, the
//     name, at most 5, none once the passcode is turned off
//   - the approval sheet: a finger approves, Cancel refuses, the passcode
//     approves in its place, and the app hears only yes or no
//   - the sheet is modal: it has the keyboard (and gives it back), Back
//     and Esc cancel, the gestures wait, a password is typed on the
//     virtual keyboard above it (or a hardware keyboard), it waits out a
//     lock, turns with the UI, and two approvals in a row each work
// Run: qmltestrunner -import qml -input tests

import QtQuick
import QtTest
import Phoenix.Shell
import Phoenix.Sim
import "../../services/biometric/biometric.js" as Bio

Item {
    id: root
    width: 320
    height: 480

    // The device: its clock and its boot.
    QtObject {
        id: device
        property real now: 1800000000000
        property string boot: "boot-1"
    }

    // A reader: its prints are its own (the service keeps only their refs).
    QtObject {
        id: reader
        property var active: null
        property var templates: []
        property int next: 1
        property bool available: true
        function info() {
            return Promise.resolve(available ? { available: true, sensor: "spacebar", stages: 3 }
                                             : { available: false, sensor: "", reason: "No fingerprint reader" });
        }
        function arm(mode, onEvent) {
            var mine = { mode: mode, onEvent: onEvent, down: false, done: 0 };
            active = mine;
            return { cancel: function () { if (reader.active === mine) reader.active = null; } };
        }
        function enroll(onEvent) { return arm("enroll", onEvent); }
        function verify(onEvent) { return arm("verify", onEvent); }
        function remove(ref) {
            templates = templates.filter(function (t) { return t !== ref; });
            return Promise.resolve();
        }
        // A finger on it: true when someone was reading it.
        function touch(kind) {
            var a = active;
            if (!a)
                return false;
            if (a.mode === "enroll") {
                if (a.down) {
                    a.onEvent({ type: "retry", message: "Lift your finger, then touch again" });
                    return true;
                }
                a.down = true;
                a.done++;
                if (a.done < 3) {
                    a.onEvent({ type: "progress", done: a.done, needed: 3 });
                } else {
                    var ref = "t" + next++;
                    templates = templates.concat([ref]);
                    active = null;
                    a.onEvent({ type: "done", ref: ref });
                }
                return true;
            }
            if (a.down)
                return true;
            a.down = true;
            if (kind === "enrolled" && templates.length)
                a.onEvent({ type: "match", ref: templates[0] });
            else
                a.onEvent({ type: "nomatch" });
            return true;
        }
        function lift() { if (active) active.down = false; }
    }

    // The device lock service: its PIN and the tries it counts.
    QtObject {
        id: lockService
        property string lockMode: "pin"
        property string passcode: "2580"
        property int failures: 0
        property int matches: 0
    }

    property var saved: null
    property int tokens: 0
    property var core: Bio.createBiometric({
        state: { load: function () { return root.saved ? JSON.parse(root.saved) : null; },
                 save: function (o) { root.saved = JSON.stringify(o); } },
        reader: reader,
        passcode: {
            verify: function (p) { return Promise.resolve(source.match(p)); },
            lockMode: function () { return Promise.resolve(lockService.lockMode); }
        },
        now: function () { return device.now; },
        bootId: function () { return device.boot; },
        random: function () { return "token-" + (++root.tokens); },
        isShell: function (s) { return s === "com.palm.systemui"; },
        isSystemManager: function (s) { return s === "com.palm.systemmanager"; },
        appOf: function (s) { return s; }
    })

    // The window source the shell's parts call: the fingerprint service as
    // the shell (its sender), the device lock service, the apps' titles.
    QtObject {
        id: source
        // getDeviceLockMode answers only when let go (releaseLockMode).
        property bool holdLockMode: false
        // The shell's getDeviceLockMode answers with an error.
        property bool failLockMode: false
        // The device lock service: a security policy waits for a new passcode
        // (the fingerprint service, a step behind, does not know yet).
        property bool policyPending: false
        property var held: []
        function releaseLockMode() {
            holdLockMode = false;
            var h = held;
            held = [];
            h.forEach(function (f) { f(); });
        }
        function match(p) {
            var good = p === lockService.passcode;
            if (good) {
                lockService.matches++;
                root.core.passcodeEvent("matched");
            } else {
                lockService.failures++;
            }
            return good;
        }
        function appInfo(id) {
            return id === "org.webosphoenix.passwords" ? { title: "Passwords" } : null;
        }
        function _route(uri, params, cb, subscribe) {
            var m = /^(?:luna|palm):\/\/com\.webosphoenix\.biometric\/(.+)$/.exec(uri);
            if (m) {
                root.core.methods[m[1]](params || {}, "com.palm.systemui", subscribe ? cb : null).then(cb);
                return;
            }
            if (/getDeviceLockMode$/.test(uri) && failLockMode) {
                cb({ returnValue: false, errorText: "busy" });
                return;
            }
            if (/getDeviceLockMode$/.test(uri) && holdLockMode) {
                held.push(function () { source._route(uri, params, cb, subscribe); });
                return;
            }
            if (/getSecurityPolicy$/.test(uri)) {
                cb(policyPending ? { returnValue: true, policy: { password: { enabled: true, minLength: 6, maxRetries: 0, alphaNumeric: false },
                                                                  inactivityInSeconds: 0, id: "p1", status: { enforced: false, retriesLeft: 0 } } }
                                 : { returnValue: false });
                return;
            }
            if (/getDeviceLockMode$/.test(uri)) {
                var r = { returnValue: true, lockMode: lockService.lockMode, policyState: policyPending ? "pending" : "none", retriesLeft: 0 };
                if (lockService.lockMode === "pin")
                    r.pinLength = lockService.passcode.length;
                cb(r);
            } else if (/matchDevicePasscode$/.test(uri)) {
                cb(match(params.passCode) ? { returnValue: true, succeeded: true }
                                          : { returnValue: true, succeeded: false, lockedOut: false, retriesLeft: 0 });
            } else {
                cb({ returnValue: false });
            }
        }
        function lunaCall(uri, params, cb) { _route(uri, params, cb, false); }
        // Open subscriptions by method, as a window source keeps them; a
        // handle's cancel ends one as the bus does (the service hears it).
        property var open: ({})
        property int _subId: 0
        function openCount(method) {
            return Object.keys(open).filter(function (k) { return open[k].method === method; }).length;
        }
        function lunaSubscribe(uri, params, cb) {
            var id = ++_subId;
            var method = uri.replace(/^.*\/com\.webosphoenix\.biometric\//, "");
            var live = true;
            var o = open;
            o[id] = { method: method };
            open = o;
            var emit = function (r) { if (live) cb(r); };
            _route(uri, params, emit, true);
            return {
                cancel: function () {
                    if (!live)
                        return;
                    live = false;
                    var t = source.open;
                    delete t[id];
                    source.open = t;
                    root.core.unwatch(emit);
                    if (method === "phoenix/verify")
                        root.core.methods["phoenix/cancelVerify"]({ session: params.session }, "com.palm.systemui");
                }
            };
        }
    }

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "phone"
        source: SimWindowSource { id: windows }
        system: SimSystemStatus { id: status }
    }

    // An app's field under the approval sheet (as a card's page would be).
    TextInput {
        id: appField
        x: 10
        y: 60
        width: 200
        height: 20
    }

    SignalSpy { id: unlocked; target: shell.lockScreen; signalName: "unlockRequested" }

    TestCase {
        name: "Fingerprint"
        when: windowShown

        readonly property var lock: shell.lockScreen
        readonly property var panel: shell.lockScreen.unlockPanel
        readonly property var bio: shell.biometric
        readonly property var sheet: shell.biometricSheet

        function settle() { wait(20); }
        function note() { return findChild(lock, "fingerprintNoteText"); }

        // A finger enrolled as Settings does it: the passcode's token,
        // three touches with a lift between.
        function enrollOne() {
            var token = null, done = null;
            root.core.methods.authorize({ passCode: lockService.passcode }).then(function (r) { token = r.token; });
            tryVerify(function () { return token !== null; });
            var stream = [];
            root.core.methods.enroll({ token: token, subscribe: true }, "settings", function (r) { stream.push(r); });
            tryVerify(function () { return reader.active && reader.active.mode === "enroll"; });
            for (var i = 0; i < 3; ++i) {
                reader.touch("enrolled");
                reader.lift();
            }
            tryVerify(function () { return stream.length && stream[stream.length - 1].stage === "done"; });
            return stream;
        }
        // Locked with the PIN entered since this boot: the finger is armed.
        function lockFresh() {
            shell.unlock();
            shell.lock();
            shell.display.turnOn();
            bio.refresh();
            settle();
            // The lock screen fades in (LockScreen's opacity Behavior), and
            // after the last test's unlock it may have faded all the way
            // out: until the fade's first frame its opacity is 0 and it,
            // and everything on it, is not visible. A fixed wait does not
            // promise that frame on a busy machine (macOS CI saw the note
            // hidden), so wait for the fade itself.
            tryCompare(lock, "opacity", 1);
        }

        function init() {
            lockService.lockMode = "pin";
            lockService.passcode = "2580";
            lockService.failures = 0;
            lockService.matches = 0;
            root.saved = null;
            reader.templates = [];
            reader.next = 1;
            reader.active = null;
            reader.available = true;
            source.holdLockMode = false;
            source.failLockMode = false;
            source.policyPending = false;
            source.held = [];
            device.now = 1800000000000;
            device.boot = "boot-1";
            lock.source = source;
            sheet.source = source;
            bio.source = source;
            bio.refresh();
            unlocked.clear();
        }
        function cleanup() {
            panel.shown = false;
            shell.unlock();
            shell.virtualKeyboard = false;
            status.hardwareKeyboard = false;
            if (status.deviceOrientation !== "up") {
                status.deviceOrientation = "up";
                tryCompare(shell, "uiOrientation", "up", 3000);
                tryVerify(function () { return !shell.rotator.rotating; }, 3000);
            }
            appField.text = "";
            appField.focus = false;
            // An approval a failed test left waiting would make every later
            // ask BUSY (one per app): refused here, so a failure stays its
            // own test's.
            // (Two in a row: each.)
            for (var i = 0; i < 3 && bio.prompt; ++i) {
                tryVerify(function () { return sheet.shown; });
                var t = bio.prompt.token;
                sheet.cancel();
                tryVerify(function () { return !bio.prompt || bio.prompt.token !== t; });
            }
            verify(!bio.prompt);
            settle();
        }

        // ---- The rules themselves ----------------------------------------------
        function test_fallbackRules() {
            var s = Bio.emptyState(), now = 1800000000000;
            compare(Bio.fallbackReason(s, now, "b1"), "restart", "never entered this boot");
            s.passcodeBoot = "b1";
            s.lastPasscodeAt = now;
            compare(Bio.fallbackReason(s, now, "b1"), null);
            compare(Bio.fallbackReason(s, now, "b2"), "restart", "a new boot");
            compare(Bio.fallbackReason(s, now + 48 * 3600 * 1000 - 1, "b1"), null, "just under 48 hours");
            compare(Bio.fallbackReason(s, now + 48 * 3600 * 1000, "b1"), "timeout", "48 hours");
            compare(Bio.fallbackReason(s, now - 1000, "b1"), "timeout", "the clock went back past it");
            s.required = "failures";
            compare(Bio.fallbackReason(s, now, "b1"), "failures");
        }

        // ---- The lock screen ------------------------------------------------------
        function test_fingerUnlocksTheLockScreen() {
            enrollOne();
            lockFresh();
            tryVerify(function () { return lock.fingerprintArmed; });
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; }, 1000, "the reader is read while locked");
            verify(!note().parent.visible, "nothing to say");
            reader.touch("enrolled");
            tryCompare(unlocked, "count", 1);
            verify(!shell.locked);
            compare(lockService.matches, 1, "only enrolling asked for the passcode");
            tryVerify(function () { return reader.active === null; }, 1000, "unlocked: no longer read");
            // With the PIN pad up too.
            reader.lift();
            shell.lock();
            lock.requestUnlock();
            tryVerify(function () { return lock.pinEntry; });
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            reader.touch("enrolled");
            tryCompare(unlocked, "count", 2);
            verify(!panel.shown);
        }

        // Codex on #163: a finger unlocked past a pending security policy.
        // As the passcode path (LockWindow::tryUnlock, LockWindow.cpp:1257-
        // 1287): the new-passcode dialog, no unlock.
        function test_aPendingPolicyStopsAFinger() {
            enrollOne();
            lockFresh();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            source.policyPending = true;
            reader.touch("enrolled");
            tryCompare(lock, "dialogState", "newPin");
            compare(unlocked.count, 0, "not unlocked");
            verify(shell.locked);
            lock._dialogButton(3);
            source.policyPending = false;
        }

        // Codex on #162 (1957cd4c): a lockdown after the match, while the
        // lock screen still waited for the device lock's answer, unlocked
        // all the same when the answer came.
        function test_aLockdownWhileTheMatchWaitsStopsTheUnlock() {
            enrollOne();
            lockFresh();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            source.holdLockMode = true;
            reader.touch("enrolled");
            tryVerify(function () { return source.held.length > 0; });
            shell.fingerprintLockdown();
            tryCompare(bio, "passcodeRequired", "lockdown");
            source.releaseLockMode();
            wait(50);
            compare(unlocked.count, 0, "not unlocked");
            verify(shell.locked);
            tryVerify(function () { return lock.pinEntry; }, 2000, "the passcode is asked for instead");
            source.match("2580");
            tryCompare(bio, "passcodeRequired", "");
        }

        // Codex on #163: every read kept its subscription open. After lock
        // and unlock cycles, failures, approvals and a cancelled sheet, no
        // read's subscription is left; the status and prompts ones stay one each.
        function test_noSubscriptionLeftBehind() {
            enrollOne();
            for (var i = 0; i < 3; ++i) {
                lockFresh();
                tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
                reader.touch("unknown");
                reader.lift();
                reader.touch("enrolled");
                reader.lift();
                tryVerify(function () { return !shell.locked; });
            }
            shell.lock();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            shell.unlock();
            for (var j = 0; j < 2; ++j) {
                var a = ask("Copy the password");
                tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
                reader.touch("enrolled");
                reader.lift();
                tryVerify(function () { return a.answer !== null; });
            }
            var c = ask("Copy the password");
            sheetUp();
            mouseClick(findChild(sheet, "biometricCancel"));
            tryVerify(function () { return c.answer !== null; });
            settle();
            compare(source.openCount("phoenix/verify"), 0, "no read left open");
            compare(bio.openSubscriptions(), 2, "the status and the prompts");
        }

        function test_afterARestartThePasscode() {
            enrollOne();
            device.boot = "boot-2";
            lockFresh();
            tryCompare(bio, "passcodeRequired", "restart");
            verify(!lock.fingerprintArmed);
            compare(reader.active, null, "the reader is not read");
            tryCompare(note(), "text", "PIN required after restart");
            verify(note().parent.visible);
            verify(!reader.touch("enrolled"), "a finger does nothing");
            verify(shell.locked);
            // The PIN, then the finger again.
            lock.requestUnlock();
            tryVerify(function () { return lock.pinEntry; });
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryCompare(unlocked, "count", 1);
            tryCompare(bio, "passcodeRequired", "");
            lockFresh();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            reader.touch("enrolled");
            tryCompare(unlocked, "count", 2);
        }

        function test_after48HoursThePasscode() {
            enrollOne();
            device.now += 48 * 3600 * 1000;
            lockFresh();
            tryCompare(bio, "passcodeRequired", "timeout");
            tryCompare(note(), "text", "PIN required: not entered for 48 hours");
            compare(reader.active, null);
        }

        function test_fiveFailedFingersThePasscode() {
            enrollOne();
            lockFresh();
            for (var i = 1; i <= 4; ++i) {
                tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
                reader.touch("unknown");
                reader.lift();
                tryCompare(note(), "text", "Not recognized. Try again");
                tryVerify(function () { return bio.status.failuresLeft === 5 - i; }, 2000, "failuresLeft " + (5 - i));
                verify(shell.locked);
            }
            compare(lockService.failures, 0, "a finger is no passcode try (no wipe count)");
            reader.touch("unknown");
            tryCompare(bio, "passcodeRequired", "failures");
            tryCompare(note(), "text", "Too many tries. Enter your PIN");
            compare(reader.active, null, "no more fingers");
            verify(!reader.touch("enrolled"));
            verify(shell.locked);
            compare(lockService.failures, 0);
            // The passcode clears it, and the count.
            lock.requestUnlock();
            tryVerify(function () { return lock.pinEntry; });
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryCompare(unlocked, "count", 1);
            tryCompare(bio, "passcodeRequired", "");
            compare(bio.status.failuresLeft, 5);
        }

        // A match resets the count: five in a row, not five in all.
        function test_aMatchResetsTheCount() {
            enrollOne();
            lockFresh();
            for (var i = 0; i < 3; ++i) {
                tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
                reader.touch("unknown");
                reader.lift();
            }
            tryVerify(function () { return bio.status.failuresLeft === 2; }, 2000, "failuresLeft " + (2));
            reader.touch("enrolled");
            tryCompare(unlocked, "count", 1);
            tryVerify(function () { return bio.status.failuresLeft === 5; }, 2000, "failuresLeft " + (5));
        }

        function test_aChangedPasscodeAndLockdown() {
            enrollOne();
            root.core.passcodeEvent("changed");
            lockFresh();
            tryCompare(bio, "passcodeRequired", "changed");
            tryCompare(note(), "text", "Enter your new PIN once to use fingerprint");
            compare(reader.active, null);
            source.match("2580");
            tryCompare(bio, "passcodeRequired", "");
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            // The kill switch's lockdown: one call, the passcode until entered;
            // it stays the reason over a weaker one.
            shell.fingerprintLockdown();
            tryCompare(bio, "passcodeRequired", "lockdown");
            tryCompare(note(), "text", "Fingerprint is off until you enter your PIN");
            compare(reader.active, null, "the read in progress ended");
            root.core.passcodeEvent("changed");
            tryCompare(bio, "passcodeRequired", "lockdown");
            source.match("2580");
            tryCompare(bio, "passcodeRequired", "");
        }

        function test_unlockWithFingerprintOff() {
            enrollOne();
            root.core.methods.setUnlockEnabled({ enabled: false });
            lockFresh();
            tryVerify(function () { return bio.status.unlockEnabled === false; }, 2000, "unlockEnabled " + (false));
            verify(!lock.fingerprintArmed);
            compare(reader.active, null);
            verify(!note().parent.visible, "nothing to say: the user turned it off");
        }

        // ---- Enrolling --------------------------------------------------------------
        function test_enrolFlow() {
            var r = null;
            lockService.lockMode = "none";
            root.core.methods.authorize({ passCode: "" }).then(function (x) { r = x; });
            tryVerify(function () { return r !== null; });
            compare(r.errorCode, "NO_PASSCODE", "a passcode first");
            lockService.lockMode = "pin";
            r = null;
            root.core.methods.authorize({ passCode: "1111" }).then(function (x) { r = x; });
            tryVerify(function () { return r !== null; });
            compare(r.errorCode, "WRONG_PASSCODE");
            compare(lockService.failures, 1, "a wrong passcode here is a passcode try");
            r = null;
            root.core.methods.enroll({ token: "made-up" }, "settings", null).then(function (x) { r = x; });
            tryVerify(function () { return r !== null; });
            compare(r.errorCode, "NOT_AUTHORIZED");

            var token = null;
            root.core.methods.authorize({ passCode: "2580" }).then(function (x) { token = x.token; });
            tryVerify(function () { return token !== null; });
            var stream = [];
            r = null;
            root.core.methods.enroll({ token: token, subscribe: true }, "settings", function (x) { stream.push(x); }).then(function (x) { r = x; });
            tryVerify(function () { return r !== null; });
            compare(r.stage, "started");
            compare(r.needed, 3);
            reader.touch("unknown");
            reader.touch("unknown");
            reader.lift();
            reader.touch("unknown");
            reader.lift();
            reader.touch("unknown");
            tryVerify(function () { return stream.length === 4; });
            compare(stream[0].stage, "progress");
            compare(stream[0].done, 1);
            compare(stream[1].stage, "retry", "touched again without lifting");
            compare(stream[1].message, "Lift your finger, then touch again");
            compare(stream[2].done, 2);
            compare(stream[3].stage, "done");
            compare(stream[3].finger.name, "Finger 1");
            var st = JSON.parse(root.saved);
            compare(st.fingers.length, 1);
            compare(st.fingers[0].ref, "t1", "the reader's handle, not a print");
            // Named, renamed, four more, and no sixth.
            root.core.methods.rename({ id: stream[3].finger.id, name: "  Right thumb\n" });
            tryVerify(function () { return bio.status.fingers.length > 0 && bio.status.fingers[0].name === "Right thumb"; });
            for (var i = 0; i < 4; ++i)
                enrollOne();
            tryVerify(function () { return bio.status.fingers.length === 5; });
            compare(bio.status.fingers[1].name, "Finger 1", "the lowest name free");
            r = null;
            root.core.methods.authorize({ passCode: "2580" }).then(function (x) { token = x.token; });
            tryVerify(function () { return token !== null; });
            root.core.methods.enroll({ token: token }, "settings", null).then(function (x) { r = x; });
            tryVerify(function () { return r !== null; });
            compare(r.errorCode, "FULL");
            // The passcode turned off: no fingers, on the reader either.
            root.core.passcodeEvent("removed");
            tryVerify(function () { return bio.status.fingers.length === 0; });
            compare(reader.templates.length, 0);
        }

        // ---- The approval sheet --------------------------------------------------------
        // The sheet up and taking taps. It fades in (its opacity Behavior)
        // and is not visible, so a tap goes past it, until the fade's first
        // frame: `shown` alone does not promise that frame (macOS CI's
        // click on Cancel was lost and the approval never answered).
        function sheetUp() {
            tryVerify(function () { return sheet.shown; });
            tryCompare(sheet, "opacity", 1);
        }
        function ask(reason, appId) {
            var out = { answer: null };
            root.core.methods.authenticate({ reason: reason }, appId || "org.webosphoenix.passwords").then(function (r) { out.answer = r; });
            return out;
        }
        function test_sheetApprovesWithAFinger() {
            enrollOne();
            shell.unlock();
            var a = ask("Show the password for Bank");
            tryVerify(function () { return sheet.shown; });
            compare(findChild(sheet, "biometricSheetTitle").text, "Use fingerprint for Passwords");
            compare(findChild(sheet, "biometricSheetReason").text, "Show the password for Bank");
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            reader.touch("unknown");
            reader.lift();
            tryCompare(findChild(sheet, "biometricSheetNote"), "text", "Not recognized. Try again");
            compare(a.answer, null);
            reader.touch("enrolled");
            tryVerify(function () { return a.answer !== null; });
            compare(JSON.stringify(a.answer), JSON.stringify({ returnValue: true, approved: true }), "yes, and nothing else");
            tryVerify(function () { return !sheet.shown; });
            compare(reader.active, null);
        }
        function test_sheetCancelRefuses() {
            enrollOne();
            shell.unlock();
            var a = ask("Copy the password");
            sheetUp();
            mouseClick(findChild(sheet, "biometricCancel"));
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, false);
            verify(!sheet.shown);
        }
        function test_sheetPasscodeInPlaceOfAFinger() {
            enrollOne();
            shell.unlock();
            var a = ask("Copy the password");
            sheetUp();
            mouseClick(findChild(sheet, "biometricUsePasscode"));
            tryVerify(function () { return sheet.panel.shown; });
            compare(reader.active, null, "the reader no longer read");
            "1111".split("").forEach(function (d) { keyClick(d); });
            tryCompare(sheet.panel, "title", "PIN Incorrect");
            compare(a.answer, null);
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        // Codex on #162: Use PIN while the sheet still asked the lock mode;
        // the answer then started the reader behind the passcode panel.
        function test_sheetUsePinBeforeItsReadStarts() {
            enrollOne();
            shell.unlock();
            source.holdLockMode = true;
            var a = ask("Copy the password");
            tryVerify(function () { return sheet.shown; });
            tryVerify(function () { return source.held.length > 0; });
            sheet.usePasscode();
            verify(sheet.panel.shown);
            source.releaseLockMode();
            settle();
            compare(sheet.mode, "passcode");
            compare(reader.active, null, "no read behind the passcode panel");
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        // Codex on #162: a lock mode the sheet could not read is not "no
        // passcode": it asks for one, in a password's field (the kind is
        // not known), and the right one approves.
        function test_sheetLockModeUnreadable() {
            enrollOne();
            shell.unlock();
            source.failLockMode = true;
            var a = ask("Copy the password");
            tryVerify(function () { return sheet.shown; });
            settle();
            sheet.usePasscode();
            verify(sheet.panel.shown);
            verify(!sheet.panel.isPINEntry, "a password's field");
            "2580".split("").forEach(function (d) { keyClick(d); });
            keyClick(Qt.Key_Return);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        function test_sheetAsksThePasscodeWhenAFingerDoesNotCount() {
            enrollOne();
            device.boot = "boot-2";
            shell.unlock();
            var a = ask("Copy the password");
            tryVerify(function () { return sheet.shown; });
            tryVerify(function () { return sheet.panel.shown; }, 1000, "after a restart: the passcode at once");
            compare(sheet.mode, "passcode");
            compare(reader.active, null);
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        function test_sheetWaitsForTheUnlock() {
            enrollOne();
            lockFresh();
            var a = ask("Copy the password");
            settle();
            verify(!sheet.shown, "not over the lock screen");
            reader.touch("enrolled");
            tryCompare(unlocked, "count", 1);
            tryVerify(function () { return sheet.shown; });
            reader.lift();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            reader.touch("enrolled");
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        // ---- The sheet is modal: the keyboard, Back, the IME, the lock ---------------

        // Codex on #163: in fingerprint mode the app underneath kept the
        // keyboard; typing and Enter reached the field the sheet hid.
        function test_sheetTakesTheKeyboard() {
            enrollOne();
            shell.unlock();
            appField.forceActiveFocus();
            verify(appField.activeFocus);
            var a = ask("Copy the password");
            sheetUp();
            tryVerify(function () { return reader.active && reader.active.mode === "verify"; });
            verify(!appField.activeFocus, "the app's field lost the keyboard");
            keyClick("x");
            keyClick(Qt.Key_Return);
            compare(appField.text, "", "nothing typed into the app under the sheet");
            compare(a.answer, null);
            // Esc cancels, as on the lock screen's panel.
            keyClick(Qt.Key_Escape);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, false);
            tryVerify(function () { return !sheet.shown; });
            tryVerify(function () { return appField.activeFocus; }, 1000, "the field has the keyboard back");
            keyClick("y");
            compare(appField.text, "y");
        }
        // Its two buttons with the keyboard: Tab rings Use PIN, then
        // Cancel; Enter presses the ringed one.
        function test_sheetButtonsWithTheKeyboard() {
            enrollOne();
            shell.unlock();
            var a = ask("Copy the password");
            sheetUp();
            tryVerify(function () { return sheet.hasKeys(); });
            keyClick(Qt.Key_Tab);
            verify(findChild(sheet, "biometricUsePasscode").keyFocused);
            keyClick(Qt.Key_Tab);
            verify(findChild(sheet, "biometricCancel").keyFocused);
            verify(!findChild(sheet, "biometricUsePasscode").keyFocused);
            keyClick(Qt.Key_Tab);
            keyClick(Qt.Key_Return);
            tryVerify(function () { return sheet.panel.shown; }, 1000, "Use PIN");
            keyClick(Qt.Key_Escape);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, false);
        }
        // Back (the gesture, or the Back key) cancels, in either mode, and
        // nothing under the sheet hears it.
        function test_sheetBackCancels() {
            enrollOne();
            shell.unlock();
            var a = ask("Copy the password");
            sheetUp();
            shell.gestureBack();
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, false);
            var b = ask("Copy the password");
            sheetUp();
            mouseClick(findChild(sheet, "biometricUsePasscode"));
            tryVerify(function () { return sheet.panel.shown; });
            keyClick(Qt.Key_Back);
            tryVerify(function () { return b.answer !== null; });
            compare(b.answer.approved, false);
        }
        // The swipe up, a tap on the gesture bar and Just Type's key wait
        // too: no card view or launcher under the sheet.
        function test_sheetGesturesWait() {
            enrollOne();
            shell.unlock();
            var a = ask("Copy the password");
            sheetUp();
            var launcherOpen = shell.launcherOpen;
            shell.gestureUp();
            shell.gestureTap();
            shell.searchKey();
            settle();
            compare(shell.launcherOpen, launcherOpen);
            compare(shell.justTypeOpen, false);
            verify(sheet.shown);
            compare(a.answer, null);
            sheet.cancel();
            tryVerify(function () { return a.answer !== null; });
        }
        // Codex on #163: the password fallback typed only on the shell's
        // virtual keyboard, which neither took the panel for its client nor
        // stood above the sheet: on a touchscreen alone it could not be done.
        function test_sheetPasswordOnTheVirtualKeyboard() {
            lockService.lockMode = "password";
            lockService.passcode = "abcd";
            enrollOne();
            shell.unlock();
            shell.virtualKeyboard = true;
            appField.forceActiveFocus();
            tryCompare(shell, "keyboardOpen", true, 2000);
            var a = ask("Copy the password");
            sheetUp();
            mouseClick(findChild(sheet, "biometricUsePasscode"));
            tryVerify(function () { return sheet.panel.shown && !sheet.panel.isPINEntry; });
            tryVerify(function () { return shell.imeClient !== null && shell.imeClient.item === sheet.panel; }, 2000,
                      "the panel is the keyboard's client");
            tryCompare(shell, "keyboardOpen", true, 2000);
            var kb = shell.keyboard;
            tryVerify(function () { return kb.visible && kb.keyRect("a") !== null; }, 2000);
            tryCompare(shell.notifications, "negativeSpace", kb.keyboardHeight, 2000);
            // The keyboard is drawn over the sheet's blocker, and its keys take the taps.
            var r = kb.keyRect("a");
            var p = kb.mapToItem(root, r.x + r.width / 2, r.y + r.height / 2);
            verify(p.y < root.height, "on screen");
            ["a", "b", "c", "d"].forEach(function (k) {
                var q = kb.keyRect(k);
                mouseClick(kb, q.x + q.width / 2, q.y + q.height / 2);
                wait(20);
            });
            compare(sheet.panel.enteredText, "abcd");
            compare(appField.text, "", "not the app's field");
            var e = kb.keyRect("Enter");
            mouseClick(kb, e.x + e.width / 2, e.y + e.height / 2);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
            tryVerify(function () { return appField.activeFocus; }, 1000);
            tryVerify(function () { return shell.imeClient !== null && shell.imeClient.item === appField; }, 2000,
                      "the app's field has the keyboard back");
        }
        // A hardware keyboard attached while the password is asked: the
        // virtual keyboard goes and the keys type into the panel; detached,
        // it is back.
        function test_sheetHardwareKeyboardComesAndGoes() {
            lockService.lockMode = "password";
            lockService.passcode = "abcd";
            enrollOne();
            shell.unlock();
            shell.virtualKeyboard = true;
            var a = ask("Copy the password");
            sheetUp();
            sheet.usePasscode();
            tryCompare(shell, "keyboardOpen", true, 2000);
            status.hardwareKeyboard = true;
            tryCompare(shell, "keyboardOpen", false, 2000);
            verify(shell.imeClient !== null && shell.imeClient.item === sheet.panel);
            keyClick("a");
            keyClick("b");
            compare(sheet.panel.enteredText, "ab");
            status.hardwareKeyboard = false;
            tryCompare(shell, "keyboardOpen", true, 2000);
            keyClick("c");
            keyClick("d");
            keyClick(Qt.Key_Return);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
        }
        // The screen locks while the sheet is up: the lock screen takes the
        // keyboard; unlocked, the sheet has it again (not the app), and
        // the app's field gets it back once it is answered.
        function test_sheetLockWhileShown() {
            enrollOne();
            shell.unlock();
            appField.forceActiveFocus();
            var a = ask("Copy the password");
            sheetUp();
            shell.lock();
            tryVerify(function () { return !sheet.shown; });
            verify(!appField.activeFocus);
            shell.unlock();
            sheetUp();
            verify(!appField.activeFocus, "the sheet, not the app, has the keyboard");
            keyClick("x");
            compare(appField.text, "");
            keyClick(Qt.Key_Escape);
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, false);
            tryVerify(function () { return appField.activeFocus; }, 1000);
        }
        // Turned on its side, the sheet turns with the UI and fills it.
        function test_sheetTurnsWithTheUi() {
            enrollOne();
            shell.unlock();
            status.deviceOrientation = "right";
            tryCompare(shell, "uiOrientation", "right", 3000);
            tryVerify(function () { return !shell.rotator.rotating; }, 3000);
            var a = ask("Copy the password");
            sheetUp();
            var ui = shell.uiRoot;
            compare(sheet.width, ui.width);
            compare(sheet.height, ui.height);
            var o = sheet.mapToItem(ui, 0, 0);
            compare(o.x, 0);
            compare(o.y, 0);
            sheet.cancel();
            tryVerify(function () { return a.answer !== null; });
        }
        // Two approvals in a row (two apps): the second has the keyboard
        // too, its panel empty, and the field gets it back after both.
        function test_sheetTwoApprovalsInARow() {
            enrollOne();
            shell.unlock();
            appField.forceActiveFocus();
            var a = ask("Copy the password");
            var b = ask("Open the note", "org.webosphoenix.notes");
            sheetUp();
            mouseClick(findChild(sheet, "biometricUsePasscode"));
            tryVerify(function () { return sheet.panel.shown; });
            "1111".split("").forEach(function (d) { keyClick(d); });
            tryCompare(sheet.panel, "title", "PIN Incorrect");
            "2580".split("").forEach(function (d) { keyClick(d); });
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.approved, true);
            tryVerify(function () { return sheet.shown && String(sheet.prompt.appId) === "org.webosphoenix.notes"; });
            compare(sheet.mode, "finger");
            verify(!appField.activeFocus);
            keyClick("x");
            compare(appField.text, "");
            keyClick(Qt.Key_Escape);
            tryVerify(function () { return b.answer !== null; });
            compare(b.answer.approved, false);
            tryVerify(function () { return appField.activeFocus; }, 1000);
        }

        function test_noPasscodeNothingToApproveWith() {
            lockService.lockMode = "none";
            var a = ask("Copy the password");
            tryVerify(function () { return a.answer !== null; });
            compare(a.answer.errorCode, "NOT_AVAILABLE");
            verify(!sheet.shown);
        }
    }
}
