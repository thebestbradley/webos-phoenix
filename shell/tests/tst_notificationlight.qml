// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The notification light (docs/CLICKS-COMMUNICATOR.md, 2): LunaSysMgr's LED
// throbber (CoreNaviManager.cpp:444-660) and Phoenix's colours and
// patterns. NotificationLight.js's rules, then the shell's state over the
// simulator's window source: which notifications light it, the screen on
// or off, unlocking, the colours in turn, quiet hours and Blink
// Notifications.
// Run: qmltestrunner -import qml -import ../build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Native
import Phoenix.Shell
import Phoenix.Sim
import "../qml/Phoenix/Shell/NotificationLight.js" as Light
import "../qml/Phoenix/Shell/NotificationStacks.js" as Stacks

Item {
    id: root
    width: 320
    height: 480

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "phone"
        source: SimWindowSource { id: windows }
        system: SimSystemStatus { id: sys }
    }

    Canvas {
        id: canvas
        width: 16
        height: 16
        property string fill: "#000000"
        // Paints finished: a test waits for its own, not for one before it.
        property int paints: 0
        onPainted: paints++
        onPaint: {
            var ctx = getContext("2d");
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);
            ctx.fillStyle = fill;
            ctx.fillRect(4, 4, 8, 8);
        }
    }

    TestCase {
        name: "NotificationLight"
        when: windowShown

        readonly property var light: shell.notificationLight

        function state(extra) {
            var s = { settings: Light.settings({}), requests: [], displayOff: true, suppressed: false, quiet: false,
                      outdoor: false, charging: false, batteryPercent: 80, charged: false };
            for (var k in extra)
                s[k] = extra[k];
            return s;
        }

        function init() {
            shell.unlock();
            windows.notifications.clear();
            sys.notificationLight = {};
            sys.charging = false;
            sys.batteryPercent = 76;
            sys.ringerSwitch = "up";
            light.seen();
            light.suppressed = false;
            light.now = new Date(2026, 10, 29, 12, 0);
        }
        function cleanup() {
            shell.unlock();
            windows.notifications.clear();
            sys.notificationLight = {};
            light.seen();
        }

        // ---- The original ---------------------------------------------------------------

        // Only while the display is off (startStandbyLeds, :573), the
        // original's double pulse (ledDoublePulse(b, 150, 100, 100, 3000),
        // :577-580) at 50 (100 outdoors, :544-570).
        function test_originalThrobber() {
            var req = [{ appId: "org.webosphoenix.messaging", color: "#00ff00" }];
            compare(Light.program(state({ requests: req, displayOff: false })).entries.length, 0, "not with the screen on");
            var p = Light.program(state({ requests: req }));
            compare(p.entries.length, 1);
            compare(p.brightness, 0.5, "50 indoors");
            compare(JSON.stringify(p.entries[0].steps),
                    JSON.stringify([[0, 150], [1, 100], [1, 150], [0, 100], [0, 150], [1, 100], [1, 150], [0, 3000]]),
                    "two quick pulses, then three seconds dark");
            compare(Light.program(state({ requests: req, outdoor: true })).brightness, 1, "100 outdoors");
            compare(Light.program(state({ requests: [] })).entries.length, 0, "nothing pending: off");
        }

        // BlinkNotifications off: no throbber (Preferences.cpp:577-582, :543);
        // LEDThrobberEnabled off: the light at all; the kill switch's hook.
        function test_preferencesTurnItOff() {
            var req = [{ appId: "org.webosphoenix.messaging", color: "#00ff00" }];
            compare(Light.program(state({ requests: req, settings: Light.settings({ blink: false }) })).entries.length, 0,
                    "Blink Notifications off");
            compare(Light.program(state({ requests: req, settings: Light.settings({ enabled: false }) })).entries.length, 0,
                    "the light off");
            compare(Light.program(state({ requests: req, suppressed: true })).entries.length, 0, "suppressed (the kill switch)");
            compare(Light.program(state({ requests: req, quiet: true })).entries.length, 0, "quiet");
        }

        // ---- Phoenix's colours and patterns -------------------------------------------

        function test_patternsByKind() {
            compare(Light.kindOf("org.webosphoenix.phone", ""), "missedCall");
            compare(Light.kindOf("org.webosphoenix.messaging", ""), "message");
            compare(Light.kindOf("com.palm.app.email", ""), "message");
            compare(Light.kindOf("org.webosphoenix.calendar", ""), "reminder");
            compare(Light.kindOf("com.palm.app.clock", ""), "reminder");
            compare(Light.kindOf("org.example.app", ""), "other");
            compare(Light.kindOf("org.example.app", "message"), "message", "the sender names it");
            compare(Light.kindOf("org.example.app", "charging"), "other", "not a battery kind from an app");
            var p = Light.program(state({ requests: [{ appId: "org.webosphoenix.phone", color: "#ff0000" }] }));
            compare(p.entries[0].kind, "missedCall");
            compare(p.entries[0].steps.filter(function (s) { return s[0] === 1; }).length, 6, "three pulses for a call");
            compare(Light.cycleMs(Light.stepsFor("reminder")), 4000, "a reminder's breath");
            // A kind turned off does not light it.
            var off = Light.settings({ patterns: { missedCall: false } });
            compare(Light.program(state({ settings: off, requests: [{ appId: "org.webosphoenix.phone" }] })).entries.length, 0);
        }

        // Several pending: each colour in turn, oldest first, each once.
        function test_cyclingColours() {
            var reqs = [{ appId: "org.webosphoenix.messaging", color: "#800080" },
                        { appId: "org.example.whatsapp", color: "#00ff00" },
                        { appId: "org.webosphoenix.messaging", color: "#800080" },
                        { appId: "org.webosphoenix.phone", color: "#800080" }];
            var p = Light.program(state({ requests: reqs }));
            compare(p.entries.map(function (e) { return e.color + " " + e.kind; }).join(", "),
                    "#800080 message, #00ff00 other, #800080 missedCall");
            // The drawing goes through them: the first, then the second.
            var first = Light.cycleMs(p.entries[0].steps);
            compare(Light.sample(p, 200).color, "#800080");
            compare(Light.sample(p, first + 200).color, "#00ff00");
            compare(Light.sample(p, 0).level, 0, "starts dark");
            fuzzyCompare(Light.sample(p, 150).level, 0.5, 0.01, "at the top of the pulse, at the brightness");
        }

        // The contact's colour first, then the user's for the app, then the
        // icon's, then white.
        function test_colourOrder() {
            var icon = function (appId) { return appId === "org.example.app" ? "#3366ff" : ""; };
            compare(Light.colorFor("org.example.app", "#AA00AA", { "org.example.app": "#00ff00" }, icon), "#aa00aa");
            compare(Light.colorFor("org.example.app", "", { "org.example.app": "#0f0" }, icon), "#00ff00");
            compare(Light.colorFor("org.example.app", "", {}, icon), "#3366ff");
            compare(Light.colorFor("org.example.other", "", {}, icon), "#ffffff");
            compare(Light.colorFor("org.example.app", "purple", {}, null), "#ffffff", "only #rrggbb");
        }

        function test_iconColour() {
            // Waits for this paint (CI's macOS read the canvas before it,
            // 29 Nov 2026): "available" was already true from the first
            // paint, and a fixed wait measured the runner, not the canvas.
            tryVerify(function () { return canvas.available; });
            var before = canvas.paints;
            canvas.fill = "#d02020";
            canvas.requestPaint();
            tryVerify(function () { return canvas.paints > before; }, 5000, "the red paint landed");
            var c = ImageTools.dominantColor(canvas.toDataURL("image/png"));
            // The red, not the white, at full value (the edges blend a little).
            compare(c.slice(0, 3), "#ff", c);
            verify(parseInt(c.slice(3, 5), 16) < 0x60 && c.slice(3, 5) === c.slice(5, 7), c);
            compare(ImageTools.dominantColor("/nonexistent.png"), "", "unreadable");
        }

        function test_battery() {
            compare(Light.program(state({ batteryPercent: 8 })).entries[0].color, Light.BATTERY_COLOR, "low: red");
            compare(Light.program(state({ batteryPercent: 8, charging: true })).entries.length, 0, "not on the charger");
            compare(Light.program(state({ batteryPercent: 40, charging: true })).entries.length, 0, "charging: off by default");
            var on = Light.settings({ patterns: { charging: true } });
            var c = Light.program(state({ settings: on, batteryPercent: 40, charging: true }));
            compare(c.entries[0].color, Light.CHARGING_COLOR);
            compare(c.entries[0].steps.length, 0, "steady");
            compare(Light.program(state({ settings: on, batteryPercent: 100, charging: true, charged: true })).entries[0].color,
                    Light.CHARGED_COLOR, "green when full");
            var offFull = Light.settings({ patterns: { charging: true }, chargedColor: "off" });
            compare(Light.program(state({ settings: offFull, batteryPercent: 100, charging: true, charged: true })).entries.length, 0,
                    "or off");
            var p = Light.program(state({ settings: on, charging: true, requests: [{ appId: "org.webosphoenix.messaging" }] }));
            compare(p.entries[0].kind, "message", "notifications before the charger");
        }

        function test_quietHours() {
            var q = { enabled: true, start: "22:00", end: "07:00" };
            verify(Light.inQuietHours(q, new Date(2026, 0, 1, 23, 30)));
            verify(Light.inQuietHours(q, new Date(2026, 0, 1, 6, 59)));
            verify(!Light.inQuietHours(q, new Date(2026, 0, 1, 7, 0)));
            verify(!Light.inQuietHours(q, new Date(2026, 0, 1, 12, 0)));
            verify(Light.inQuietHours({ enabled: true, start: "12:00", end: "13:00" }, new Date(2026, 0, 1, 12, 30)));
            verify(!Light.inQuietHours({ enabled: false, start: "00:00", end: "23:59" }, new Date(2026, 0, 1, 12, 30)));
        }

        // ---- The shell -----------------------------------------------------------------

        function test_notificationWithTheScreenOff() {
            windows.notify("org.webosphoenix.messaging", "Ana", "Lunch?", {}, { group: "t1", lightColor: "#8000ff" });
            tryCompare(light, "pending", 1);
            compare(light.program.entries.length, 0, "the screen is on");
            shell.display.turnOff();
            tryCompare(shell.display, "state", "off");
            compare(light.program.entries.length, 1, "off: it pulses");
            compare(light.program.entries[0].color, "#8000ff", "in the contact's colour");
            compare(light.program.entries[0].kind, "message");
            compare(windows.notificationLightProgram.entries[0].color, "#8000ff", "the window source has it");
            // A second app's: both, in turn.
            windows.notify("org.webosphoenix.phone", "Ben", "Missed call", {}, { group: "missed-calls", lightColor: "" });
            tryCompare(light, "pending", 2);
            compare(light.program.entries.length, 2);
            compare(light.program.entries[1].kind, "missedCall");
            // The screen on: stopped, the requests kept (:615-616).
            shell.display.turnOn();
            compare(light.program.entries.length, 0);
            compare(light.pending, 2);
            // Unlocked: seen, cleared (:648-649); off again, dark.
            shell.lock();
            shell.unlock();
            compare(light.pending, 0);
            shell.display.turnOff();
            tryCompare(shell.display, "state", "off");
            compare(light.program.entries.length, 0, "seen: not again");
        }

        // A layer pushed on a stack is new content again (DashboardContent.js:126):
        // to the back of the queue; a dismissed row takes its request away.
        function test_rowsComeAndGo() {
            windows.notify("org.webosphoenix.messaging", "Ana", "1", {}, { group: "t1" });
            windows.notify("org.webosphoenix.calendar", "Dentist", "10:00", {}, {});
            tryCompare(light, "pending", 2);
            compare(light.requests[0].appId, "org.webosphoenix.messaging");
            light.seen();
            wait(5);
            windows.notify("org.webosphoenix.messaging", "Ana", "2", {}, { group: "t1" });
            tryCompare(light, "pending", 1);
            compare(light.requests[0].appId, "org.webosphoenix.messaging", "the pushed layer lights it again");
            windows.notifications.remove(0);
            tryCompare(light, "pending", 0);
        }

        // Live activities (a download) never light it.
        function test_ongoingDoesNot() {
            windows.setOngoing("org.webosphoenix.files", { id: "dl", title: "Downloading", body: "", progress: 10 });
            wait(20);
            compare(light.pending, 0);
        }

        // PalmSystem.addNewContentIndicator / removeNewContentIndicator.
        function test_newContentIndicators() {
            windows.newContentIndicator("com.palm.app.email", "nci1-1", true);
            compare(light.pending, 1);
            compare(light.requests[0].kind, "message");
            windows.newContentIndicator("com.palm.app.email", "nci1-1", false);
            compare(light.pending, 0);
        }

        // A page's indicators go with it, as a window's request did: gone
        // (closed) or loading anew (a reload).
        function test_indicatorsGoWithTheirPage() {
            windows._deviceMessage("pTest1", "com.palm.app.email", "newContent", { op: "add", id: "nci1" });
            windows._deviceMessage("pTest1", "com.palm.app.email", "newContent", { op: "add", id: "nci2" });
            compare(light.pending, 2);
            windows._pageGone("pTest1");
            compare(light.pending, 0, "the page gone: its requests too");
            windows._deviceMessage("pTest2", "com.palm.app.email", "newContent", { op: "add", id: "nci3" });
            compare(light.pending, 1);
            windows._releaseIndicators("pTest2");
            compare(light.pending, 0, "a reload: the old document's");
            windows._pageGone("pTest2");
            compare(light.pending, 0);
        }

        // The last dashboard gone with no popup alert: every request
        // cleared (DashboardWindowManager.cpp:948-952).
        function test_lastDashboardClearsAll() {
            windows.newContentIndicator("com.palm.app.email", "nci9", true);
            windows.notify("org.webosphoenix.messaging", "Ana", "Hi", {}, {});
            tryCompare(light, "pending", 2);
            windows.notifications.remove(0);
            tryCompare(light, "pending", 0);
        }

        // A layer popped from a stack: the request takes the new top's
        // colour where it is, and is no newer than it was.
        function test_popKeepsTheTopsColour() {
            windows.notify("org.webosphoenix.phone", "Rosa", "Missed call", {}, { group: "missed-calls", lightColor: "#ff0000" });
            windows.notify("org.webosphoenix.messaging", "Ana", "Hi", {}, { lightColor: "#00ff00" });
            wait(5);
            windows.notify("org.webosphoenix.phone", "Blai", "Missed call", {}, { group: "missed-calls", lightColor: "#0000ff" });
            tryVerify(function () { return light.requests.length === 2 && light.requests[1].color === "#0000ff"; },
                      1000, "the pushed layer: new content, at the back");
            Stacks.pop(windows.notifications, 0);
            tryVerify(function () { return light.requests.length === 2 && light.requests[1].color === "#ff0000"; },
                      1000, "the top's colour again");
            compare(light.requests[1].kind, "missedCall");
            compare(light.requests[0].color, "#00ff00", "the order kept");
            // Seen before the pop: still seen after it.
            light.seen();
            windows.notify("org.webosphoenix.phone", "Blai", "Missed call", {}, { group: "missed-calls", lightColor: "#0000ff" });
            tryCompare(light, "pending", 1);
            light.seen();
            Stacks.pop(windows.notifications, 0);
            wait(20);
            compare(light.pending, 0, "a pop is not new content");
        }

        // The user's colour for an app changed: what is pending shows it.
        function test_appColourFollowsSettings() {
            windows.notify("org.webosphoenix.messaging", "Ana", "Hi", {}, {});
            tryCompare(light, "pending", 1);
            sys.notificationLight = { appColors: { "org.webosphoenix.messaging": "#123456" } };
            compare(light.requests[0].color, "#123456");
            sys.notificationLight = { appColors: { "org.webosphoenix.messaging": "#654321" } };
            compare(light.requests[0].color, "#654321");
        }

        // Power on the lock screen: seen (DisplayStates.cpp:1289-1293).
        function test_powerOnTheLockScreen() {
            windows.notify("org.webosphoenix.messaging", "Ana", "Hi", {}, {});
            tryCompare(light, "pending", 1);
            shell.lock();
            shell.display.turnOn();
            shell._buttonDown(false);
            shell._buttonUp(false);
            tryCompare(shell.display, "state", "off");
            compare(light.pending, 0);
        }

        function test_settingsAndQuiet() {
            windows.notify("org.webosphoenix.messaging", "Ana", "Hi", {}, {});
            tryCompare(light, "pending", 1);
            shell.display.turnOff();
            tryCompare(shell.display, "state", "off");
            compare(light.program.entries.length, 1);
            sys.notificationLight = { blink: false };
            compare(light.program.entries.length, 0, "Blink Notifications off");
            sys.notificationLight = { quietHours: { enabled: true, start: "11:00", end: "13:00" } };
            compare(light.program.entries.length, 0, "quiet hours");
            sys.notificationLight = { followDnd: true };
            compare(light.program.entries.length, 1);
            sys.ringerSwitch = "down";
            compare(light.program.entries.length, 0, "Do Not Disturb, followed");
            sys.ringerSwitch = "up";
            sys.notificationLight = { appColors: { "org.webosphoenix.messaging": "#123456" } };
            compare(light.program.entries.length, 1);
            light.suppressed = true;
            compare(light.program.entries.length, 0, "suppressed");
            light.suppressed = false;
            shell.display.turnOn();
        }

        function test_testPulse() {
            light.testPulse("#00ffff");
            compare(light.program.entries.length, 1, "whatever the screen");
            compare(light.program.entries[0].color, "#00ffff");
            tryVerify(function () { return light.program.entries.length === 0; }, 6000, "once through");
        }
    }
}
