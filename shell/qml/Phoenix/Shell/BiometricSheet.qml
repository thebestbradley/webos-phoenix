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
//
// Modal, as the lock screen is: it has the keyboard while it shows (the
// shell gives it the focus, takeKeys, and what had it gets it back after;
// LockWindow ate every key, LockWindow::handleFilteredSceneEvent,
// LockWindow.cpp:1713-1718), Back and Esc cancel (the shell's gestureBack,
// as they cancel the lock screen's panel), and a password is typed on the
// shell's virtual keyboard, which stands above it: the panel is its input
// client once faded in, as the lock screen's (UnlockPanel.qml
// onOpacityChanged -> LockWindow::slotPinPanelFocusRequest,
// LockWindow.cpp:1540-1554). It lies in the UI root, so it turns with it.

import QtQuick

Item {
    id: sheet

    property var biometric: null
    property var source: null
    property bool locked: false
    // The virtual keyboard's height (the negative space): the passcode's
    // panel centres in the room above it.
    property real keyboardHeight: 0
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
    // Whether the keyboard focus is in the sheet.
    function hasKeys() {
        for (var it = Window.activeFocusItem; it; it = it.parent)
            if (it === sheet)
                return true;
        return false;
    }
    // The keyboard to the sheet: its passcode panel, or itself (whose
    // keys move a ring over its two buttons and eat the rest).
    function takeKeys() {
        if (!shown)
            return;
        if (mode === "passcode" && panel.shown)
            panel.forceActiveFocus();
        else
            sheet.forceActiveFocus();
    }
    function _start() {
        if (biometric)
            biometric.cancelVerify("prompt");
        // The next approval straight after one (another app's): the panel
        // goes, and with it the focus it had, which stays the sheet's.
        var hadKeys = hasKeys();
        note = "";
        _setKeyButton(null);
        panel.shown = false;
        // (Not shown itself: its binding may not have followed prompt yet.)
        if (!prompt || locked) {
            _token = "";
            return;
        }
        _token = String(prompt.token);
        mode = "finger";
        if (hadKeys)
            sheet.forceActiveFocus();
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
        _setKeyButton(null);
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
        // The keys stay the sheet's until it goes (the next approval may
        // follow at once, _start).
        var hadKeys = hasKeys();
        panel.shown = false;
        if (hadKeys)
            sheet.forceActiveFocus();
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

    // The keys in finger mode (the passcode's panel has its own): Tab /
    // Shift+Tab and the arrows put a ring on Use PIN and Cancel, Enter
    // (or Space) presses the ringed one, as on the shell's dialogs (GAPS
    // V8 (3)); nothing else goes past the sheet. (Esc and Back are the
    // shell's system keys: gestureBack cancels.)
    property Item _keyButton: null
    function _setKeyButton(b) {
        if (_keyButton)
            _keyButton.keyFocused = false;
        _keyButton = b;
        if (b)
            b.keyFocused = true;
    }
    Keys.onPressed: (event) => {
        event.accepted = true;
        var k = event.key, buttons = [usePasscodeButton, cancelButton];
        var i = buttons.indexOf(_keyButton);
        if (k === Qt.Key_Tab || k === Qt.Key_Backtab || k === Qt.Key_Left || k === Qt.Key_Right
                || k === Qt.Key_Up || k === Qt.Key_Down) {
            var back = k === Qt.Key_Backtab || k === Qt.Key_Left || k === Qt.Key_Up || (event.modifiers & Qt.ShiftModifier);
            _setKeyButton(buttons[i < 0 ? (back ? 1 : 0) : (i + 1) % 2]);
        } else if ((k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space) && _keyButton) {
            var b = _keyButton;
            _setKeyButton(null);
            b.action();
        }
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
                    id: usePasscodeButton
                    objectName: "biometricUsePasscode"
                    width: (column.width - Theme.px(10)) / 2
                    height: Theme.px(44)
                    caption: sheet._lockMode === "password" ? qsTr("Use Password") : qsTr("Use PIN")
                    onAction: sheet.usePasscode()
                }
                ActionButton {
                    id: cancelButton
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
        // A password (not a PIN) is typed on the virtual keyboard: faded
        // in, the panel is its input client (as LockScreen's).
        readonly property bool inputClient: shown && !isPINEntry && opacity === 1
        x: Theme.centred(sheet.width, width)
        y: Math.max(0, Theme.centred(sheet.height - sheet.keyboardHeight, height))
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
