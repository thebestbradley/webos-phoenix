// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The notification light's state: LunaSysMgr's LED throbber
// (CoreNaviManager.cpp:444-660) with Phoenix's colours and patterns. What
// it shows is NotificationLight.js's (the original's rules are cited
// there); this keeps the requests and works out the program, which the
// window source shows (the simulator's light on the device's edge;
// phoenix-devices' LED on a device: LsmWindowSource.notificationLight).
//
// The requests, oldest first, as CoreNaviManager's m_ledRequestList:
//   - each notification row (a dashboard), when it comes and again when a
//     layer is pushed on it (DashboardContent.js:73, 126), until it goes
//     (:104); not a live activity or a dashboard that cannot be dismissed
//     (a download, an install: never a "new content" dashboard);
//   - each PalmSystem.addNewContentIndicator a page makes, until its
//     removeNewContentIndicator (indicator(appId, id, on));
//   - all cleared when the screen is unlocked, or Power turns it off on the
//     lock screen (seen(); CoreNaviManager.cpp:648-649,
//     DisplayStates.cpp:1289-1293).

import QtQuick
import Phoenix.Native
import "NotificationLight.js" as Light

QtObject {
    id: light

    // The notifications (the window source's ListModel; Notifications.qml's).
    property var model: null
    // The system status: notificationLight (the preferences: Light.settings),
    // batteryPercent, charging, ringerSwitch ("down": Do Not Disturb).
    property var system: null
    // The display's state: "on", "dim" or "off" (Display.state).
    property string displayState: "on"
    // The light sensor's region (Display.lightRegion; 4 outdoors).
    property int lightRegion: 0
    // The kill switch's "turn off the light" (lane 4, docs/CLICKS-COMMUNICATOR.md
    // 4): while true the light stays off, whatever is pending. The one hook
    // for it; nothing sets it yet.
    property bool suppressed: false
    // appId -> its icon's file or URL, for the colour it takes from it.
    property var iconFor: null

    readonly property var settings: Light.settings(system ? system.notificationLight : null)
    // Do Not Disturb: the ringer switch silent (webOS's mute switch; the
    // Assistant's "do not disturb" turns it, commands.js TOGGLE_RUN.dnd).
    readonly property bool doNotDisturb: !!system && system.ringerSwitch === "down"
    property date now: new Date()
    readonly property bool quiet: Light.inQuietHours(settings.quietHours, now)
                                  || (settings.followDnd && doNotDisturb)

    // [{id, appId, kind, color}], oldest first.
    property var requests: []
    readonly property int pending: requests.length

    // A test pulse (the simulator's Device > Notification Light): this
    // colour's pulse once through, whatever the screen.
    property var _test: null

    readonly property var program: _test ? _test : Light.program({
        settings: settings,
        requests: requests,
        displayOff: displayState === "off",
        suppressed: suppressed,
        quiet: quiet,
        outdoor: lightRegion === 4,
        charging: !!system && !!system.charging,
        batteryPercent: system ? system.batteryPercent : -1,
        charged: !!system && !!system.charging && system.batteryPercent >= 100
    })

    // ---- The requests ----------------------------------------------------------------

    // The icon's colour, picked once per app and kept (iconColors), as the
    // icon does not change while the app is installed.
    property var _iconColors: ({})
    function iconColor(appId) {
        if (_iconColors[appId] !== undefined)
            return _iconColors[appId];
        var src = typeof iconFor === "function" ? iconFor(appId) : "";
        var c = src ? ImageTools.dominantColor(src) : "";
        _iconColors[appId] = c;
        return c;
    }
    function colorOf(appId, contactColor) {
        return Light.colorFor(appId, contactColor, settings.appColors, iconColor);
    }

    function _add(id, appId, kind, contactColor) {
        var rs = requests.filter(function (r) { return r.id !== id; });
        rs.push({ id: id, appId: appId, kind: Light.kindOf(appId, kind), color: colorOf(appId, contactColor) });
        requests = rs;
    }
    function _remove(id) {
        var rs = requests.filter(function (r) { return r.id !== id; });
        if (rs.length !== requests.length)
            requests = rs;
    }

    // PalmSystem.addNewContentIndicator / removeNewContentIndicator.
    function indicator(appId, id, on) {
        var key = "indicator:" + appId + ":" + id;
        if (on)
            _add(key, appId, "", "");
        else
            _remove(key);
    }

    // Seen: every request cleared (clearAllStandbyRequests).
    function seen() {
        if (requests.length)
            requests = [];
    }

    // One test pulse in this colour ("" the default), shown for one cycle.
    function testPulse(color) {
        var steps = Light.stepsFor("message");
        _test = { entries: [{ color: Light.colorFor("", color, null, null), kind: "test", steps: steps }], brightness: 1 };
        _testTimer.interval = Light.cycleMs(steps);
        _testTimer.restart();
    }
    readonly property Timer _testTimer: Timer {
        onTriggered: light._test = null
    }

    // The rows as last seen: id -> its top layer's time and its layer count.
    property var _rows: ({})
    function _counts(n) {
        return !n.ongoing && !n.persistent;
    }
    function refresh() {
        var next = {}, i;
        for (i = 0; model && i < model.count; ++i) {
            var n = model.get(i);
            if (!_counts(n))
                continue;
            var key = "row:" + n.id;
            var layers = n.layerCount || 1, time = n.time || 0;
            next[key] = { layers: layers, time: time };
            var before = _rows[key];
            // New, or new content on it (a layer pushed: as many layers or
            // more, and a newer top, DashboardContent.js:126).
            if (!before || (layers >= before.layers && time > before.time))
                _add(key, n.appId, n.lightKind || "", n.lightColor || "");
        }
        for (var k in _rows)
            if (!next[k])
                _remove(k);
        _rows = next;
    }
    property var _modelWatch: Connections {
        target: light.model
        ignoreUnknownSignals: true
        function onCountChanged() { Qt.callLater(light.refresh); }
        function onDataChanged() { Qt.callLater(light.refresh); }
    }
    onModelChanged: refresh()

    // The quiet hours start and end on the minute.
    readonly property Timer _clock: Timer {
        interval: 30000
        repeat: true
        running: light.settings.quietHours.enabled
        onTriggered: light.now = new Date()
    }
}
