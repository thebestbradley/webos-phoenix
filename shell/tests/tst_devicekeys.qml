// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Clicks Communicator's keys and switch (DeviceKeys.qml; docs/
// CLICKS-COMMUNICATOR.md 4): the kill switch is a position (applied at
// start once the preferences are in, what it did last undone when it is
// off, a new job taking over while it is on), Do Not Disturb is the ringer
// silent (the light follows it); the Prompt Key opens the Assistant
// listening, held it is push to talk, a tap stops by itself; the keys are
// known by their scan codes; the Clicks Key's shortcut (the flashlight by
// default, an app, a Just Type action, nothing).
// Run: qmltestrunner -import qml -import build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Shell
import Phoenix.Sim
import Phoenix.Native

Item {
    id: root
    width: 320
    height: 480

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "phone"
        density: 1
        virtualKeyboard: true
        source: SimWindowSource { id: windows }
        system: SimSystemStatus { id: sys }
    }

    // A device at start: its status and DeviceKeys made together.
    Component {
        id: deviceComponent
        Item {
            property alias status: st
            property alias keys: dk
            SimSystemStatus { id: st }
            DeviceKeys {
                id: dk
                system: st
                hasPromptKey: true
                hasClicksKey: true
                hasKillSwitch: true
                promptScanCode: 583 + 8
                clicksScanCode: 148 + 8
            }
        }
    }

    // Stands in for org.webosphoenix.assistant: on, and every call answered.
    QtObject {
        id: fakeAssistant
        property var calls: []
        // getSettings answers only when let go (releaseSettings), in order:
        // a slow service.
        property bool holdSettings: false
        property var held: []
        function releaseSettings() {
            var h = held;
            held = [];
            h.forEach(function (f) { f(); });
        }
        function lunaCall(uri, params, cb) {
            calls.push(uri.replace(/^.*\//, ""));
            var r = { returnValue: true, settings: { enabled: true }, threads: [], thread: { messages: [] } };
            if (holdSettings && /getSettings$/.test(uri)) {
                held.push(function () { cb(r); });
                return;
            }
            cb(r);
        }
    }
    QtObject {
        id: fakeDictation
        property bool listening: false
        property bool busy: false
        property real loudness: 0
        property string owner: ""
        property string prompt: ""
        property bool autoStop: false
        property int stops: 0
        signal stateChanged()
        signal transcribed(string text, string error)
        function start() { listening = true; stateChanged(); }
        function stop() { stops++; listening = false; busy = true; stateChanged(); }
        function cancel() { listening = false; busy = false; stateChanged(); }
    }

    SignalSpy { id: clicksSpy; target: shell.deviceKeys; signalName: "clicksPressed" }

    TestCase {
        name: "DeviceKeys"
        when: windowShown

        property var dev: null
        function device(props) {
            var d = createTemporaryObject(deviceComponent, root);
            for (var k in props || {})
                d.status[k] = props[k];
            return d;
        }

        function init() {
            shell.unlock();
            shell.closeAssistant();
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
        }

        // ---- The kill switch ------------------------------------------------------------

        function test_switchIsAPosition() {
            var d = device({ killSwitch: "off" });
            var s = d.status, k = d.keys;
            compare(k.ready, false, "not before the preferences are in");
            s.killSwitch = "on";
            compare(s.muted, false, "nothing done before they are in");
            s.killSwitch = "off";
            s.deviceKeysReady = true;
            compare(k.ready, true);
            compare(k.killSwitchFunction, "dnd", "Do Not Disturb by default");
            wait(0);
            compare(k.applied, "");
            // On: the ringer silent (Mute Sound's Key_Ringer down).
            s.killSwitch = "on";
            compare(s.muted, true);
            compare(k.applied, "dnd");
            compare(s.killSwitchApplied, "dnd", "kept for the next start");
            // The job changed while it is on: the old undone, the new done.
            s.deviceKeys = { killSwitch: "airplane" };
            tryCompare(s, "airplaneMode", true);
            compare(s.muted, false);
            compare(s.killSwitchApplied, "airplane");
            s.deviceKeys = { killSwitch: "light" };
            tryCompare(k, "lightOff", true);
            compare(s.airplaneMode, false);
            // Off: undone.
            s.killSwitch = "off";
            compare(k.lightOff, false);
            compare(k.applied, "");
            compare(s.killSwitchApplied, "");
            // Changing the job while it is off does nothing.
            s.deviceKeys = { killSwitch: "airplane" };
            wait(0);
            compare(s.airplaneMode, false);
            // An unknown job is Do Not Disturb.
            s.deviceKeys = { killSwitch: "rocket" };
            compare(k.killSwitchFunction, "dnd");
        }

        // At start the position is applied, whatever it was before.
        function test_appliedAtStart() {
            var d = device({ killSwitch: "on", deviceKeys: { killSwitch: "airplane" } });
            compare(d.status.airplaneMode, false);
            d.status.deviceKeysReady = true;
            tryCompare(d.status, "airplaneMode", true);
            compare(d.status.killSwitchApplied, "airplane");
        }
        // Turned off while the device was off: undone at start.
        function test_offAtStartUndoesTheLastBoot() {
            var d = device({ killSwitch: "off", killSwitchApplied: "airplane", airplaneMode: true,
                             deviceKeys: { killSwitch: "airplane" } });
            d.status.deviceKeysReady = true;
            tryCompare(d.status, "airplaneMode", false);
            compare(d.status.killSwitchApplied, "");
            // Off, and it had done nothing: airplane mode the user chose stays.
            var e = device({ killSwitch: "off", killSwitchApplied: "", airplaneMode: true });
            e.status.deviceKeysReady = true;
            wait(0);
            compare(e.status.airplaneMode, true);
        }
        // On, but its job changed while the device was off.
        function test_jobChangedAtStart() {
            var d = device({ killSwitch: "on", killSwitchApplied: "dnd", muted: true, deviceKeys: { killSwitch: "airplane" } });
            d.status.deviceKeysReady = true;
            tryCompare(d.status, "airplaneMode", true);
            compare(d.status.muted, false);
        }
        // A new job from the system service's report (the preferences, while
        // the status applies them and sends nothing back): its effects come
        // after, so they reach the service. Done during the report,
        // muted went unsaved, and the service later put it back on.
        function test_effectsAfterTheReport() {
            var d = device({ killSwitch: "on" });
            d.status.applyAppStatus({ deviceKeys: { killSwitch: "dnd" } });
            tryCompare(d.status, "muted", true);
            var during = [];
            var watch = function () { during.push(d.status.applyingAppStatus); };
            d.status.mutedChanged.connect(watch);
            d.status.airplaneModeChanged.connect(watch);
            d.status.applyAppStatus({ deviceKeys: { killSwitch: "airplane" } });
            tryCompare(d.status, "airplaneMode", true);
            compare(d.status.muted, false);
            compare(during, [false, false], "not while the report is applied");
            d.status.mutedChanged.disconnect(watch);
            d.status.airplaneModeChanged.disconnect(watch);
        }

        // A device without one: never touched.
        function test_noSwitch() {
            var d = device({});
            d.keys.hasKillSwitch = false;
            d.status.deviceKeysReady = true;
            d.status.killSwitch = "on";
            compare(d.status.muted, false);
        }

        // In the shell: the light stays dark with the switch on "light", and
        // Do Not Disturb (muted) quiets it when it follows Do Not Disturb.
        function test_shellLight() {
            var k = shell.deviceKeys;
            k.hasKillSwitch = true;
            sys.deviceKeys = { killSwitch: "light" };
            sys.deviceKeysReady = true;
            wait(0);
            sys.killSwitch = "on";
            compare(shell.notificationLight.suppressed, true);
            sys.killSwitch = "off";
            compare(shell.notificationLight.suppressed, false);
            sys.muted = true;
            compare(shell.notificationLight.doNotDisturb, true, "the ringer silent is Do Not Disturb");
            sys.muted = false;
            compare(shell.notificationLight.doNotDisturb, false);
            k.hasKillSwitch = false;
        }

        // Codex on #163: the switch on and holding Do Not Disturb or airplane
        // mode, the system menu's Unmute Sound or Turn off Airplane Mode
        // undid it while the switch stayed on. A switch is a position, and
        // wins while it is set, as the Pre's ringer switch kept the ringer
        // silent while it was down (NativeAlertManager.cpp:374-382): what it
        // holds, the menu shows held (not selectable) and every other way
        // in (Settings or an app through the services, the status reported
        // back, a direct change) is put back. Off, it is undone, override
        // tried or not; on at a restart, or its job changed, the new one
        // is held.
        function test_heldWhileTheSwitchIsOn() {
            var k = shell.deviceKeys;
            var menuMute = findChild(shell, "systemMenuMute");
            var menuAirplane = findChild(shell, "systemMenuAirplane");
            var ways = [
                { name: "the system menu's row", undo: function (fx) { (fx === "dnd" ? menuMute : menuAirplane).action(); } },
                { name: "the services' report (Settings, an app)", undo: function (fx) {
                      sys.applyAppStatus(fx === "dnd" ? { muted: false } : { airplaneMode: false }); } },
                { name: "a direct change", undo: function (fx) {
                      if (fx === "dnd") sys.muted = false; else sys.airplaneMode = false; } }
            ];
            function value(fx) { return fx === "dnd" ? sys.muted : sys.airplaneMode; }
            k.hasKillSwitch = true;
            try {
                ["dnd", "airplane"].forEach(function (fx) {
                    ways.forEach(function (way) {
                        var row = fx + ", " + way.name;
                        sys.killSwitch = "off";
                        sys.muted = false;
                        sys.airplaneMode = false;
                        sys.deviceKeys = { killSwitch: fx };
                        sys.deviceKeysReady = true;
                        wait(0);
                        sys.killSwitch = "on";
                        compare(value(fx), true, row + ": on");
                        way.undo(fx);
                        tryCompare(sys, fx === "dnd" ? "muted" : "airplaneMode", true, 1000, row + ": put back");
                        compare(k.held, fx, row + ": held");
                        var menuRow = fx === "dnd" ? menuMute : menuAirplane;
                        compare(menuRow.selectable, false, row + ": the menu's row is held");
                        verify(/switch/i.test(findChild(menuRow, fx === "dnd" ? "systemMenuMuteLabel" : "systemMenuAirplaneLabel").text),
                               row + ": says why");
                        // Off: undone, the override tried or not.
                        sys.killSwitch = "off";
                        compare(value(fx), false, row + ": off undoes it");
                        compare(k.held, "");
                        compare(menuRow.selectable, true, row + ": the row free again");
                        wait(50);
                        compare(value(fx), false, row + ": and stays undone");
                    });
                });
                // The job changed while it is on: the new one held, the old free.
                sys.deviceKeys = { killSwitch: "dnd" };
                wait(0);
                sys.killSwitch = "on";
                sys.deviceKeys = { killSwitch: "airplane" };
                tryCompare(k, "held", "airplane");
                compare(sys.muted, false);
                sys.muted = true;
                sys.muted = false;
                wait(50);
                compare(sys.muted, false, "no longer held");
                sys.airplaneMode = false;
                tryCompare(sys, "airplaneMode", true, 1000);
                // The light: nothing else lights it while the switch is on.
                sys.deviceKeys = { killSwitch: "light" };
                tryCompare(k, "held", "");
                compare(shell.notificationLight.suppressed, true);
                compare(sys.airplaneMode, false);
                sys.killSwitch = "off";
                compare(shell.notificationLight.suppressed, false);
            } finally {
                sys.killSwitch = "off";
                sys.deviceKeys = {};
                sys.muted = false;
                sys.airplaneMode = false;
                k.hasKillSwitch = false;
            }
        }
        // On at a restart: what it holds is held from the start.
        function test_heldAfterARestart() {
            var d = device({ killSwitch: "on", deviceKeys: { killSwitch: "dnd" }, killSwitchApplied: "dnd" });
            d.status.deviceKeysReady = true;
            tryCompare(d.status, "muted", true, 1000);
            d.status.applyAppStatus({ muted: false });
            tryCompare(d.status, "muted", true, 1000, "put back");
            compare(d.keys.held, "dnd");
            compare(d.keys.capabilities.held, "dnd", "Settings hears it is held");
        }

        // The owner, 30 November 2026: turning the switch off restores the
        // state from before it. Every job (Do Not Disturb, airplane mode,
        // the light off) x its setting on or off before the switch: on, the
        // job done and held (an undo refused, as before); off, each setting
        // back as it was, again on a second flip; and a restart while it is
        // on (a new device from what the last one kept) puts back the same.
        function test_offRestoresThePriorState() {
            // Every row runs; what went wrong is listed at the end.
            var wrong = [];
            function check(ok, what) { if (!ok) wrong.push(what); }
            function setting(st, fx) {
                return fx === "dnd" ? st.muted : fx === "airplane" ? st.airplaneMode : st.notificationLight.enabled;
            }
            function setSetting(st, fx, v) {
                if (fx === "dnd") st.muted = v;
                else if (fx === "airplane") st.airplaneMode = v;
                else st.notificationLight = { enabled: v };
            }
            function onNow(d, fx, row) {
                if (fx === "light") {
                    check(d.keys.lightOff === true, row + ": the light off");
                    return;
                }
                check(setting(d.status, fx) === true, row + ": on");
                check(d.keys.held === fx, row + ": held");
                // Undoing it while it holds stays refused.
                setSetting(d.status, fx, false);
                wait(50);
                check(setting(d.status, fx) === true, row + ": an undo put back");
            }
            function offNow(d, fx, before, row) {
                wait(50);
                check(setting(d.status, fx) === before, row + ": as it was before the switch");
                check(d.keys.applied === "" && d.keys.lightOff === false, row + ": nothing applied");
                check(d.status.killSwitchApplied === "", row + ": nothing kept as applied");
            }
            ["dnd", "airplane", "light"].forEach(function (fx) {
                [false, true].forEach(function (before) {
                    var row = fx + ", " + (before ? "on" : "off") + " before the switch";
                    // Flipped on and off, twice: the same each time.
                    var d = device({ killSwitch: "off", deviceKeys: { killSwitch: fx } });
                    setSetting(d.status, fx, before);
                    d.status.deviceKeysReady = true;
                    wait(0);
                    for (var i = 1; i <= 2; i++) {
                        var flip = row + ", flip " + i;
                        d.status.killSwitch = "on";
                        onNow(d, fx, flip);
                        d.status.killSwitch = "off";
                        offNow(d, fx, before, flip);
                        setSetting(d.status, fx, before);
                    }
                    // A restart while it is on: the next start has what this
                    // one kept (the position, the job, killSwitchApplied,
                    // killSwitchPrior and the setting, held on).
                    d.status.killSwitch = "on";
                    var kept = { killSwitch: "on", deviceKeys: { killSwitch: fx },
                                 killSwitchApplied: d.status.killSwitchApplied,
                                 muted: d.status.muted, airplaneMode: d.status.airplaneMode,
                                 notificationLight: d.status.notificationLight };
                    if (d.status.killSwitchPrior !== undefined)
                        kept.killSwitchPrior = d.status.killSwitchPrior;
                    var e = device(kept);
                    e.status.deviceKeysReady = true;
                    wait(0);
                    onNow(e, fx, row + ", after a restart");
                    e.status.killSwitch = "off";
                    offNow(e, fx, before, row + ", after a restart");
                    // Turned off while the device was off: put back at start.
                    kept.killSwitch = "off";
                    var f = device(kept);
                    f.status.deviceKeysReady = true;
                    offNow(f, fx, before, row + ", off while the device was off");
                });
            });
            compare(wrong, [], "the state from before the switch");
        }
        // The job changed while the switch is on: the old one put back as it
        // was before the switch, the new one recorded and done.
        function test_jobChangedRestoresTheOld() {
            var d = device({ killSwitch: "off", muted: true, airplaneMode: false });
            d.status.deviceKeysReady = true;
            wait(0);
            d.status.killSwitch = "on";
            d.status.deviceKeys = { killSwitch: "airplane" };
            tryCompare(d.status, "airplaneMode", true);
            compare(d.status.muted, true, "Do Not Disturb was on before the switch: stays on");
            d.status.killSwitch = "off";
            compare(d.status.airplaneMode, false);
            compare(d.status.muted, true);
        }
        // Reset All Settings while the switch is on: the reset makes its
        // own default (Do Not Disturb off, airplane mode off) the state
        // from before the switch (killSwitchPrior; the runtime's reset and
        // the device's reset service, services/reset/reset.js), so the
        // switch off gives the reset's state, not the one from before the
        // reset. While it is on, what it holds stays held.
        function test_resetAllSettingsWhileOn() {
            var rows = [{ job: "dnd", setting: "muted" }, { job: "airplane", setting: "airplaneMode" }];
            for (var i = 0; i < rows.length; i++) {
                var r = rows[i];
                var d = device({ killSwitch: "off", muted: r.job === "dnd", airplaneMode: r.job === "airplane",
                                 deviceKeys: { killSwitch: r.job } });
                d.status.deviceKeysReady = true;
                wait(0);
                d.status.killSwitch = "on";
                compare(d.status.killSwitchPrior, "on", r.job + ": on before the switch");
                // The reset, as the runtime reports it (the "preferences"
                // host message; on a device the preference itself).
                d.status.killSwitchPriorReported("off");
                compare(d.status[r.setting], true, r.job + ": still held while the switch is on");
                compare(d.status.killSwitchApplied, r.job, r.job + ": its record kept");
                compare(d.status.killSwitchPrior, "off", r.job + ": the reset's default");
                d.status.killSwitch = "off";
                compare(d.status[r.setting], false, r.job + ": off, the reset's state, not the one before it");
            }
        }
        // Not holding anything (off, or the light): a reported prior is not
        // taken, the shell's own record stays.
        function test_reportedPriorOnlyWhileHeld() {
            var d = device({ killSwitch: "off", muted: true, deviceKeys: { killSwitch: "dnd" } });
            d.status.deviceKeysReady = true;
            wait(0);
            d.status.killSwitchPriorReported("on");
            compare(d.status.killSwitchPrior, "", "off: nothing to put back");
            d.status.deviceKeys = { killSwitch: "light" };
            d.status.killSwitch = "on";
            compare(d.keys.applied, "light");
            d.status.killSwitchPriorReported("off");
            compare(d.status.killSwitchPrior, "", "the light changes no setting");
            d.status.deviceKeys = { killSwitch: "dnd" };
            tryCompare(d.keys, "applied", "dnd");
            d.status.killSwitchPriorReported("maybe");
            compare(d.status.killSwitchPrior, "on", "only on or off");
            d.status.killSwitch = "off";
            compare(d.status.muted, true, "Do Not Disturb was on before the switch");
        }

        // ---- The Prompt Key ---------------------------------------------------------------

        function overlay() { return findChild(shell, "assistantOverlay"); }

        function withAssistant(fn) {
            var ov = overlay();
            var realSource = ov.source, realDictation = ov.dictation;
            ov.source = fakeAssistant;
            ov.dictation = fakeDictation;
            shell.deviceKeys.hasPromptKey = true;
            fakeDictation.stops = 0;
            try {
                fn(ov);
            } finally {
                fakeAssistant.holdSettings = false;
                fakeAssistant.releaseSettings();
                shell.promptKey(false);
                ov.stopListening(true);
                fakeDictation.cancel();
                fakeDictation.owner = "";
                shell.closeAssistant();
                ov.source = realSource;
                ov.dictation = realDictation;
                shell.deviceKeys.hasPromptKey = false;
            }
        }

        // Held: push to talk; let go, what was said is transcribed.
        function test_promptHold() {
            withAssistant(function (ov) {
                shell.promptKey(true);
                tryCompare(ov, "open", true, 2000);
                tryCompare(ov, "listening", true, 2000);
                compare(fakeDictation.autoStop, true, "until the hold, it would stop by itself");
                tryCompare(ov, "pushToTalk", true, 1000);
                compare(fakeDictation.autoStop, false, "held: until let go");
                shell.promptKey(false);
                compare(fakeDictation.stops, 1, "let go: the recording ends");
                compare(ov.pushToTalk, false);
            });
        }
        // A tap: listening, and it stops by itself when the speaker does.
        function test_promptTap() {
            withAssistant(function (ov) {
                shell.promptKey(true);
                shell.promptKey(false);
                tryCompare(ov, "listening", true, 2000);
                compare(fakeDictation.autoStop, true);
                wait(shell.deviceKeys.holdDelay + 100);
                compare(ov.pushToTalk, false);
                compare(fakeDictation.stops, 0);
                verify(fakeDictation.listening);
            });
        }
        // Not over the lock screen (as the held launcher button).
        function test_promptLocked() {
            withAssistant(function (ov) {
                shell.lock();
                shell.promptKey(true);
                shell.promptKey(false);
                wait(100);
                compare(ov.open, false);
                shell.unlock();
            });
        }
        // The key from the keyboard, by its scan code (evdev KEY_ASSISTANT + 8).
        function test_promptScanCode() {
            withAssistant(function (ov) {
                shell.deviceKeys.promptScanCode = 583 + 8;
                KeyInjector.sendHardwareKey(shell, true, Qt.Key_unknown, 0, "", false, 583 + 8);
                compare(shell.deviceKeys.promptDown, true);
                tryCompare(ov, "listening", true, 2000);
                KeyInjector.sendHardwareKey(shell, false, Qt.Key_unknown, 0, "", false, 583 + 8);
                compare(shell.deviceKeys.promptDown, false);
                // Another scan code is not it.
                KeyInjector.sendHardwareKey(shell, true, Qt.Key_unknown, 0, "", false, 600);
                compare(shell.deviceKeys.promptDown, false);
                KeyInjector.sendHardwareKey(shell, false, Qt.Key_unknown, 0, "", false, 600);
                shell.deviceKeys.promptScanCode = 0;
            });
        }
        // ---- Asleep: the keys from the keyboard, with the screen off ----------------------
        // The touch panel and keyboard are off while asleep (UserActivity
        // stops their events); the device's own keys are not: they went
        // nowhere, so the Prompt Key could not wake the screen and the
        // Clicks Key's flashlight did nothing (#163's review).
        function key(code, down) {
            KeyInjector.sendHardwareKey(shell, down, Qt.Key_unknown, 0, "", false, code);
        }
        // The Prompt Key wakes the screen; locked, the Assistant does not
        // open (as the launcher button's hold).
        function test_promptKeyWakesTheScreen() {
            withAssistant(function (ov) {
                shell.deviceKeys.promptScanCode = 583 + 8;
                shell.display.turnOff();
                compare(shell.display.state, "off");
                key(583 + 8, true);
                compare(shell.deviceKeys.promptDown, true, "the key got through");
                compare(shell.display.state, "on", "and woke the screen");
                key(583 + 8, false);
                compare(shell.deviceKeys.promptDown, false);
                wait(50);
                compare(ov.open, !shell.locked);
                shell.unlock();
                shell.deviceKeys.promptScanCode = 0;
            });
        }
        // The Clicks Key's flashlight with the screen off: on, the screen
        // left dark (as a torch key should); an app's wakes it.
        function test_clicksKeyAsleep() {
            var k = shell.deviceKeys;
            k.hasClicksKey = true;
            k.clicksScanCode = 148 + 8;
            clicksSpy.clear();
            try {
                sys.deviceKeys = {};
                shell.display.turnOff();
                key(148 + 8, true);
                key(148 + 8, false);
                compare(clicksSpy.count, 1, "the key got through");
                compare(clicksSpy.signalArguments[0][0].kind, "flashlight");
                compare(shell.display.state, "off", "the flashlight leaves the screen dark");
                sys.deviceKeys = { clicksKey: { kind: "app", appId: "org.webosphoenix.email" } };
                key(148 + 8, true);
                key(148 + 8, false);
                compare(clicksSpy.count, 2);
                compare(shell.display.state, "on", "an app's wakes it");
                compare(windows.cards.count, shell.locked ? 0 : 1);
            } finally {
                shell.unlock();
                k.hasClicksKey = false;
                k.clicksScanCode = 0;
                sys.deviceKeys = {};
            }
        }

        // No Prompt Key on this device: nothing.
        function test_noPromptKey() {
            shell.deviceKeys.hasPromptKey = false;
            shell.promptKey(true);
            compare(shell.deviceKeys.promptDown, false);
            compare(overlay().open, false);
        }

        // ---- The Clicks Key ---------------------------------------------------------------

        function test_clicksShortcut() {
            var k = shell.deviceKeys;
            k.hasClicksKey = true;
            clicksSpy.clear();
            try {
                sys.deviceKeys = {};
                shell.clicksKey();
                compare(clicksSpy.count, 1);
                compare(clicksSpy.signalArguments[0][0].kind, "flashlight", "the flashlight by default");
                // An app: opened as the launcher opens it.
                sys.deviceKeys = { clicksKey: { kind: "app", appId: "org.webosphoenix.email" } };
                shell.clicksKey();
                tryCompare(windows.cards, "count", 1, 2000);
                compare(windows.cards.get(0).appId, "org.webosphoenix.email");
                // A Just Type action: its app with its parameter.
                sys.deviceKeys = { clicksKey: { kind: "action", appId: "org.webosphoenix.memos", params: { text: "" } } };
                shell.clicksKey();
                compare(clicksSpy.signalArguments[2][0].params.text, "");
                tryCompare(windows.cards, "count", 2, 2000);
                // Locked: the screen on, nothing opened.
                shell.lock();
                sys.deviceKeys = { clicksKey: { kind: "app", appId: "org.webosphoenix.calendar" } };
                shell.clicksKey();
                wait(50);
                compare(windows.cards.count, 2);
                shell.unlock();
                // Nothing.
                sys.deviceKeys = { clicksKey: { kind: "none" } };
                clicksSpy.clear();
                shell.clicksKey();
                compare(clicksSpy.count, 0);
                // A broken one is the flashlight.
                sys.deviceKeys = { clicksKey: { kind: "app" } };
                compare(k.clicksShortcut.kind, "flashlight");
            } finally {
                k.hasClicksKey = false;
                sys.deviceKeys = {};
            }
        }

        // ---- Under the apps' approval sheet --------------------------------------------

        // The sheet over everything waits for its answer: the Prompt Key
        // opens no Assistant under it (whose field would take the keys),
        // the Clicks Key opens no app; the flashlight still toggles.
        function test_underTheApprovalSheet() {
            var k = shell.deviceKeys;
            var sheet = shell.biometricSheet;
            k.hasClicksKey = true;
            clicksSpy.clear();
            withAssistant(function (ov) {
                try {
                    shell.biometric.prompt = { token: "t1", appId: "org.webosphoenix.passwords", reason: "Copy", fingerprint: false };
                    tryVerify(function () { return sheet.shown; });
                    shell.promptKey(true);
                    shell.promptKey(false);
                    wait(100);
                    compare(ov.open, false, "no Assistant under the sheet");
                    sys.deviceKeys = { clicksKey: { kind: "app", appId: "org.webosphoenix.email" } };
                    shell.clicksKey();
                    wait(100);
                    compare(windows.cards.count, 0, "no app under the sheet");
                    sys.deviceKeys = { clicksKey: { kind: "action", appId: "org.webosphoenix.memos", params: { text: "" } } };
                    shell.clicksKey();
                    wait(100);
                    compare(windows.cards.count, 0);
                    compare(clicksSpy.count, 2);
                } finally {
                    shell.biometric.prompt = null;
                    tryVerify(function () { return !sheet.shown; });
                    k.hasClicksKey = false;
                    sys.deviceKeys = {};
                }
            });
        }

        // Codex on #163: a hold let go before the Assistant's settings came
        // back opened it anyway, recording after the key was up, in
        // auto-stop. Every press waits on its own answer; a later press, a
        // hold's release, a lock, the approval sheet or the key's loss
        // (the window losing the keyboard) withdraws it. A tap is what a
        // hold starts, ending by itself (DeviceKeys: a tap listens until
        // the speaker stops): it still opens once the answer comes.
        function test_promptKeyWhileTheSettingsAreAsked() {
            var hold = shell.deviceKeys.holdDelay + 100;
            var rows = [
                { name: "hold let go before the answer: nothing opens, nothing records",
                  run: function (ov) { shell.promptKey(true); wait(hold); shell.promptKey(false); fakeAssistant.releaseSettings(); },
                  open: false, listening: false },
                { name: "tap let go before the answer: it opens and listens until the speaker stops",
                  run: function (ov) { shell.promptKey(true); shell.promptKey(false); fakeAssistant.releaseSettings(); },
                  open: true, listening: true, autoStop: true },
                { name: "hold still down at the answer: push to talk until let go",
                  run: function (ov) {
                      shell.promptKey(true); wait(hold); fakeAssistant.releaseSettings();
                      tryCompare(ov, "listening", true, 2000);
                      compare(fakeDictation.autoStop, false);
                      shell.promptKey(false);
                      compare(fakeDictation.stops, 1, "let go: the recording ends");
                  },
                  open: true, listening: false },
                { name: "pressed again while asked: only the second press counts",
                  run: function (ov) {
                      shell.promptKey(true); shell.promptKey(false);
                      shell.promptKey(true); wait(hold);
                      compare(fakeAssistant.held.length, 2);
                      var first = fakeAssistant.held.shift();
                      first();
                      wait(50);
                      compare(ov.open, false, "the first press's answer opens nothing");
                      shell.promptKey(false);
                      fakeAssistant.releaseSettings();
                  },
                  open: false, listening: false },
                { name: "cancelled while asked (closeAssistant): nothing opens",
                  run: function (ov) { shell.promptKey(true); shell.promptKey(false); shell.closeAssistant(); fakeAssistant.releaseSettings(); },
                  open: false, listening: false },
                { name: "locked while asked: nothing opens",
                  run: function (ov) { shell.promptKey(true); shell.promptKey(false); shell.lock(); fakeAssistant.releaseSettings(); },
                  open: false, listening: false, after: function () { shell.unlock(); } },
                { name: "the approval sheet up while asked: nothing opens",
                  run: function (ov) {
                      shell.promptKey(true); shell.promptKey(false);
                      shell.biometric.prompt = { token: "t2", appId: "org.webosphoenix.passwords", reason: "Copy", fingerprint: false };
                      tryVerify(function () { return shell.biometricSheet.shown; });
                      fakeAssistant.releaseSettings();
                  },
                  open: false, listening: false,
                  after: function () { shell.biometric.prompt = null; tryVerify(function () { return !shell.biometricSheet.shown; }); } },
                { name: "the key lost while held (the window lost the keyboard): let go",
                  run: function (ov) {
                      shell.promptKey(true); wait(hold); fakeAssistant.releaseSettings();
                      tryCompare(ov, "listening", true, 2000);
                      shell.deviceKeys.keysLost();
                      compare(shell.deviceKeys.promptDown, false);
                      compare(fakeDictation.stops, 1, "the recording ends as if let go");
                      compare(ov.pushToTalk, false);
                  },
                  open: true, listening: false },
                { name: "the key lost while held, before the answer: nothing opens",
                  run: function (ov) { shell.promptKey(true); wait(hold); shell.deviceKeys.keysLost(); fakeAssistant.releaseSettings(); },
                  open: false, listening: false }
            ];
            rows.forEach(function (row) {
                withAssistant(function (ov) {
                    fakeAssistant.holdSettings = true;
                    try {
                        row.run(ov);
                        wait(100);
                        compare(ov.open, row.open, row.name + ": open");
                        compare(fakeDictation.listening, row.listening, row.name + ": recording");
                        if (row.autoStop !== undefined)
                            compare(fakeDictation.autoStop, row.autoStop, row.name + ": auto-stop");
                    } finally {
                        if (row.after)
                            row.after();
                    }
                });
            });
        }
        // The kill switch is a position the shell sets at once (no call to
        // wait on): turned off in the same moment its job changes, and on
        // again, it ends where the switch is.
        function test_killSwitchFlippedMidChange() {
            var d = device({ killSwitch: "off" });
            var s = d.status, k = d.keys;
            s.deviceKeysReady = true;
            wait(0);
            s.killSwitch = "on";
            compare(s.muted, true);
            s.deviceKeys = { killSwitch: "airplane" };
            s.killSwitch = "off";
            wait(0);
            compare(s.muted, false);
            compare(s.airplaneMode, false);
            compare(k.applied, "");
            s.killSwitch = "on";
            compare(s.airplaneMode, true);
            compare(s.muted, false);
            compare(s.killSwitchApplied, "airplane");
        }
    }
}
