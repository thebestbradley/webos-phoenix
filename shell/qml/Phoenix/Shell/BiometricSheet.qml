// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The apps' approval (com.webosphoenix.biometric authenticate {reason}):
// a system sheet over everything, "Use fingerprint for <app>" with the
// app's reason, the reader waiting for a finger, and the passcode as the
// fallback (the lock screen's PIN pad or password field, UnlockPanel). The
// app hears only yes or no (Biometric.answer); no print and no passcode
// reach it.
//
// The passcode is asked for in place of a finger when the service says a
// finger does not count now (a restart, 48 hours, 5 failed fingers, a
// changed passcode, a lockdown: prompt.fingerprint false), when the user
// picks it, or once the fifth finger in a row fails. A wrong passcode here
// is a try like the lock screen's: com.palm.systemmanager counts it
// (Security::matchPasscode, Security.cpp:325-385). Shown only unlocked: an
// app asking while the device is locked waits for the unlock.

import QtQuick

Item {
    id: sheet

    property var biometric: null
    property var source: null
    property bool locked: false
    readonly property var prompt: biometric ? biometric.prompt : null
    readonly property bool shown: !!prompt && !locked
    // "finger": waiting for one; "passcode": the PIN pad or password field.
    property string mode: "finger"
    property string note: ""
    property string _lockMode: "pin"
    property int _pinLength: 0
    property string _token: ""

    readonly property string appTitle: {
        var id = prompt ? String(prompt.appId || "") : "";
        var info = id && source && typeof source.appInfo === "function" ? source.appInfo(id) : null;
        return info && info.title ? String(info.title) : id;
    }
    readonly property alias panel: panel

    visible: opacity > 0
    opacity: shown ? 1 : 0
    enabled: shown
    Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }

    onShownChanged: _start()
    onPromptChanged: if (!prompt || String(prompt.token) !== _token) _start()

    function _lunaSystem(method, params, cb) {
        if (!source || typeof source.lunaCall !== "function") {
            cb(null);
            return;
        }
        source.lunaCall("palm://com.palm.systemmanager/" + method, params, cb);
    }
    function _start() {
        if (biometric)
            biometric.cancelVerify("prompt");
        note = "";
        panel.shown = false;
        // (Not shown itself: its binding may not have followed prompt yet.)
        if (!prompt || locked) {
            _token = "";
            return;
        }
        _token = String(prompt.token);
        mode = "finger";
        var token = _token;
        _lunaSystem("getDeviceLockMode", {}, function (r) {
            if (sheet._token !== token)
                return;
            // A lock that could not be read is never "no passcode": the
            // passcode is still asked, its kind unknown, in a password's
            // field, which takes a PIN too (Codex on #162).
            var known = !!r && r.returnValue !== false && (r.lockMode === "pin" || r.lockMode === "password");
            sheet._lockMode = known && r.lockMode === "pin" ? "pin" : "password";
            sheet._pinLength = known && r.lockMode === "pin" && r.pinLength > 0 ? r.pinLength : 0;
            // The user may have picked the passcode (or the sheet gone to it)
            // while this was asked: no read behind its panel (Codex on #162).
            // Its panel set up before the lock mode was known: the right
            // one now (a password's field, not the PIN pad).
            if (sheet.mode !== "finger") {
                if (sheet.panel.isPINEntry !== (sheet._lockMode !== "password"))
                    sheet.usePasscode();
                return;
            }
            if (sheet.prompt.fingerprint)
                sheet.biometric.verify("prompt", "prompt", function (e) { sheet._event(token, e); });
            else
                sheet.usePasscode();
        });
    }
    function _event(token, r) {
        if (!shown || _token !== token || mode !== "finger")
            return;
        if (!r || r.returnValue === false) {
            // A finger does not count now: the passcode.
            usePasscode();
            return;
        }
        if (r.event === "match") {
            _answer(true);
        } else if (r.event === "nomatch") {
            if (r.failuresLeft === 0) {
                usePasscode();
                note = biometric.requiredText("failures", _lockMode);
                return;
            }
            note = qsTr("Not recognized. Try again");
            if (!Theme.reduceMotion)
                shakeCard.restart();
        } else if (r.event === "retry") {
            note = String(r.message || "");
        }
    }
    function usePasscode() {
        if (!shown)
            return;
        biometric.cancelVerify("prompt");
        mode = "passcode";
        note = "";
        var pin = _lockMode !== "password";
        panel.setupDialog(pin, qsTr("Approve for %1").arg(appTitle), pin ? qsTr("Enter PIN") : qsTr("Enter Password"), false, 0);
        panel.shown = true;
        panel.forceActiveFocus();
    }
    function cancel() { _answer(false); }
    function _answer(approved) {
        if (!_token)
            return;
        var t = _token;
        _token = "";
        biometric.cancelVerify("prompt");
        panel.shown = false;
        biometric.answer(t, approved);
    }
    function _submit(passcode, isPin) {
        var token = _token;
        _lunaSystem("matchDevicePasscode", { passCode: passcode }, function (r) {
            if (sheet._token !== token)
                return;
            if (r && r.returnValue !== false && r.succeeded) {
                sheet._answer(true);
                return;
            }
            var retries = r && r.retriesLeft > 0 ? r.retriesLeft : 0;
            panel.queueUpTitle(qsTr("Approve for %1").arg(sheet.appTitle), isPin ? qsTr("Enter PIN") : qsTr("Enter Password"));
            panel.setupDialog(isPin, isPin ? qsTr("PIN Incorrect") : qsTr("Password Incorrect"),
                              r && r.lockedOut ? qsTr("Try again in a moment") : retries > 0 && retries < 3 ? qsTr("%1 Tries Remaining").arg(retries) : qsTr("Try Again"),
                              false, 0);
            panel.shake();
        });
    }

    // Everything under it waits.
    MouseArea { anchors.fill: parent }
    Rectangle {
        anchors.fill: parent
        color: "#b0000000"
    }

    Rectangle {
        id: card
        objectName: "biometricSheetCard"
        visible: sheet.mode === "finger"
        width: Math.min(sheet.width - Theme.px(32), Theme.px(300))
        height: column.implicitHeight + Theme.px(32)
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.horizontalCenterOffset: shakeOffset
        anchors.verticalCenter: parent.verticalCenter
        property real shakeOffset: 0
        radius: Theme.px(12)
        color: "#f0222222"
        border.color: "#40ffffff"

        SequentialAnimation {
            id: shakeCard
            NumberAnimation { target: card; property: "shakeOffset"; to: -Theme.px(10); duration: 50 }
            NumberAnimation { target: card; property: "shakeOffset"; to: Theme.px(10); duration: 80 }
            NumberAnimation { target: card; property: "shakeOffset"; to: -Theme.px(6); duration: 70 }
            NumberAnimation { target: card; property: "shakeOffset"; to: 0; duration: 50 }
        }

        Column {
            id: column
            anchors.top: parent.top
            anchors.topMargin: Theme.px(16)
            anchors.horizontalCenter: parent.horizontalCenter
            width: parent.width - Theme.px(32)
            spacing: Theme.px(10)

            Text {
                objectName: "biometricSheetTitle"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
                text: qsTr("Use fingerprint for %1").arg(sheet.appTitle)
                color: Theme.text
                font.family: Theme.fontFamily
                font.pixelSize: Theme.px(18)
                font.bold: true
            }
            Text {
                objectName: "biometricSheetReason"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
                text: sheet.prompt ? String(sheet.prompt.reason || "") : ""
                color: "#d0d0d0"
                font.family: Theme.fontFamily
                font.pixelSize: Theme.px(15)
            }
            FingerprintGlyph {
                anchors.horizontalCenter: parent.horizontalCenter
                width: Theme.px(56)
                height: Theme.px(56)
                color: sheet.note !== "" && sheet.note.indexOf(qsTr("Not recognized")) === 0 ? "#ff6b5e" : "#7fc8ff"
            }
            Text {
                objectName: "biometricSheetNote"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
                text: sheet.note !== "" ? sheet.note : qsTr("Touch the fingerprint sensor")
                color: Theme.text
                font.family: Theme.fontFamily
                font.pixelSize: Theme.px(14)
            }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: Theme.px(10)
                ActionButton {
                    objectName: "biometricUsePasscode"
                    width: (column.width - Theme.px(10)) / 2
                    height: Theme.px(44)
                    caption: sheet._lockMode === "password" ? qsTr("Use Password") : qsTr("Use PIN")
                    onAction: sheet.usePasscode()
                }
                ActionButton {
                    objectName: "biometricCancel"
                    width: (column.width - Theme.px(10)) / 2
                    height: Theme.px(44)
                    caption: qsTr("Cancel")
                    onAction: sheet.cancel()
                }
            }
        }
    }

    // The reason above the passcode's panel.
    Text {
        visible: sheet.mode === "passcode" && panel.shown
        anchors.bottom: panel.top
        anchors.bottomMargin: Theme.px(8)
        anchors.horizontalCenter: parent.horizontalCenter
        width: Math.min(sheet.width - Theme.px(32), Theme.px(300))
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: (sheet.note !== "" ? sheet.note + "\n" : "") + (sheet.prompt ? String(sheet.prompt.reason || "") : "")
        color: Theme.text
        font.family: Theme.fontFamily
        font.pixelSize: Theme.px(14)
    }

    UnlockPanel {
        id: panel
        objectName: "biometricPasscodePanel"
        property bool shown: false
        x: Theme.centred(sheet.width, width)
        y: Theme.centred(sheet.height, height)
        opacity: shown ? 1 : 0
        visible: shown || opacity > 0
        enabled: shown
        autoSubmitLength: sheet._lockMode === "pin" ? sheet._pinLength : 0
        onShownChanged: {
            if (shown)
                forceActiveFocus();
            else
                clear();
        }
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        onEntryCanceled: sheet.cancel()
        onPasswordSubmitted: (password, isPIN) => sheet._submit(password, isPIN)
    }
}
