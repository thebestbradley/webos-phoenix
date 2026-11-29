// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The shell's side of com.webosphoenix.biometric (services/biometric): the
// reader's state for the lock screen (LockScreen.qml) and the apps'
// approvals for the sheet (BiometricSheet.qml). The service decides
// whether a finger counts (its fallback rules: a restart, 48 hours, 5
// failed fingers, a changed passcode, a lockdown); the shell only asks it
// to read one and shows what it says. No print ever reaches the shell:
// only "match" or "nomatch".
//
//   status   getStatus's last answer: {available, fingers, unlockEnabled,
//            canUnlock, passcodeRequired, failuresLeft, ...}
//   prompt   the approval waiting ({token, appId, reason, fingerprint}), or null
//   verify(session, purpose, onEvent): one read session ("unlock": the lock
//            screen, "prompt": the sheet); onEvent(reply) hears each answer
//   cancelVerify(session), answer(token, approved), lockdown()

import QtQuick

QtObject {
    id: bio

    property var source: null
    readonly property string service: "luna://com.webosphoenix.biometric/"
    property var status: ({ available: false, fingers: [], canUnlock: false, passcodeRequired: null, failuresLeft: 5 })
    property var prompt: null
    // The lock screen can take a finger now.
    readonly property bool canUnlock: !!status && status.canUnlock === true && !status.passcodeRequired
    // A finger is set up for unlocking, whether or not it counts right now.
    readonly property bool unlockSetUp: !!status && status.canUnlock === true
    readonly property string passcodeRequired: status && status.passcodeRequired ? String(status.passcodeRequired) : ""

    property bool _watching: false
    property var _sessions: ({})

    function _subscribe(method, params, cb) {
        if (!source || typeof source.lunaSubscribe !== "function")
            return false;
        source.lunaSubscribe(service + method, params, cb);
        return true;
    }
    function _call(method, params, cb) {
        if (!source || typeof source.lunaCall !== "function") {
            if (cb) cb(null);
            return;
        }
        source.lunaCall(service + method, params, cb || function () {});
    }
    // Both subscriptions, once the service's page answers (the simulator's
    // system UI page starts with the shell).
    function watch() {
        var started = _subscribe("getStatus", { subscribe: true }, function (r) {
            if (r && r.returnValue !== false && r.fingers) {
                bio.status = r;
                bio._watching = true;
            }
        });
        _subscribe("phoenix/prompts", { subscribe: true }, function (r) {
            if (r && r.returnValue !== false && r.prompt !== undefined)
                bio.prompt = r.prompt;
        });
        return started;
    }
    // The status again, now (the tests; a subscription keeps it otherwise).
    function refresh() {
        _call("getStatus", {}, function (r) {
            if (r && r.returnValue !== false && r.fingers)
                bio.status = r;
        });
    }
    onSourceChanged: {
        _watching = false;
        _retry.restart();
    }
    Component.onCompleted: _retry.start()
    property Timer _retry: Timer {
        interval: 2000
        repeat: true
        triggeredOnStart: true
        running: false
        onTriggered: {
            if (bio._watching || !bio.watch())
                stop();
        }
    }

    // A read: a subscription that ends with a match, the last failure, a
    // cancel or the passcode being needed. A newer session of the same name
    // replaces it (its answers are dropped).
    property int _generation: 0
    function verify(session, purpose, onEvent) {
        var gen = ++_generation;
        var s = _sessions;
        s[session] = gen;
        _sessions = s;
        var ok = _subscribe("phoenix/verify", { session: session, purpose: purpose, subscribe: true }, function (r) {
            if (bio._sessions[session] !== gen)
                return;
            if (!r || r.returnValue === false || r.event === "match" || (r.event === "nomatch" && r.failuresLeft === 0)) {
                var t = bio._sessions;
                delete t[session];
                bio._sessions = t;
            }
            onEvent(r);
        });
        if (!ok)
            onEvent(null);
    }
    function verifying(session) { return _sessions[session] !== undefined; }
    function cancelVerify(session) {
        if (_sessions[session] === undefined)
            return;
        var t = _sessions;
        delete t[session];
        _sessions = t;
        _call("phoenix/cancelVerify", { session: session });
    }
    function answer(token, approved) {
        _call("phoenix/answer", { token: token, approved: !!approved });
    }
    // The kill switch's lockdown (docs/CLICKS-COMMUNICATOR.md, 4): the
    // passcode, and no finger, until it is entered.
    function lockdown() {
        _call("phoenix/lockdown", {});
    }

    // What the lock screen says when the passcode is needed in place of a
    // finger; mode: "pin" or "password".
    function requiredText(reason, mode) {
        var pin = mode !== "password";
        switch (reason) {
        case "restart": return pin ? qsTr("PIN required after restart") : qsTr("Password required after restart");
        case "timeout": return pin ? qsTr("PIN required: not entered for 48 hours") : qsTr("Password required: not entered for 48 hours");
        case "failures": return pin ? qsTr("Too many tries. Enter your PIN") : qsTr("Too many tries. Enter your password");
        case "changed": return pin ? qsTr("Enter your new PIN once to use fingerprint") : qsTr("Enter your new password once to use fingerprint");
        case "lockdown": return pin ? qsTr("Fingerprint is off until you enter your PIN") : qsTr("Fingerprint is off until you enter your password");
        case "policy": return pin ? qsTr("Your security policy needs a new PIN") : qsTr("Your security policy needs a new password");
        }
        return "";
    }
}
