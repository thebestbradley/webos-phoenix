// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Clicks Communicator's own keys and switch (docs/CLICKS-COMMUNICATOR.md,
// 4), wherever a device's device.json says it has them (DeviceConfig
// promptKey, clicksKey, killSwitch):
//
//   Prompt Key  held, push to talk to the Assistant: the same view the
//               quick launch's held launcher button opens (Shell.openAssistant;
//               QuickLaunch.assistantRequested), listening at once. Let go
//               after the hold (holdDelay, the gesture bar's hold,
//               GestureArea.holdDelay) ends the recording and asks what was
//               said; let go before it, the Assistant goes on listening and
//               stops by itself when the speaker does, as its microphone
//               does (a tap starts what a hold starts; only the end differs).
//   Clicks Key  the user's shortcut (Settings > Screen & Lock > Keys and
//               Switch; the system preference deviceKeys.clicksKey): an
//               app, a Just Type action (a Quick Action: its app with its
//               launch parameter, as Just Type launches it, empty), or the
//               flashlight (the default: the one choice that needs no
//               set-up, and the usual job of a phone's spare key).
//   kill switch a position, not a press, as the Pre's ringer switch was:
//               luna-sysmgr kept Key_Ringer's last state
//               (InputManager::setKeyState, InputManager.cpp:801-806) and
//               answered com.palm.keys /switches/status {get} from it
//               (getKeyState, :768-777), and the ringer stayed silent for
//               as long as the switch was down (audiod's "ringer switch",
//               NativeAlertManager::actOnChanged, NativeAlertManager.cpp:
//               374-382). The switch goes through with the screen off and
//               over the lock screen, and does not wake the screen
//               (DisplayManager.cpp:3147-3165 and LockWindow.cpp:1934,1963
//               let Key_Ringer by). Its job (deviceKeys.killSwitch):
//                 "dnd"       Do Not Disturb: the sound muted, the same
//                             Key_Ringer down the system menu's Mute Sound
//                             sent (SystemMenu.cpp:900-915; system.muted),
//                             which the notification light follows too
//                 "airplane"  airplane mode (system.airplaneMode, the system
//                             menu's own row)
//                 "light"     the notification light off (lightOff ->
//                             NotificationLight.suppressed)
//               On: the job's effect on, and held while it is on: the
//               switch wins over software while set, as the ringer stayed
//               silent whatever else asked while the switch was down. The
//               system menu shows what it holds as held (not selectable,
//               "by the switch"), Settings too (keysAndSwitch.held), the
//               simulator's services refuse to undo it, and anything that
//               still does is put back (_hold). Off: what it held put back
//               as it was before the switch (the owner, 30 November 2026):
//               on records the setting first (killSwitchPrior), so Do Not
//               Disturb or airplane mode already on stays on, one that was
//               off goes off, as the ringer's silence ended with the switch
//               up. The job changed while it is on: the old one put back
//               and the new one done. At start the position is applied once
//               the preferences are in; what the switch last did and what
//               was there before are kept (killSwitchApplied,
//               killSwitchPrior), so a restart while it is on still puts
//               back the setting from before it, and a switch turned off
//               while the device was off puts it back at boot.
//
// The keys reach the shell as key events known by their scan code (the
// evdev code + 8: SystemKeys.scanCodes), the switch through phoenix-devices
// (com.palm.keys /switches "killswitch"; system.killSwitch "on"/"off").
// With the screen off the keys still go through, as Power does
// (UserActivity.passScanCodes: scanCodes): the Prompt Key wakes the
// screen (and opens the Assistant only unlocked); the Clicks Key's
// flashlight toggles with the screen left dark, an app or action wakes it
// (and opens only unlocked). The switch is no key event: UserActivity
// never sees it, so it acts asleep as awake.

import QtQuick
import Phoenix.Native

