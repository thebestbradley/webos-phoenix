// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lock screen: the large bitmap clock (images/screen-lock-clock-*.png), the
// date, and the padlock you drag up into the ring to unlock. With a PIN or
// password set, the unlock panel asks for it first (LockWindow.cpp
// StatePinEntry); the device lock service checks it, so the shell never
// holds the passcode.
//
// Type to unlock (Phoenix; the owner, 14 October 2026): with a PIN or
// password set, typing on a hardware keyboard opens the panel with what
// was typed in it (typeKey, below), and a PIN whose length the service
// knows unlocks as its last digit goes in, with no Done (UnlockPanel).
//
// Fingerprint (Phoenix's own; webOS 1 to 3 had no reader): with a finger
// enrolled and "Unlock with fingerprint" on (Settings > Screen & Lock >
// Fingerprints), the reader is read while the device is locked, and a
// match unlocks it (waking the screen) as the right passcode would: past
// the padlock, the panel and "Lock after". It never replaces the passcode:
// the fingerprint service (services/biometric) takes a finger only while
// the passcode was entered since the last restart, within 48 hours, before
// 5 failed fingers in a row, and not since it was changed or a lockdown
// asked for it; otherwise the lock screen says why and the passcode
// unlocks as before. A failed finger shows "Not recognized" and shakes; it
// counts toward the finger's own limit, never the passcode's tries or a
// policy's wipe (biometric.js says why).

import QtQuick
import "LocaleFormat.js" as LocaleFormat

