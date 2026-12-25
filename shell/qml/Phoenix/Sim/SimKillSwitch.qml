// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The simulator's kill switch (docs/CLICKS-COMMUNICATOR.md, 4): a
// two-position slider drawn on the device's edge where its profile puts it
// (device-profiles.json "switch": {edge, at}; where the Communicator has it
// is an estimate), so its position is always in sight: the knob at the
// switch's far end and orange while it is on. Drawn over the screen's edge,
// it takes no touches (they are the screen's): Device > Clicks Keys > Kill
// Switch On flips it. Phoenix's own drawing.

import QtQuick

Item {
    id: sw

    property bool on: false
    // Which edge, and how far along it (0-1, from the top or the left).
    property string edge: "left"
    property real at: 0.2
    property real pixelsPerMm: 10

    readonly property bool vertical: edge === "left" || edge === "right"
    readonly property real _long: Math.max(16, 8 * pixelsPerMm)
    readonly property real _short: Math.max(6, 2 * pixelsPerMm)
    width: vertical ? _short : _long
    height: vertical ? _long : _short
    x: edge === "right" ? parent.width - width : edge === "left" ? 0 : Math.round(at * parent.width - width / 2)
    y: edge === "bottom" ? parent.height - height : edge === "top" ? 0 : Math.round(at * parent.height - height / 2)

    // The slot.
    Rectangle {
        anchors.fill: parent
        radius: sw._short / 2
        color: "#1b1d21"
        border.color: sw.on ? "#ff8a1f" : "#3a3d44"
        border.width: Math.max(1, sw._short / 8)
    }
    // The knob: towards the top (or left) off, the other end on.
    Rectangle {
        objectName: "simKillSwitchKnob"
        readonly property real travel: sw._long - sw._short
        width: sw._short
        height: sw._short
        radius: sw._short / 2
        x: sw.vertical ? 0 : (sw.on ? travel : 0)
        y: sw.vertical ? (sw.on ? travel : 0) : 0
        color: sw.on ? "#ff8a1f" : "#9aa0a8"
        Behavior on x { NumberAnimation { duration: 120 } }
        Behavior on y { NumberAnimation { duration: 120 } }
    }
}
