// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A fingerprint, drawn: nested arcs open at the bottom, as the platforms'
// fingerprint icons are (Phoenix's own drawing; no art). For the lock
// screen's note, the approval sheet and the simulator's space bar.

import QtQuick

Canvas {
    id: glyph
    property color color: "white"
    property real lineWidth: Math.max(1, width / 14)
    // 0-1: how much of it is drawn bright (an enrolment's progress), the
    // rest at a third.
    property real progress: 1
    implicitWidth: 32
    implicitHeight: 32
    onColorChanged: requestPaint()
    onProgressChanged: requestPaint()
    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()
    onPaint: {
        var ctx = getContext("2d");
        ctx.reset();
        var cx = width / 2, cy = height * 0.55, n = 5;
        var step = Math.min(width, height) * 0.45 / n;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = "round";
        for (var i = 0; i < n; ++i) {
            var r = step * (i + 1);
            ctx.strokeStyle = color;
            ctx.globalAlpha = (i + 1) / n <= progress + 1e-6 ? 1 : 0.33;
            ctx.beginPath();
            // Open at the bottom, the inner ones more.
            var gap = 0.35 + 0.25 * (n - i) / n;
            ctx.arc(cx, cy, r, Math.PI / 2 + gap, Math.PI / 2 - gap + 2 * Math.PI, false);
            ctx.stroke();
        }
    }
}