Item {
    id: lock

    property var system
    // The window source: its lunaCall reaches the device lock service
    // (com.palm.systemmanager getDeviceLockMode / matchDevicePasscode, the
    // legacy webOS API Settings sets the passcode with).
    property var source
    property url wallpaper: ""
    property bool locked: true
    // The fingerprint reader (Biometric.qml), or null.
    property var biometric: null
    // Asking for the PIN or password.
    readonly property bool pinEntry: unlockPanel.shown
    readonly property alias unlockPanel: unlockPanel
    signal unlockRequested
    // The PIN pad's Emergency Call (UnlockPanel): the shell opens Phone's
    // restricted mode in its emergency window, over the lock screen.
    property bool emergencyAvailable: false
    signal emergencyRequested
    // A key typed opened the panel (typeKey): the screen comes on, if it
    // was off or dimmed, to show it.
    signal wakeRequested
    // Each banner told to a screen reader (_announceBanner), with what it said.
    signal announced(string text)

    onLockedChanged: {
        if (locked) {
            _relock();
            lockedAt = Date.now();
        }
    }
    // Back to the lock screen: the panel and the security dialogs go,
    // and with them what was typed.
    function _relock() {
        unlockPanel.shown = false;
        _resetSecurityStates();
        cancelTyping();
    }
    // Locked again while locked (the screen turning off, Power): back to
    // the lock screen from the panel, as the original's display going off
    // did (DisplayOff::enter locks, DisplayStates.cpp:292-301, and
    // LockWindow::slotLockStateChanged goes back to StateNormal,
    // LockWindow.cpp:711-718), so a key typed then opens it afresh.
    function relock() {
        if (locked)
            _relock();
    }

    // Dock mode's lock state (LockWindow StateDockMode, LockWindow.h:132):
    // locked under the exhibition, which hides the lock screen; no padlock,
    // wallpaper or alerts, no PIN panel (LockWindow::changeState, :1138-1158),
    // and no unlocking until dock mode ends (the shell then asks to unlock,
    // as DisplayOnPuck / DisplayOn::enter did, DISPLAY_UNLOCK_SCREEN).
    property bool dockMode: false
    onDockModeChanged: {
        if (dockMode) {
            unlockPanel.shown = false;
            helpShown = false;
            cancelTyping();
        }
    }
    // "Lock after" (Screen & Lock; system preference lockTimeout, seconds):
    // with a PIN or password, unlocking within this long of locking needs
    // neither (LockWindow::requiresPasscode, :1316-1327). 0: always. A
    // security policy's inactivity limit caps it (LockWindow::setLockTimeout,
    // :595-612; EASPolicy::clampInactivityInSeconds).
    readonly property int lockTimeout: system && system.lockTimeout > 0 ? system.lockTimeout : 0
    property real lockedAt: Date.now()
    function requiresPasscode() {
        var timeout = lockTimeout;
        if (_policy && _policy.password && _policy.password.enabled && timeout >= _policy.inactivityInSeconds)
            timeout = _policy.inactivityInSeconds;
        return (Date.now() - lockedAt) / 1000 >= timeout;
    }

    // ---- Security policy (EASPolicyManager; LockWindow.h:129-137) -------------------
    // The policy as getSecurityPolicy last gave it (null without one), the
    // lock screen's dialog ("lastTry": LockWindow's StateLastTryDialog;
    // "newPin": StateNewPinDialog; "wipe": the last try failed) and the new
    // passcode being set ("pin" or "password": m_setupNewPin /
    // m_setupNewPassword, with the first entry in _newPasscode).
    property var _policy: null
    property string _lockMode: "none"
    // The PIN's length as the lock service last told it (getDeviceLockMode
    // pinLength; 0: not known, or no PIN): the panel then needs no Done.
    property int _pinLength: 0
    property string dialogState: ""
    property string setupNew: ""
    property string _newPasscode: ""
    readonly property alias messageDialog: messageDialog
    function _resetSecurityStates() {
        dialogState = "";
        setupNew = "";
        _newPasscode = "";
    }
    function _validMaxRetries() {
        return !!(_policy && _policy.password && _policy.password.enabled && _policy.password.maxRetries > 1);
    }
    function _minLength() {
        return _policy && _policy.password && _policy.password.enabled && _policy.password.minLength > 1
            ? _policy.password.minLength : 0;
    }
    function _newHint(pin) {
        var min = _minLength();
        if (min <= 0)
            return " ";
        return pin ? qsTr("Must be at least %1 numbers").arg(min) : qsTr("Must be at least %1 characters").arg(min);
    }

    // LockWindow::changeState(StateNewPinDialog), :1065-1095.
    function _showNewPinDialog() {
        unlockPanel.shown = false;
        if (_policy && _policy.password && _policy.password.alphaNumeric) {
            messageDialog.setupDialog(qsTr("Password Required"),
                qsTr("Your security requirements have changed. To access your device, you must set a new password. This will automatically turn on Secure Unlock"), 3);
            messageDialog.setButton1("", "disabled");
            messageDialog.setButton2(qsTr("New Password"), "affirmative");
            messageDialog.setButton3(qsTr("Cancel"), "normal");
        } else {
            messageDialog.setupDialog(qsTr("PIN Required"),
                qsTr("To access your device, you must first set a PIN or Password for Secure Unlock. This will automatically turn on Secure Unlock"), 3);
            messageDialog.setButton1(qsTr("New PIN"), "affirmative");
            messageDialog.setButton2(qsTr("New Password"), "affirmative");
            messageDialog.setButton3(qsTr("Cancel"), "normal");
        }
        dialogState = "newPin";
    }
    // LockWindow::changeState(StateLastTryDialog), :1097-1120.
    function _showLastTryDialog() {
        unlockPanel.shown = false;
        if (_lockMode === "pin")
            messageDialog.setupDialog(qsTr("Warning"), qsTr("PIN incorrect. If you enter an incorrect PIN now your device will be erased"), 1);
        else
            messageDialog.setupDialog(qsTr("Warning"), qsTr("Password incorrect. If you enter an incorrect Password now your device will be erased"), 1);
        messageDialog.setButton1(qsTr("Ok"), "normal");
        messageDialog.setButton2("", "disabled");
        messageDialog.setButton3("", "disabled");
        dialogState = "lastTry";
    }
    // The last try failed: the device erases itself (LockWindow.cpp:1394-1409).
    function _showWipeDialog() {
        unlockPanel.shown = false;
        messageDialog.setupDialog(_lockMode === "pin" ? qsTr("PIN Incorrect") : qsTr("Password Incorrect"),
                                  qsTr("Your device will now be erased."), 0);
        dialogState = "wipe";
    }
    // LockWindow::showPinPanel (:2031-2110).
    function _showPinPanel() {
        dialogState = "";
        if (setupNew !== "") {
            var pin = setupNew === "pin";
            unlockPanel.setupDialog(pin, pin ? qsTr("Enter PIN") : qsTr("Enter Password"), _newHint(pin), _minLength() > 0, _minLength());
        } else {
            var isPin = _lockMode !== "password";
            var hint = _retriesLeft === 1 && _validMaxRetries() ? qsTr("Final Try") : isPin ? qsTr("Enter PIN") : qsTr("Enter Password");
            unlockPanel.setupDialog(isPin, qsTr("Device Locked"), hint, false, 0);
        }
        unlockPanel.shown = true;
        unlockPanel.forceActiveFocus();
    }
    property int _retriesLeft: 0
    // LockWindow::slotDialogButton1..3Pressed (:1556-1586).
    function _dialogButton(n) {
        if (dialogState === "newPin") {
            if (n === 3) {
                // Cancel: locked again.
                _resetSecurityStates();
                return;
            }
            setupNew = n === 1 ? "pin" : "password";
            _newPasscode = "";
            _showPinPanel();
        } else if (dialogState === "lastTry" && n === 1) {
            _showPinPanel();
        }
    }

    // The phone is ringing: the padlock is the incoming-call handle and the
    // help reads "Drag up to answer", shown until the call stops; the call
    // interrupts PIN entry (LockWindow::activatePopUpAlert, :799-803,
    // 857-860, 1994). Unlocking answers it: the phone app hears the lock
    // status change (com.palm.systemmanager getLockStatus).
    property bool incomingCall: false
    // The front popup alert (Notifications puts its window in alertHost).
    property bool alertShown: false
    property real alertHeight: 0
    readonly property alias alertHost: alertHost
    // The dashboard and the banner (Notifications' model and banner): with
    // "Show notifications when locked" on (showAlertsWhenLocked), the
    // lock screen shows the banner while one plays and the dashboard
    // otherwise; neither over a popup alert or the unlock panel
    // (LockWindow::changeState, slotBannerActivated/Deactivated,
    // :836-946, 1024-1045).
    property var notifications: null
    // The dashboard's rows, newest first: copies, made again whenever the
    // rows change (a row added or gone, a layer pushed on a stack, a live
    // activity's progress), as ListModel.get's object does not tell its
    // readers of a change. Made here, in the model's signals, never in a
    // binding: a binding that reads that object depends on its roles, and
    // its first read of a name the model has no role for (a row without
    // progress) builds the object's properties, which notifies those roles
    // while the binding still runs, a binding loop.
    property var _rows: []
    function _copyRows() {
        var rows = [];
        for (var i = notifications ? notifications.count - 1 : -1; i >= 0; --i) {
            var n = notifications.get(i);
            rows.push({
                appId: n.appId, windowKey: n.windowKey || "", title: n.title, body: n.body,
                color: n.color, glyph: n.glyph, icon: n.icon, progress: n.progress,
                clickableWhenLocked: !!n.clickableWhenLocked,
                layerCount: n.layerCount > 1 ? n.layerCount : 1, layers: n.layers || ""
            });
        }
        _rows = rows;
    }
    onNotificationsChanged: _copyRows()
    Connections {
        target: lock.notifications
        function onRowsInserted() { lock._copyRows(); }
        function onRowsRemoved() { lock._copyRows(); }
        function onRowsMoved() { lock._copyRows(); }
        function onDataChanged() { lock._copyRows(); }
        function onModelReset() { lock._copyRows(); }
    }
    property bool bannerActive: false
    property string bannerText: ""
    property color bannerColor: "#666666"
    property string bannerGlyph: ""
    property url bannerIcon: ""
    property real bannerOpacity: 1
    // The banner's app, for its private text.
    property string bannerAppId: ""
    // Private previews (docs/M6-PLAN.md F4; the community's "Messaging
    // Notification Private" patches): Settings > Screen & Lock > Show
    // previews off, the lock screen's banner and dashboard say only what
    // came, "New Message", with the app's name and icon, never who sent it
    // or what it says (a dashboard window is not shown either).
    readonly property bool privatePreviews: !!system && system.lockScreenPreviews === false
    // count: how many a stack holds (NotificationStacks.js): "3 New
    // Messages", still no names.
    function privateText(appId, count) {
        var id = String(appId || "");
        var n = count > 1 ? count : 1;
        if (/messaging/.test(id))
            return n > 1 ? qsTr("%1 New Messages").arg(n) : qsTr("New Message");
        if (/email/.test(id))
            return n > 1 ? qsTr("%1 New Emails").arg(n) : qsTr("New Email");
        return n > 1 ? qsTr("%1 New Notifications").arg(n) : qsTr("New Notification");
    }
    function appTitle(appId) {
        for (var i = 0; source && source.apps && i < source.apps.count; ++i)
            if (source.apps.get(i).appId === appId)
                return source.apps.get(i).title;
        return "";
    }
    readonly property bool showAlertsWhenLocked: !system || system.showAlertsWhenLocked !== false
    // The unlock panel or a dialog is up: no padlock, help or alerts.
    readonly property bool _covered: unlockPanel.shown || dialogState !== ""
    readonly property bool _alertsShown: locked && !dockMode && showAlertsWhenLocked && !alertShown && !_covered
    readonly property bool bannerShown: _alertsShown && bannerActive
    // A banner as it starts to show (Notifications.bannerStarted), told to
    // a screen reader as the lock screen shows it: its private text with
    // Show previews off ("New Message"), nothing with Show notifications
    // when locked off or while the banner is hidden (a popup alert, the
    // unlock panel), as VoiceOver reads iOS's lock-screen notifications.
    function announceBanner() {
        if (!bannerShown)
            return;
        var text = lockBannerText.text;
        if (text === "")
            return;
        announced(text);
        if (typeof lockBanner.Accessible.announce === "function")
            lockBanner.Accessible.announce(text);
    }
    readonly property bool dashboardShown: _alertsShown && !bannerActive && notifications !== null && notifications.count > 0

    onIncomingCallChanged: {
        if (incomingCall) {
            unlockPanel.shown = false;
            cancelTyping();
            if (dialogState !== "wipe")
                _resetSecurityStates();
            hideHelp.stop();
            helpShown = true;
        } else if (!drag.pressed) {
            hideHelp.restart();
        }
    }

    function _call(method, params, callback) {
        if (!source || !source.lunaCall) {
            callback(null);
            return;
        }
        source.lunaCall("palm://com.palm.systemmanager/" + method, params, callback);
    }

    // The lock as the service has it now: the lock mode, the PIN's length,
    // the policy's tries left and the policy; then(ok, pending) once known
    // (ok false: no lock service; pending: a policy waits for a passcode).
    // A service that answers with an error has not said there is no
    // passcode (Codex on #162): the passcode is asked for, its kind unknown,
    // so in a password's field (which takes a PIN too), even within "Lock
    // after". Only no lock service at all (no source: the simulator without
    // its runtime) unlocks, as before.
    property bool _lockQueryFailed: false
    function _askLock(then) {
        _call("getDeviceLockMode", {}, function (r) {
            var failed = !!r && (r.returnValue === false || (r.lockMode !== "none" && r.lockMode !== "pin" && r.lockMode !== "password"));
            lock._lockQueryFailed = failed;
            if (failed) {
                lock._lockMode = "password";
                lock._pinLength = 0;
                lock._retriesLeft = 0;
                lock._policy = null;
                then(true, false);
                return;
            }
            var ok = !!r && r.returnValue !== false;
            var mode = ok ? r.lockMode : "none";
            var pending = ok && r.policyState === "pending";
            lock._lockMode = mode === "pin" || mode === "password" ? mode : "none";
            lock._pinLength = ok && lock._lockMode === "pin" && r.pinLength > 0 ? r.pinLength : 0;
            lock._retriesLeft = ok && r.retriesLeft > 0 ? r.retriesLeft : 0;
            if (ok && r.policyState && r.policyState !== "none") {
                lock._call("getSecurityPolicy", {}, function (p) {
                    lock._policy = p && p.returnValue !== false && p.policy ? p.policy : null;
                    then(ok, pending);
                });
            } else {
                lock._policy = null;
                then(ok, pending);
            }
        });
    }
    // A security policy asks for a new passcode before anything else.
    function _policyPending(pending) {
        return pending && !!_policy && !!_policy.password && _policy.password.enabled;
    }

    // The padlock reached the ring: unlock, or ask for the passcode first,
    // or for a new one when a security policy asks for it
    // (LockWindow::tryUnlock, :1257-1287).
    function requestUnlock() {
        if (dockMode)
            return;
        _askLock(function (ok, pending) {
            if (!lock.locked || lock.dockMode)
                return;
            // No lock service, no passcode can have been set.
            if (!ok)
                console.warn("Phoenix: device lock service unavailable; unlocking");
            if (lock._policyPending(pending)) {
                lock._showNewPinDialog();
                return;
            }
            if (lock._lockMode === "none" || (!lock.requiresPasscode() && !lock._lockQueryFailed)) {
                lock.unlockRequested();
                return;
            }
            lock.setupNew = "";
            lock._showPinPanel();
        });
    }

    // ---- Type to unlock (Phoenix; the owner, 14 October 2026) ------------------
    // "When using a hardware keyboard on the lock screen typing should
    // automatically bring up the pin/password modal and allow typing. So if
    // the screen is locked I should be able to just type my pin." And (15
    // October 2026): "Two keyboard presses when asleep or locked should
    // wake and allow immediate pin entering with the keyboard."
    //
    // The original: a key down from an external keyboard with the screen
    // off, dimmed or locked was user activity from external input
    // (DisplayManager::handleEvent, DisplayManager.cpp:3352-3378,
    // DisplayEventUserActivityExternalInput): the screen came on and asked
    // to unlock (DisplayStates.cpp:494-503 from off, :1247-1250 from the
    // lit lock screen, :1501-1510 dimmed; DisplayOn::enter :807-810 sends
    // DISPLAY_UNLOCK_SCREEN), and LockWindow asked for the passcode
    // (slotLockStateChanged -> tryUnlock, LockWindow.cpp:711-748); the key
    // itself was dropped (m_drop_key). Otherwise LockWindow ate every key
    // (handleFilteredSceneEvent, :1713-1718) until the panel was up
    // (UnlockPanel.qml:191-230).
    //
    // Here the same, any key but the system's own (keyboardKeys): the
    // shell watches them at the window, before the keyboard focus (as
    // DisplayManager saw every key), turns the screen on and calls
    // keyboardActivity(): with a PIN or password set, the entry opens (also
    // within "Lock after", where the padlock asks for nothing: what is typed
    // is the passcode, and the right one unlocks). And the key is typed into
    // it when it is one the entry takes (Phoenix, "just type my pin": the
    // original dropped it), as are the keys after it (typeKey): a PIN takes
    // digits only, the number row's or the keypad's (Qt.Key_0 to Key_9, as
    // UnlockPanel.qml:150-156); a space opening a password's entry is not
    // typed into it. Without a passcode the screen only comes on (the
    // original then unlocked; Phoenix keeps the lock screen and its
    // padlock), and while a security policy waits for a new one the
    // padlock's dialog asks for it.
    //
    // The lock mode is asked for afresh (it may have changed since the
    // screen locked); keys typed before the answer wait in _typedAhead.
    property var _typedAhead: []
    property bool _typeAsking: false
    property int _typeAsk: 0
    // The keys of a keyboard that open the entry (Qt key codes): what
    // types (ASCII and Latin-1, the space too), Return, Tab, the arrows,
    // Backspace and Delete, and the modifiers. Not the system's own (Power,
    // Home, Esc which is Back, the volume, the function keys: SystemKeys
    // takes them).
    readonly property var keyboardKeys: {
        var out = [];
        for (var k = 0x20; k <= 0x7e; ++k)
            out.push(k);
        for (k = 0xa0; k <= 0xff; ++k)
            out.push(k);
        return out.concat([Qt.Key_Return, Qt.Key_Enter, Qt.Key_Tab, Qt.Key_Backtab, Qt.Key_Backspace, Qt.Key_Delete,
                           Qt.Key_Insert, Qt.Key_Left, Qt.Key_Right, Qt.Key_Up, Qt.Key_Down, Qt.Key_PageUp,
                           Qt.Key_PageDown, Qt.Key_End, Qt.Key_Clear, Qt.Key_Shift, Qt.Key_Control, Qt.Key_Alt,
                           Qt.Key_AltGr, Qt.Key_Meta, Qt.Key_CapsLock, Qt.Key_NumLock, Qt.Key_Menu]);
    }
    // A key of the keyboard went down on the lock screen (whatever has the
    // focus; the shell, Shell.lockKeys): the entry opens when a passcode is
    // set.
    function keyboardActivity() {
        if (!locked || dockMode || incomingCall || _covered || _typeAsking)
            return;
        _typeAsking = true;
        var ask = ++_typeAsk;
        _askLock(function (ok, pending) {
            if (ask !== lock._typeAsk)
                return;
            var typed = lock._typedAhead;
            lock._typedAhead = [];
            lock._typeAsking = false;
            if (!lock.locked || lock.dockMode || lock.incomingCall || lock._covered)
                return;
            if (lock._lockMode === "none" || lock._policyPending(pending))
                return;
            var pin = lock._lockMode === "pin";
            lock.setupNew = "";
            lock._showPinPanel();
            lock.unlockPanel.openedByKey = true;
            lock.wakeRequested();
            typed.forEach(function (k) {
                if (!pin || k.digit)
                    lock.unlockPanel.typeKey(k.text, k.digit);
            });
        });
    }
    // A key the lock screen got (the shell's Keys handler, with the
    // keyboard focus on the lock screen): what it types goes into the
    // entry once it is open, and it opens it as keyboardActivity (the
    // window's watch saw it first; this is for keys reaching the lock
    // screen otherwise). True when it was typing.
    function typeKey(event) {
        if (!locked || dockMode || incomingCall || _covered)
            return false;
        var typing = false;
        // Shortcuts are not typing (Just Type's rule, Shell.qml).
        if (!(event.modifiers & (Qt.ControlModifier | Qt.MetaModifier))) {
            var text = event.text || "";
            if (event.key === Qt.Key_Backspace || event.key === Qt.Key_Delete) {
                typing = _typedAhead.length > 0;
                _typedAhead.pop();
            } else if (text.length > 0 && text.charCodeAt(0) >= 32 && !(_typedAhead.length === 0 && text.trim() === "")) {
                _typedAhead.push({ text: text, digit: event.key >= Qt.Key_0 && event.key <= Qt.Key_9 });
                typing = true;
            }
        }
        keyboardActivity();
        return typing;
    }
    // Esc, or the lock screen going back to itself: what was typed while
    // the lock mode was being asked for is dropped, and the answer opens
    // nothing.
    function cancelTyping() {
        _typeAsk++;
        _typedAhead = [];
        _typeAsking = false;
    }

    // ---- Fingerprint (services/biometric) ---------------------------------------
    // Read while locked, with a finger set up and allowed now (the service
    // says: biometric.canUnlock), not in dock mode, with a call ringing (the
    // padlock answers it) or while a security policy's dialog or new
    // passcode is up (the policy asks for the passcode itself).
    readonly property bool fingerprintArmed: !!biometric && biometric.canUnlock && locked && !dockMode && !incomingCall
                                             && dialogState === "" && setupNew === ""
    onFingerprintArmedChanged: _armFingerprint()
    onBiometricChanged: _armFingerprint()
    function _armFingerprint() {
        if (!biometric)
            return;
        if (fingerprintArmed) {
            if (!biometric.verifying("unlock"))
                biometric.verify("unlock", "unlock", _fingerprintEvent);
        } else {
            biometric.cancelVerify("unlock");
        }
    }
    // What the last read said ("Not recognized"), for a moment.
    property string fingerprintNote: ""
    Timer {
        id: fingerprintNoteTimer
        interval: 2500
        onTriggered: lock.fingerprintNote = ""
    }
    // The passcode is needed in place of a finger now, and why.
    readonly property string fingerprintRequiredText: biometric && biometric.unlockSetUp && biometric.passcodeRequired !== ""
        ? biometric.requiredText(biometric.passcodeRequired, biometric.status.lockMode) : ""
    // Bumped whenever a finger stops counting (the passcode is needed, or
    // unlocking with one is off): a match still waiting on the device lock's
    // answer unlocks only if nothing changed meanwhile (Codex on #162: a
    // lockdown during that wait unlocked all the same).
    property int _fingerGeneration: 0
    Connections {
        target: lock.biometric
        ignoreUnknownSignals: true
        function onPasscodeRequiredChanged() { lock._fingerGeneration++; }
        function onCanUnlockChanged() { lock._fingerGeneration++; }
    }
    function _fingerprintEvent(r) {
        if (!locked || !r)
            return;
        if (r.returnValue === false) {
            // The passcode is needed now (the status says why) or the reader
            // stopped; armed again when it can be.
            biometric.refresh();
            return;
        }
        if (r.event === "match") {
            fingerprintNote = "";
            cancelTyping();
            wakeRequested();
            // The same checks as the padlock's way in (requestUnlock): a
            // security policy waiting for a new passcode asks for it first,
            // before anything is unlocked (LockWindow::tryUnlock,
            // LockWindow.cpp:1257-1287; Codex on #163), and a lock the
            // service could not describe asks for the passcode.
            var generation = _fingerGeneration;
            _askLock(function (ok, pending) {
                if (!lock.locked || lock.dockMode)
                    return;
                if (generation !== lock._fingerGeneration || !lock.biometric || !lock.biometric.canUnlock) {
                    // The finger stopped counting while this waited: the
                    // passcode, as the lock screen now says.
                    lock.setupNew = "";
                    lock._showPinPanel();
                    return;
                }
                if (lock._policyPending(pending)) {
                    lock._showNewPinDialog();
                    return;
                }
                if (lock._lockQueryFailed) {
                    lock.setupNew = "";
                    lock._showPinPanel();
                    return;
                }
                unlockPanel.shown = false;
                lock._resetSecurityStates();
                lock.unlockRequested();
            });
        } else if (r.event === "nomatch") {
            wakeRequested();
            fingerprintNote = r.failuresLeft > 0 ? qsTr("Not recognized. Try again")
                                                 : biometric.requiredText("failures", biometric.status.lockMode);
            fingerprintNoteTimer.restart();
            if (!Theme.reduceMotion)
                fingerprintShake.restart();
            if (unlockPanel.shown)
                unlockPanel.shake();
            if (r.failuresLeft === 0)
                biometric.refresh();
        } else if (r.event === "retry") {
            fingerprintNote = String(r.message || "");
            fingerprintNoteTimer.restart();
        }
    }

    // LockWindow::slotPasswordSubmitted (:1341-1534).
    function _submit(passcode, isPin) {
        if (setupNew !== "") {
            _submitNew(passcode);
            return;
        }
        _call("matchDevicePasscode", { passCode: passcode }, function (r) {
            if (!lock.locked || !unlockPanel.shown)
                return;
            if (r && r.returnValue !== false && r.succeeded) {
                unlockPanel.shown = false;
                lock.unlockRequested();
                return;
            }
            // A wrong one (by Done, Enter, or a PIN of the known length as
            // its last digit went in: the owner's change, UnlockPanel) is
            // one failed try: the service counted it (its 15 s hold after
            // three, or the policy's tries and wipe; Security::matchPasscode,
            // Security.cpp:325-385), and the panel says so, shakes and
            // starts empty.
            // The policy's tries left (EASPolicyManager::retriesLeft).
            lock._call("getDeviceLockMode", {}, function (m) {
                if (!lock.locked || !unlockPanel.shown)
                    return;
                var retries = m && m.returnValue !== false && m.retriesLeft > 0 ? m.retriesLeft : 0;
                lock._retriesLeft = retries;
                var message;
                if (retries > 1) {
                    message = qsTr("%1 Tries Remaining").arg(retries);
                } else if (retries === 1) {
                    lock._showLastTryDialog();
                    return;
                } else if (lock._validMaxRetries()) {
                    // Device Will Be Erased.
                    lock._showWipeDialog();
                    return;
                } else {
                    message = qsTr("Try Again");
                }
                unlockPanel.queueUpTitle(qsTr("Device Locked"), isPin ? qsTr("Enter PIN") : qsTr("Enter Password"));
                unlockPanel.setupDialog(isPin, isPin ? qsTr("PIN Incorrect") : qsTr("Password Incorrect"), message, false, 0);
                unlockPanel.shake();
            });
        });
    }

    // The new PIN or password, twice, then set (m_setupNewPin /
    // m_setupNewPassword, :1427-1532).
    function _submitNew(passcode) {
        var pin = setupNew === "pin";
        var min = _minLength();
        if (_newPasscode === "") {
            _newPasscode = passcode;
            unlockPanel.setupDialog(pin, pin ? qsTr("Enter PIN Again") : qsTr("Enter Password Again"), " ", min > 0, min);
            return;
        }
        if (_newPasscode !== passcode) {
            // They do not match: both again.
            _newPasscode = "";
            unlockPanel.setupDialog(pin, pin ? qsTr("PIN Doesn't Match") : qsTr("Password Doesn't Match"), qsTr("Try Again"), min > 0, min);
            unlockPanel.queueUpTitle(pin ? qsTr("Enter PIN") : qsTr("Enter Password"), _newHint(pin));
            return;
        }
        _call("setDevicePasscode", { lockMode: setupNew, passCode: passcode }, function (r) {
            if (!lock.locked || !unlockPanel.shown)
                return;
            if (r && r.returnValue !== false) {
                unlockPanel.shown = false;
                lock._resetSecurityStates();
                lock.unlockRequested();
                return;
            }
            lock._newPasscode = "";
            var weak = r && (r.errorCode === -8 || r.errorCode === -9);
            var title = weak ? (pin ? qsTr("PIN Not Secure") : qsTr("Password Not Secure"))
                             : (pin ? qsTr("Enter PIN") : qsTr("Enter Password"));
            unlockPanel.setupDialog(pin, title, r && r.errorText ? r.errorText : " ", min > 0, min);
            unlockPanel.queueUpTitle(pin ? qsTr("Enter PIN") : qsTr("Enter Password"), lock._newHint(pin));
        });
    }

    visible: opacity > 0
    opacity: locked ? 1 : 0
    // Unlocked, it takes no input while it fades out: the screen under it
    // is already the user's (the original stops routing input to the lock
    // window once it unlocks).
    enabled: locked
    // LockWindow::fadeWindow: 150 ms InQuad (lunaAnimations.conf:104-105).
    Behavior on opacity { NumberAnimation { duration: Theme.lockWindowFadeDuration; easing.type: Easing.InQuad } }

    property date now: new Date()
    Timer {
        interval: 1000; repeat: true
        running: lock.visible && (!lock.system || !lock.system.fixedTime)
        onTriggered: lock.now = new Date()
    }
    readonly property date shownTime: system && system.fixedTime ? system.fixedTime : now
    // The device's region for the clock and date (localeInfo; LocaleFormat.js).
    readonly property string formatLocale: LocaleFormat.formatTag(system ? system.localeInfo : null)

    // Swallow input to everything underneath.
    MouseArea { anchors.fill: parent; Accessible.ignored: true }

    // The lock screen hides the cards: just the wallpaper behind the clock.
    Wallpaper {
        anchors.fill: parent
        source: lock.wallpaper
    }

    // At their own height, full width: the top one under the status bar
    // (LockWindow.cpp:2559-2565).
    Image {
        y: Theme.statusBarHeight
        width: parent.width
        height: Theme.artHeight(source)
        source: Theme.asset("screen-lock-wallpaper-mask-top.png")
    }
    Image {
        anchors.bottom: parent.bottom
        width: parent.width
        height: Theme.artHeight(source)
        source: Theme.asset("screen-lock-wallpaper-mask-bottom.png")
    }

    // ---- Sideways (Phoenix) --------------------------------------------------
    // LockWindow placed the clock, the alerts and the padlock by the screen's
    // height alone; on a phone turned on its side (320 high) the centred
    // banner or dashboard covered the date and reached the padlock, and the
    // PIN pad covered the clock. Wider than tall, the alerts keep to the
    // room between the date and the padlock (the dashboard with as many
    // rows as fit, the last cut in half as the sixth was), and the clock
    // steps back while the PIN pad shows. Upright, nothing changes.
    readonly property bool sideways: width > height
    // The alerts' frames are 10 px of shadow around what shows: that may
    // reach over the date and the padlock.
    readonly property real _alertsTop: dateText.y + dateText.height + Theme.px(4) - Theme.lockAlertsShadow
    readonly property real _alertsBottom: padlock.homeY - Theme.px(4) + Theme.lockAlertsShadow
    // Where an alert block h high goes: centred, as the original had it,
    // or, sideways, into the room above the padlock.
    function _alertY(h) {
        var y = (lock.height - h) / 2;
        if (!sideways)
            return y;
        return Math.max(_alertsTop, Math.min(y, _alertsBottom - h));
    }

    // ---- Clock --------------------------------------------------------------

    Row {
        id: clock
        objectName: "lockClock"
        anchors.horizontalCenter: parent.horizontalCenter
        opacity: lock.sideways && lock._covered ? 0 : 1
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        // Centred 15% down the screen (LockWindow.cpp:427).
        y: Math.max(Theme.statusBarHeight, lock.height * Theme.lockClockCenterRatio - Theme.lockDigitHeight / 2)

        // ClockWindow::tick: 12 h without a leading zero, or 24 h
        // (ClockWindow.cpp:133-145), the locale's clock in European digits:
        // the clock is pictures of 0-9 and the colon, which stands for the
        // locale's separator too ("21.41").
        readonly property string text: LocaleFormat.lockClock(
            lock.shownTime, lock.formatLocale, !!(lock.system && lock.system.twentyFourHour))

        Repeater {
            model: clock.text.length
            delegate: Image {
                required property int index
                objectName: "lockClockChar" + index
                readonly property string ch: clock.text.charAt(index)
                readonly property bool digit: ch >= "0" && ch <= "9"
                source: Theme.asset(!digit ? "screen-lock-clock-colon.png" : "screen-lock-clock-" + ch + ".png")
                width: !digit ? Theme.lockColonWidth : Theme.lockDigitWidth
                height: Theme.lockDigitHeight
            }
        }
    }

    Text {
        id: dateText
        objectName: "lockDate"
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.top: clock.bottom
        anchors.topMargin: Theme.px(4)
        opacity: clock.opacity
        // The weekday, month and day in the device's locale
        // ("Saturday, June 6", "Samstag, 6. Juni"): its long date without
        // the year.
        text: LocaleFormat.dayAndMonth(lock.shownTime, lock.formatLocale)
        color: Theme.text
        font.family: Theme.fontFamily
        font.pixelSize: Theme.px(16)
        style: Text.Raised
        styleColor: "#000000"
    }

    // ---- Unlock target + padlock ----------------------------------------------

    // ---- Popup alert (LockWindow PopUpAlert) ---------------------------------------
    // Centred, 320 px wide less its 10 px padding, on popup-bg.png; an incoming
    // call gets the whole height from under the bar to 84 px above the
    // bottom (adjustAlertBounds, kAlertsFromBottom). Under the padlock.
    ArtBorderImage {
        id: alertFrame
        objectName: "lockAlert"
        visible: opacity > 0
        opacity: lock.locked && !lock.dockMode && lock.alertShown && !lock._covered ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.alertFadeDuration } }
        anchors.horizontalCenter: parent.horizontalCenter
        readonly property real contentWidth: Math.min(Theme.px(320), lock.width) - 2 * Theme.px(10)
        readonly property real contentHeight: lock.incomingCall
            ? lock.height - Theme.statusBarHeight - Theme.px(84) - 2 * Theme.px(10)
            : lock.alertHeight
        width: contentWidth + 2 * Theme.px(20)
        height: contentHeight + 2 * Theme.px(20)
        y: lock.incomingCall ? Theme.statusBarHeight - Theme.px(10) : (lock.height - height) / 2
        source: Theme.asset("popup-bg.png")
        border { left: Theme.artBorder(20, source); right: Theme.artBorder(20, source); top: Theme.artBorder(20, source); bottom: Theme.artBorder(20, source) }
        MouseArea { anchors.fill: parent; Accessible.ignored: true }
        Item {
            id: alertHost
            anchors.fill: parent
            anchors.margins: Theme.px(20)
        }
    }

    // ---- Dashboard (LockWindow DashboardAlerts, :2597-2743) ---------------------
    // Centred, 320 px wide: the newest first, each 52 px row with a divider
    // under all but the last; at most 6, the sixth cut in half under
    // dashboard-scroll-fade.png. A tap reaches a dashboard window only when
    // it asked for {clickableWhenLocked: true}, and not while the help
    // saucer shows (:1862-1883; DashboardWindowContainer.cpp:1069).
    ArtBorderImage {
        id: lockDashboard
        objectName: "lockDashboard"
        readonly property real dividerHeight: Theme.px(2)            // menu-divider.png
        readonly property real chrome: 2 * Theme.lockAlertsShadow + Theme.lockDashboardTopPadding + Theme.lockDashboardBottomPadding
        // Six, the last cut in half; sideways, as many as fit, the last cut
        // in half too while there is room for more than one (a phone on its
        // side has room for the newest only).
        readonly property real _room: lock._alertsBottom - lock._alertsTop - chrome
        readonly property int maxItems: !lock.sideways ? Theme.lockDashboardMaxItems
            : Math.max(1, Math.min(Theme.lockDashboardMaxItems,
                1 + Math.floor((_room - Theme.dashboardItemHeight * 1.5) / (Theme.dashboardItemHeight + dividerHeight)) + 1))
        readonly property bool halfLast: maxItems > 1
        readonly property int count: Math.min(lock._rows.length, maxItems)
        readonly property real contentHeight: count * Theme.dashboardItemHeight + Math.max(0, count - 1) * dividerHeight
            - (count === maxItems && halfLast ? Theme.dashboardItemHeight / 2 : 0)
        visible: opacity > 0
        opacity: lock.dashboardShown ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        anchors.horizontalCenter: parent.horizontalCenter
        width: Theme.lockAlertsWidth + 2 * Theme.lockAlertsShadow
        height: contentHeight + chrome
        y: lock.sideways ? lock._alertY(height) : (lock.height - contentHeight) / 2 - Theme.lockAlertsShadow - Theme.lockDashboardTopPadding
        source: Theme.asset("popup-bg.png")
        border { left: Theme.artBorder(Theme.lockAlertsBorder, source); right: Theme.artBorder(Theme.lockAlertsBorder, source); top: Theme.artBorder(Theme.lockAlertsBorder, source); bottom: Theme.artBorder(Theme.lockAlertsBorder, source) }

        Item {
            id: dashboardRows
            x: Theme.lockAlertsShadow
            y: Theme.lockAlertsShadow + Theme.lockDashboardTopPadding
            width: Theme.lockAlertsWidth
            height: lockDashboard.contentHeight
            clip: true

            Column {
                width: parent.width
                Repeater {
                    // Only while the lock screen shows: a dashboard window is
                    // one live page, and the notification area has it
                    // otherwise.
                    model: lock.visible ? lockDashboard.count : 0
                    delegate: Column {
                        id: row
                        required property int index
                        readonly property var entry: lock._rows[index]
                        width: dashboardRows.width
                        DashboardItem {
                            objectName: "lockDashboardItem"
                            width: parent.width
                            source: lock.source
                            // Private: the app's name and "New Message"; not
                            // its window (which shows what it says).
                            windowKey: lock.privatePreviews ? "" : row.entry.windowKey
                            title: lock.privatePreviews ? (lock.appTitle(row.entry.appId) || row.entry.title) : row.entry.title
                            body: lock.privatePreviews ? lock.privateText(row.entry.appId, row.entry.layerCount) : row.entry.body
                            // A stack: its count, and its layers peeking
                            // out (empty when private: nobody's words).
                            layerCount: row.entry.layerCount > 1 ? row.entry.layerCount : 1
                            layers: lock.privatePreviews ? "" : (row.entry.layers || "")
                            color: row.entry.color
                            glyph: row.entry.glyph
                            icon: row.entry.icon
                            progress: row.entry.progress === undefined ? -1 : row.entry.progress
                            // Taps reach the window only when it allows them.
                            MouseArea {
                                anchors.fill: parent
                                z: 2
                                Accessible.ignored: true   // the row speaks (DashboardItem)
                                enabled: !(row.entry.clickableWhenLocked && row.entry.windowKey !== "" && !lock.helpShown)
                            }
                        }
                        Image {
                            visible: row.index < lockDashboard.count - 1
                            width: parent.width
                            height: lockDashboard.dividerHeight
                            source: Theme.asset("menu-divider.png")
                            fillMode: Image.Stretch
                        }
                    }
                }
            }

            Image {
                visible: lockDashboard.count === lockDashboard.maxItems && lockDashboard.halfLast
                anchors.bottom: parent.bottom
                width: parent.width
                height: Theme.artHeight(source)
                source: Theme.asset("dashboard-scroll-fade.png")
            }
        }
    }

    // ---- Banner (LockWindow BannerAlerts, :2745-2811) -----------------------------
    // Centred, 320 px by the banner's 28 px, 10 px padding inside the
    // popup-bg.png shadow; the message sits still, icon and text 5 px in
    // (BannerMessageView::NoScroll; BannerMessageHandler.cpp:410-430).
    ArtBorderImage {
        id: lockBanner
        objectName: "lockBanner"
        Accessible.role: Accessible.AlertMessage
        Accessible.name: lockBannerText.text
        visible: opacity > 0
        opacity: lock.bannerShown ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        anchors.horizontalCenter: parent.horizontalCenter
        readonly property real inset: Theme.lockAlertsShadow + Theme.lockBannerPadding
        width: Theme.lockAlertsWidth + 2 * inset
        height: Theme.bannerHeight + 2 * inset
        y: lock._alertY(height)
        source: Theme.asset("popup-bg.png")
        border { left: Theme.artBorder(Theme.lockAlertsBorder, source); right: Theme.artBorder(Theme.lockAlertsBorder, source); top: Theme.artBorder(Theme.lockAlertsBorder, source); bottom: Theme.artBorder(Theme.lockAlertsBorder, source) }

        Row {
            x: lockBanner.inset + Theme.px(5)
            y: lockBanner.inset + (Theme.bannerHeight - height) / 2
            width: Theme.lockAlertsWidth - Theme.px(5)
            spacing: Theme.px(5)
            opacity: lock.bannerOpacity
            AppIcon {
                id: lockBannerIcon
                decorative: true
                size: Theme.px(22)
                showLabel: false
                color: lock.bannerColor
                glyph: lock.bannerGlyph
                source: lock.bannerIcon
            }
            Text {
                id: lockBannerText
                objectName: "lockBannerText"
                Accessible.ignored: true
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - lockBannerIcon.width - parent.spacing
                elide: Text.ElideRight
                text: lock.privatePreviews ? lock.privateText(lock.bannerAppId) : lock.bannerText
                color: Theme.text
                font.family: Theme.fontFamily
                font.weight: Theme.textWeight
                font.pixelSize: Theme.bannerFontSize
            }
        }
    }

    // The help saucer shows while the padlock is held, until it is dragged
    // out past the radius; after a release it hides a second later
    // (LockWindow::showHelp / startHideHelpTimer, kHideHelpTimeoutInMS).
    property bool helpShown: false
    Timer {
        id: hideHelp
        interval: Theme.lockHideHelpDelay
        onTriggered: lock.helpShown = false
    }

    Image {
        id: target
        anchors.horizontalCenter: parent.horizontalCenter
        // Its bottom level with the padlock's (LockWindow.cpp:449, 454).
        y: lock.height - lock.height * Theme.lockHandleOffsetRatio - height
        width: Theme.px(320)
        height: Theme.px(190)
        source: Theme.asset("screen-lock-target-scrim.png")
        visible: lock.helpShown && !lock._covered

        Text {
            anchors.horizontalCenter: parent.horizontalCenter
            y: Theme.px(40)
            text: lock.incomingCall ? qsTr("Drag up to answer") : qsTr("Drag up to unlock")
            color: Theme.text
            font.family: Theme.fontFamily
            font.pixelSize: Theme.lockHelpFontSize
            font.bold: true
        }
    }

    Image {
        id: padlock
        objectName: "padlock"
        // Not over the unlock panel (LockWindow.cpp:1053), nor in dock mode.
        visible: !lock._covered && !lock.dockMode
        width: Theme.lockPadlockSize
        height: Theme.lockPadlockSize
        source: Theme.asset((lock.incomingCall ? "screen-lock-incoming-call-" : "screen-lock-padlock-")
                            + (drag.pressed ? "on.png" : "off.png"))

        readonly property real homeX: (lock.width - width) / 2
        // Rests 10% of the screen height above the bottom (LockWindow.cpp:81, 454).
        readonly property real homeY: lock.height - lock.height * Theme.lockHandleOffsetRatio - height
        // Centred on the finger while held.
        property point finger: Qt.point(homeX + width / 2, homeY + height / 2)
        x: drag.pressed ? finger.x - width / 2 : homeX
        y: drag.pressed ? finger.y - height / 2 : homeY

        // Dragged out of the saucer (146 px, LockWindow.cpp:89) and above
        // where it rests.
        function outside(p) {
            var dx = p.x - (homeX + width / 2), dy = p.y - (homeY + height / 2);
            return dx * dx + dy * dy > Theme.lockUnlockDistance * Theme.lockUnlockDistance && dy < 0;
        }

        MouseArea {
            id: drag
            anchors.fill: parent
            preventStealing: true
            // For a screen reader: the padlock is the unlock button (its
            // press is the drag out of the saucer), as iOS's lock screen
            // offers "Unlock".
            Accessible.role: Accessible.Button
            Accessible.name: lock.incomingCall ? qsTr("Answer") : qsTr("Unlock")
            Accessible.description: lock.incomingCall ? qsTr("Drag the handle up to answer") : qsTr("Drag the padlock up to unlock")
            Accessible.focusable: true
            Accessible.onPressAction: lock.requestUnlock()
            onPressed: { hideHelp.stop(); lock.helpShown = true; }
            onPositionChanged: (m) => {
                var p = mapToItem(lock, m.x, m.y);
                padlock.finger = p;
                lock.helpShown = lock.incomingCall || !padlock.outside(p);
            }
            // LockWindow::handlePenUpStateNormal: back home at once.
            onReleased: (m) => {
                var p = mapToItem(lock, m.x, m.y);
                if (padlock.outside(p))
                    lock.requestUnlock();
                if (!lock.incomingCall)
                    hideHelp.restart();
            }
            onCanceled: if (!lock.incomingCall) hideHelp.restart()
        }
    }

    // The fingerprint's note: a failed read, or why the passcode is needed
    // in place of a finger; under the padlock, or under the panel.
    Row {
        id: fingerprintNoteRow
        objectName: "fingerprintNote"
        readonly property string text: lock.fingerprintNote !== "" ? lock.fingerprintNote : lock.fingerprintRequiredText
        property real shakeOffset: 0
        visible: lock.locked && !lock.dockMode && text !== "" && lock.dialogState === "" && !lock.helpShown
        spacing: Theme.px(8)
        x: Theme.centred(lock.width, width) + shakeOffset
        // Under the padlock (the dashboard and the banner are above it).
        y: Math.min(lock.height - height - Theme.px(8),
                    unlockPanel.shown ? unlockPanel.y + unlockPanel.height + Theme.px(8) : padlock.homeY + padlock.height + Theme.px(14))
        FingerprintGlyph {
            anchors.verticalCenter: parent.verticalCenter
            width: Theme.px(22)
            height: Theme.px(22)
            color: lock.fingerprintNote !== "" && lock.fingerprintNote.indexOf(qsTr("Not recognized")) === 0 ? "#ff6b5e" : Theme.text
        }
        Text {
            objectName: "fingerprintNoteText"
            anchors.verticalCenter: parent.verticalCenter
            width: Math.min(implicitWidth, lock.width - Theme.px(60))
            wrapMode: Text.Wrap
            text: fingerprintNoteRow.text
            color: Theme.text
            font.family: Theme.fontFamily
            font.pixelSize: Theme.px(15)
            font.bold: true
            style: Text.Outline
            styleColor: "#80000000"
        }
        SequentialAnimation {
            id: fingerprintShake
            NumberAnimation { target: fingerprintNoteRow; property: "shakeOffset"; to: -Theme.px(10); duration: 50 }
            NumberAnimation { target: fingerprintNoteRow; property: "shakeOffset"; to: Theme.px(10); duration: 80 }
            NumberAnimation { target: fingerprintNoteRow; property: "shakeOffset"; to: -Theme.px(6); duration: 70 }
            NumberAnimation { target: fingerprintNoteRow; property: "shakeOffset"; to: 0; duration: 50 }
        }
    }

    // ---- PIN / password (uiComponents/UnlockPanel) -----------------------------

    UnlockPanel {
        id: unlockPanel
        objectName: "unlockPanel"
        property bool shown: false
        // A password (not a PIN) is typed on the virtual keyboard: faded in,
        // the panel is its input client (UnlockPanel.qml onOpacityChanged ->
        // requestFocusChange -> LockWindow::slotPinPanelFocusRequest,
        // LockWindow.cpp:1540-1554).
        readonly property bool inputClient: shown && !isPINEntry && opacity === 1
        // Centred (LockWindow.cpp:479). Sideways, where the stacked panel
        // is taller than the room under the status bar, it lays itself out
        // side by side (UnlockPanel.qml) and centres in that room.
        availableWidth: lock.sideways ? lock.width - Theme.px(16) : 0
        availableHeight: lock.sideways ? lock.height - Theme.statusBarHeight : 0
        // (Where anchors.centerIn put it: Theme.centred.)
        x: Theme.centred(lock.width, width)
        y: sideBySide ? Math.round(Theme.statusBarHeight + Math.max(0, (lock.height - Theme.statusBarHeight - height) / 2))
                      : Theme.centred(lock.height, height)
        opacity: shown ? 1 : 0
        visible: shown || opacity > 0
        enabled: shown
        // A PIN asked for to unlock, its length known: no Done (the
        // owner's change, UnlockPanel). Not a new PIN (a policy's).
        autoSubmitLength: lock.setupNew === "" && lock._lockMode === "pin" ? lock._pinLength : 0
        // Shown, it takes the keys, however it was opened (the original
        // took the focus as it faded in, UnlockPanel.qml onOpacityChanged);
        // hidden, what was typed goes.
        onShownChanged: {
            if (shown)
                forceActiveFocus();
            else
                clear();
        }
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        emergencyAvailable: lock.emergencyAvailable
        // LockWindow::slotCancelPasswordEntry: locked again, the new
        // passcode forgotten.
        onEntryCanceled: { shown = false; lock._resetSecurityStates(); }
        onPasswordSubmitted: (password, isPIN) => lock._submit(password, isPIN)
        onEmergencyRequested: lock.emergencyRequested()
    }

    // ---- The security policy's dialog (uiComponents/MessageDialog) ----------------
    // Its bottom at the centre of the screen (LockWindow::showDialog,
    // :2114-2122); faded in and out over lockFadeDuration.
    MessageDialog {
        id: messageDialog
        readonly property bool shown: lock.locked && lock.dialogState !== ""
        anchors.horizontalCenter: parent.horizontalCenter
        y: Math.max(Theme.statusBarHeight, lock.height / 2 - height)
        opacity: shown ? 1 : 0
        visible: opacity > 0
        enabled: shown
        Behavior on opacity { NumberAnimation { duration: Theme.lockFadeDuration } }
        onButton1Pressed: lock._dialogButton(1)
        onButton2Pressed: lock._dialogButton(2)
        onButton3Pressed: lock._dialogButton(3)
    }
}
