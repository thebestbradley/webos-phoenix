// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The simulator's notification light (docs/CLICKS-COMMUNICATOR.md, 2):
// drawn on the device's edge where its profile puts it (device-profiles.json
// "light": {edge, at}; the Clicks Communicator's Signal Light is on its
// side), showing the program the shell gives the light
// (NotificationLight.js) as the LED would: its colour, its pattern, its
// brightness, several in turn. A single-colour light (device.json
// notificationLight.multicolor false) shows white. Phoenix's own drawing.

import QtQuick
import "../Shell/NotificationLight.js" as Light

Item {
    id: lamp

    // {entries, brightness}: SimWindowSource.notificationLightProgram.
    property var program: ({ entries: [], brightness: 0 })
    property bool multicolor: true
    // Which edge, and how far along it (0-1, from the top or the left).
    property string edge: "right"
    property real at: 0.2
    property real pixelsPerMm: 10

    // A demo scene's picture (sim.qml "notificationlight"): held at this
    // many ms into the program (-1: live).
    property int frozenAt: -1
    // What it shows now, for the tests: {color, level}.
    property var now: Light.sample(program, 0)
    property real _started: Date.now()
    onProgramChanged: {
        _started = Date.now();
        _tick();
    }
    function _tick() {
        var s = Light.sample(program, frozenAt >= 0 ? frozenAt : Date.now() - _started);
        if (!multicolor)
            s = { color: "#ffffff", level: s.level };
        now = s;
    }
    Timer {
        interval: 33
        repeat: true
        running: lamp.visible && lamp.program && lamp.program.entries && lamp.program.entries.length > 0
        onTriggered: lamp._tick()
        onRunningChanged: if (!running) lamp._tick()
    }

    readonly property bool vertical: edge === "left" || edge === "right"
    readonly property real _long: Math.max(12, 9 * pixelsPerMm)
    readonly property real _short: Math.max(4, 1.6 * pixelsPerMm)
    width: vertical ? _short : _long
    height: vertical ? _long : _short
    x: edge === "right" ? parent.width - width : edge === "left" ? 0 : Math.round(at * parent.width - width / 2)
    y: edge === "bottom" ? parent.height - height : edge === "top" ? 0 : Math.round(at * parent.height - height / 2)

    // The glow around it, as the light shines on what is beside it.
    Rectangle {
        anchors.centerIn: parent
        width: parent.width + (vertical ? 4 : 2) * lamp._short
        height: parent.height + (vertical ? 2 : 4) * lamp._short
        radius: Math.min(width, height) / 2
        color: lamp.now.color
        opacity: 0.35 * lamp.now.level
    }
    // The lens: dark when off.
    Rectangle {
        objectName: "simNotificationLightLens"
        anchors.fill: parent
        radius: Math.min(width, height) / 2
        color: "#1b1d21"
        border.color: "#3a3d44"
        border.width: Math.max(1, lamp._short / 8)
        Rectangle {
            anchors.fill: parent
            anchors.margins: parent.border.width
            radius: Math.min(width, height) / 2
            color: lamp.now.color
            opacity: lamp.now.level
        }
    }
}
