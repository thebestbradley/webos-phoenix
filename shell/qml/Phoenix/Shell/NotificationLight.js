// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The notification light: what it shows, as pure functions (the shell's
// NotificationLight.qml keeps the state; the tests call these directly).
//
// The original is LunaSysMgr's LED throbber (CoreNaviManager.cpp:444-600,
// CoreNaviLeds.cpp:208-221):
//   - What lights it: a "new content" request, one per window that asked
//     (WebAppMgrProxy::onNewContentEvent, WebAppMgrProxy.cpp:380-393 ->
//     addStandbyRequest / removeStandbyRequest, CoreNaviManager.cpp:450-489).
//     Every Enyo dashboard asks while it has unread layers (enyo-1.0
//     dashboard-window/DashboardContent.js:73, 104, 126, 141-152: on
//     create, again whenever its layers grow, none once they are gone);
//     enyo.windows.openPopup(..., throb) asks for a popup alert
//     (palm/system/windows/windows.js:180-188); a Mojo stage, through
//     indicateNewContent. A banner alone never did.
//   - When: only while the display is off (startStandbyLeds, :573; on
//     DISPLAY_SIGNAL_OFF and _DOCK, :604-628), with Blink Notifications on
//     (the BlinkNotifications preference is what it reads,
//     Preferences.cpp:577-582, into ledThrobberEnabled, :543). The screen
//     coming on stops it and keeps the requests (:615-616); unlocking the
//     screen, or Power pressed on the lock screen, clears them all
//     (:648-649; DisplayStates.cpp:1289-1293), so the light means "unseen
//     since you last unlocked".
//   - How: ledDoublePulse(brightness, pulseRamp 150, pulseDuration 100,
//     pulseDelay 100, repeatDelay 3000) on the centre LED or the whole
//     light bar (:576-581): two quick pulses, then three seconds dark,
//     again until stopped. Brightness 100 outdoors (the light sensor's
//     ALS_REGION_OUTDOOR), else 50 (:544-570; its night-time 15 / 25 is
//     dead code: `tm_hour > 6 || tm_hour < 22` is always true, :555).
//
// Phoenix's additions (docs/CLICKS-COMMUNICATOR.md, 2): a colour per app
// (its icon's, or the user's) and per contact (Contacts), a pattern per
// kind, several pending cycling through their colours, the battery's low
// and charging indications, quiet hours and Do Not Disturb, and one
// "suppressed" state for the kill switch (lane 4).
//
// A program, what the shell hands the light (the simulator's drawing, or
// phoenix-devices' com.palm.display/phoenix/light on a device):
//   {entries: [{color: "#rrggbb", kind, steps: [[level 0-1, ms], ...]}],
//    brightness: 0-1}
// Each entry runs once and the next follows (one entry: again and again);
// steps are the kernel's pattern trigger's (Documentation/leds/
// ledtrig-pattern.rst): the level at each step's start, moving linearly
// to the next step's over its ms. No steps: steady. No entries: off.

.pragma library

var KINDS = ["missedCall", "message", "reminder", "other", "battery", "charging"];

// Every kind lights it but charging, which Clicks describes as optional
// (and the Pre never showed): off until the user turns it on.
var DEFAULT_PATTERNS = { missedCall: true, message: true, reminder: true, other: true, battery: true, charging: false };

var DEFAULT_COLOR = "#ffffff";
var BATTERY_COLOR = "#ff3b30";
var CHARGING_COLOR = "#ffb000";
var CHARGED_COLOR = "#34c759";
// Below this, without a charger: the low battery's blink (the status bar's
// own warning colour starts there too).
var LOW_BATTERY = 10;