Item {
    id: keys
    visible: false

    // The system status: killSwitch ("on", "off", "" not known yet),
    // deviceKeys (the preferences; deviceKeysReady once they are in),
    // killSwitchApplied (what the switch did last), killSwitchPrior (the
    // setting it turned on, as it was before: "on", "off", "" none),
    // muted, airplaneMode.
    property var system: null
    property bool hasPromptKey: false
    property bool hasClicksKey: false
    property bool hasKillSwitch: false
    // The keys' scan codes (DeviceConfig promptKey.scanCode, ...; 0 none).
    property int promptScanCode: 0
    property int clicksScanCode: 0
    // What the device has, for Settings (com.palm.systemmanager
    // getSystemStatus keysAndSwitch: Screen & Lock shows Keys and Switch).
    // held: what the switch holds now ("dnd", "airplane", "" nothing),
    // for Settings to show its controls held.
    readonly property var capabilities: ({ promptKey: hasPromptKey, clicksKey: hasClicksKey, killSwitch: hasKillSwitch, held: held })
    // The gesture bar's hold (GestureArea.holdDelay): the same time makes
    // a press a hold.
    property int holdDelay: 400

    // The Prompt Key: down (the Assistant opens, listening), held past
    // holdDelay (push to talk), let go (held: whether it was a hold).
    signal promptPressed
    signal promptHeld
    signal promptReleased(bool held)
    // The Clicks Key pressed: its shortcut, {kind, appId, params}.
    signal clicksPressed(var shortcut)

    // ---- The preferences --------------------------------------------------------------
    readonly property var prefs: system && system.deviceKeys && typeof system.deviceKeys === "object" ? system.deviceKeys : ({})
    readonly property var functions: ["dnd", "airplane", "light"]
    readonly property string killSwitchFunction: functions.indexOf(prefs.killSwitch) >= 0 ? prefs.killSwitch : "dnd"
    readonly property var clicksShortcut: _shortcut(prefs.clicksKey)
    function _shortcut(s) {
        if (!s || typeof s !== "object")
            return { kind: "flashlight" };
        if (s.kind === "app" && typeof s.appId === "string" && s.appId !== "")
            return { kind: "app", appId: s.appId };
        if (s.kind === "action" && typeof s.appId === "string" && s.appId !== "")
            return { kind: "action", appId: s.appId, params: s.params && typeof s.params === "object" ? s.params : {} };
        if (s.kind === "none")
            return { kind: "none" };
        return { kind: "flashlight" };
    }

    // ---- The Prompt Key ---------------------------------------------------------------
    property bool promptDown: false
    property bool _held: false
    function promptKey(down) {
        if (!hasPromptKey || down === promptDown)
            return;
        promptDown = down;
        if (down) {
            _held = false;
            holdTimer.restart();
            promptPressed();
        } else {
            holdTimer.stop();
            var held = _held;
            _held = false;
            promptReleased(held);
        }
    }
    // The key's release may never come: the shell's window lost the
    // keyboard (another window, the application inactive) with it down.
    // Then it is let go, so a push to talk does not record on and on.
    function keysLost() {
        if (promptDown)
            promptKey(false);
    }
    Connections {
        target: Qt.application
        function onStateChanged() {
            if (Qt.application.state !== Qt.ApplicationActive)
                keys.keysLost();
        }
    }
    Timer {
        id: holdTimer
        interval: keys.holdDelay
        onTriggered: {
            keys._held = true;
            keys.promptHeld();
        }
    }

    // ---- The Clicks Key ---------------------------------------------------------------
    function clicksKey() {
        if (hasClicksKey && clicksShortcut.kind !== "none")
            clicksPressed(clicksShortcut);
    }

    // The keys' scan codes this device has (UserActivity lets them through
    // with the screen off).
    readonly property var scanCodes: [hasPromptKey ? promptScanCode : 0, hasClicksKey ? clicksScanCode : 0]
                                     .filter(function (c) { return c > 0; })
    // The keys from the keyboard, whatever has the focus.
    SystemKeys {
        scanCodes: keys.scanCodes
        onScanPressed: (code, autoRepeat) => {
            if (autoRepeat)
                return;
            if (code === keys.promptScanCode)
                keys.promptKey(true);
            else if (code === keys.clicksScanCode)
                keys.clicksKey();
        }
        onScanReleased: (code, autoRepeat) => {
            if (!autoRepeat && code === keys.promptScanCode)
                keys.promptKey(false);
        }
    }

    // ---- The kill switch --------------------------------------------------------------
    readonly property string position: system && (system.killSwitch === "on" || system.killSwitch === "off") ? system.killSwitch : ""
    readonly property bool killSwitchOn: position === "on"
    readonly property bool ready: hasKillSwitch && position !== "" && !!system && system.deviceKeysReady === true
    // What the switch has in effect now ("" nothing).
    property string applied: ""
    readonly property bool lightOff: applied === "light"
    // A setting the switch holds while it is on (the light is the
    // shell's own: nothing else lights it).
    readonly property string held: applied === "dnd" || applied === "airplane" ? applied : ""
    property bool _started: false

    function _effect(fn, on) {
        if (!system)
            return;
        if (fn === "dnd" && system.muted !== on)
            system.muted = on;
        else if (fn === "airplane" && system.airplaneMode !== on)
            system.airplaneMode = on;
        // "light": lightOff, from applied.
    }
    // The setting a job turns on (the light is the shell's own: none).
    function _setting(fn) {
        if (fn === "dnd")
            return system.muted === true;
        if (fn === "airplane")
            return system.airplaneMode === true;
        return null;
    }
    // On: what the setting was before is recorded first
    // (killSwitchPrior: "on", "off"; "" for the light, which changes no
    // setting), kept across a restart with killSwitchApplied, then the
    // job is done.
    function _switchOn(fn) {
        var was = _setting(fn);
        var prior = was === null ? "" : (was ? "on" : "off");
        if (system.killSwitchPrior !== prior)
            system.killSwitchPrior = prior;
        _effect(fn, true);
    }
    // Off: each setting put back as it was before the switch (the owner,
    // 30 November 2026): one already on stays on. Not known ("": kept by
    // a shell before the prior was recorded), it is undone, as before.
    function _switchOff(fn) {
        if (system.killSwitchPrior !== "on")
            _effect(fn, false);
        if (system.killSwitchPrior !== "")
            system.killSwitchPrior = "";
    }
    function _apply() {
        if (!ready)
            return;
        var want = killSwitchOn ? killSwitchFunction : "";
        if (!_started) {
            // At start: whatever the switch did before (killSwitchApplied)
            // and is no longer wanted is put back as it was
            // (killSwitchPrior); what is wanted is done, even if it seems
            // so already (it is a state). On at the last start too, the
            // prior recorded then is kept: the setting now is the switch's.
            _started = true;
            var before = typeof system.killSwitchApplied === "string" && functions.indexOf(system.killSwitchApplied) >= 0
                ? system.killSwitchApplied : "";
            if (typeof system.killSwitchPrior !== "string" || ["on", "off", ""].indexOf(system.killSwitchPrior) < 0)
                system.killSwitchPrior = "";
            if (before !== "" && before !== want)
                _switchOff(before);
            applied = want;
            if (want !== "" && want === before)
                _effect(want, true);
            else if (want !== "")
                _switchOn(want);
        } else if (want !== applied) {
            if (applied !== "")
                _switchOff(applied);
            applied = want;
            if (want !== "")
                _switchOn(want);
        }
        if (system.killSwitchApplied !== applied)
            system.killSwitchApplied = applied;
    }
    // The preferences arrive while the status applies what the system
    // service reported (SimSystemStatus.applyingAppStatus,
    // LsmSystemStatus._applying), when its own changes are not sent back
    // or saved: what they make the switch do waits until that is over, or
    // muted and airplaneMode changed here never reached the system service,
    // which later put its stale muted back.
    // What it holds, put back when anything else (the system menu, the
    // services' report of a change Settings or an app made, the ringer)
    // undoes it while it is on. Later: a report being applied is over
    // first (as above), so the change goes back to the system service.
    function _hold() {
        if (!system)
            return;
        if (held === "dnd" && system.muted !== true)
            system.muted = true;
        else if (held === "airplane" && system.airplaneMode !== true)
            system.airplaneMode = true;
    }
    Connections {
        target: keys.system
        ignoreUnknownSignals: true
        function onMutedChanged() { if (keys.held === "dnd") Qt.callLater(keys._hold); }
        function onAirplaneModeChanged() { if (keys.held === "airplane") Qt.callLater(keys._hold); }
    }
    onReadyChanged: Qt.callLater(_apply)
    onKillSwitchFunctionChanged: Qt.callLater(_apply)
    onKillSwitchOnChanged: _apply()
    Component.onCompleted: Qt.callLater(_apply)
}