// ledDoublePulse(b, 150, 100, 100, 3000) (CoreNaviManager.cpp:577-580):
// up 150 ms, held 100, down 150, 100 dark, again, then 3000 dark.
function _pulses(n) {
    var s = [];
    for (var i = 0; i < n; ++i) {
        s.push([0, 150], [1, 100], [1, 150]);
        s.push([0, i < n - 1 ? 100 : 3000]);
    }
    return s;
}
var STEPS = {
    // The original's, for a message and for anything not told apart.
    message: _pulses(2),
    other: _pulses(2),
    // Phoenix: three pulses, a call.
    missedCall: _pulses(3),
    // Phoenix: one slow breath, a reminder or an alarm.
    reminder: [[0, 600], [1, 400], [1, 600], [0, 2400]],
    // Phoenix: one short blink every five seconds.
    battery: [[0, 100], [1, 150], [1, 100], [0, 4650]],
    // Steady.
    charging: []
};

function stepsFor(kind) {
    return STEPS[kind] || STEPS.other;
}

// How long an entry takes once through (ms); 0 for steady.
function cycleMs(steps) {
    var t = 0;
    for (var i = 0; i < (steps || []).length; ++i)
        t += steps[i][1];
    return t;
}

// What kind a notification is: its own (a sender names it), else by its
// app: the phone's are calls, Messaging's and Email's messages, the
// calendar's, the clock's and the tasks' reminders.
var APP_KINDS = {
    "org.webosphoenix.phone": "missedCall", "com.palm.app.phone": "missedCall",
    "org.webosphoenix.messaging": "message", "com.palm.app.messaging": "message",
    "org.webosphoenix.email": "message", "com.palm.app.email": "message",
    "org.webosphoenix.telegram": "message", "org.webosphoenix.fediverse": "message",
    "org.webosphoenix.calendar": "reminder", "com.palm.app.calendar": "reminder",
    "org.webosphoenix.clock": "reminder", "com.palm.app.clock": "reminder",
    "org.webosphoenix.tasks": "reminder", "com.palm.app.tasks": "reminder",
    "org.webosphoenix.agenda": "reminder"
};
function kindOf(appId, kind) {
    if (kind && KINDS.indexOf(kind) >= 0 && kind !== "battery" && kind !== "charging")
        return kind;
    return APP_KINDS[appId] || "other";
}

function _hex(c) {
    var s = String(c || "").trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s))
        return s;
    if (/^#[0-9a-f]{3}$/.test(s))
        return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return "";
}

// A notification's colour: the contact's (a text or a call from someone
// with one, Contacts' "Light colour"), then the user's for the app
// (Settings > Notifications > Light), then the app's icon's (iconColor:
// appId -> "#rrggbb" or ""), then white.
function colorFor(appId, contactColor, appColors, iconColor) {
    return _hex(contactColor) || _hex(appColors && appColors[appId])
        || _hex(typeof iconColor === "function" ? iconColor(appId) : "") || DEFAULT_COLOR;
}

// "HH:MM" as minutes into the day; -1 if it is not one.
function _minutes(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ""));
    if (!m)
        return -1;
    var h = Number(m[1]), mi = Number(m[2]);
    return h < 24 && mi < 60 ? h * 60 + mi : -1;
}

// Within the quiet hours ({enabled, start, end}, "HH:MM", the end the next
// day when it is earlier than the start) at date.
function inQuietHours(quietHours, date) {
    var q = quietHours || {};
    if (!q.enabled)
        return false;
    var a = _minutes(q.start), b = _minutes(q.end);
    if (a < 0 || b < 0 || a === b)
        return false;
    var now = date.getHours() * 60 + date.getMinutes();
    return a < b ? now >= a && now < b : now >= a || now < b;
}

// The preferences as the shell's system status has them (notificationLight:
// the runtime's hostStatus, LsmSystemStatus), with every default filled in.
//   enabled      the light at all (LEDThrobberEnabled)
//   blink        notifications light it (BlinkNotifications)
//   patterns     {kind: bool}: which kinds light it
//   appColors    {appId: "#rrggbb"}: the user's colours
//   quietHours   {enabled, start, end}
//   followDnd    quiet while Do Not Disturb (the ringer switch silent) is on
//   chargedColor "green": green steady once charged; "off": off
function settings(s) {
    s = s || {};
    var p = {}, k;
    for (k in DEFAULT_PATTERNS)
        p[k] = s.patterns && typeof s.patterns[k] === "boolean" ? s.patterns[k] : DEFAULT_PATTERNS[k];
    var q = s.quietHours || {};
    return {
        enabled: s.enabled !== false,
        blink: s.blink !== false,
        patterns: p,
        appColors: s.appColors && typeof s.appColors === "object" ? s.appColors : {},
        quietHours: { enabled: !!q.enabled, start: q.start || "22:00", end: q.end || "07:00" },
        followDnd: !!s.followDnd,
        chargedColor: s.chargedColor === "off" ? "off" : "green"
    };
}

// The program for the light now. state:
//   settings     settings(...)
//   requests     [{appId, kind, color}], oldest first: what is pending
//   displayOff   the display is off (the original's only time)
//   suppressed   the kill switch's "turn off the light" (lane 4)
//   quiet        quiet hours or Do Not Disturb (quietNow)
//   outdoor      the light sensor's outdoor region: full brightness
//   charging, batteryPercent, charged (full on the charger)
function program(state) {
    var s = state.settings || settings({});
    var off = { entries: [], brightness: 0 };
    if (!s.enabled || state.suppressed || !state.displayOff || state.quiet)
        return off;
    var entries = [], seen = {};
    if (s.blink) {
        var rs = state.requests || [];
        for (var i = 0; i < rs.length; ++i) {
            var kind = kindOf(rs[i].appId, rs[i].kind);
            if (!s.patterns[kind])
                continue;
            var color = _hex(rs[i].color) || DEFAULT_COLOR;
            // Each colour and pattern once, in the order they came.
            if (seen[color + kind])
                continue;
            seen[color + kind] = true;
            entries.push({ color: color, kind: kind, steps: stepsFor(kind) });
        }
    }
    if (entries.length === 0) {
        var pct = state.batteryPercent;
        if (!state.charging && typeof pct === "number" && pct >= 0 && pct <= LOW_BATTERY && s.patterns.battery)
            entries.push({ color: BATTERY_COLOR, kind: "battery", steps: STEPS.battery });
        else if (state.charging && s.patterns.charging && !(state.charged && s.chargedColor === "off"))
            entries.push({ color: state.charged ? CHARGED_COLOR : CHARGING_COLOR, kind: "charging", steps: [] });
    }
    if (entries.length === 0)
        return off;
    // CoreNaviManager.cpp:544-570.
    return { entries: entries, brightness: state.outdoor ? 1 : 0.5 };
}

// What a program shows at t ms after it started: {color, level 0-1} (the
// simulator's drawing; the tests). level includes the brightness.
function sample(prog, t) {
    if (!prog || !prog.entries || prog.entries.length === 0)
        return { color: "#000000", level: 0 };
    var es = prog.entries, total = 0, i;
    for (i = 0; i < es.length; ++i)
        total += cycleMs(es[i].steps) || 1000;
    var at = ((t % total) + total) % total;
    for (i = 0; i < es.length; ++i) {
        var len = cycleMs(es[i].steps) || 1000;
        if (at < len || i === es.length - 1)
            return { color: es[i].color, level: prog.brightness * _levelAt(es[i].steps, at) };
        at -= len;
    }
    return { color: "#000000", level: 0 };
}

function _levelAt(steps, at) {
    if (!steps || steps.length === 0)
        return 1;
    for (var i = 0; i < steps.length; ++i) {
        var d = steps[i][1];
        if (at < d || i === steps.length - 1) {
            var next = steps[(i + 1) % steps.length][0];
            return d > 0 ? steps[i][0] + (next - steps[i][0]) * Math.min(1, at / d) : steps[i][0];
        }
        at -= d;
    }
    return 0;
}

// Two programs the same (nothing to send again).
function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
