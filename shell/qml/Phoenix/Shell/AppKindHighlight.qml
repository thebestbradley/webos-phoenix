// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The highlight behind an app icon under the pointer, under a finger or
// with the keyboard's focus, tinted by the app's kind (AppKind.js: its
// palette). A Phoenix addition (the owner, 30 November 2026); the focus
// ring it replaces was the plain focus blue. The caller places and sizes
// it as it did that ring.

import QtQuick
import "AppKind.js" as AppKind

Rectangle {
    id: highlight

    // AppKind.kindOf's: "phoenix", "legacy", "web", "native", "android",
    // or "" for the plain focus colour.
    property string kind: ""
    property bool hovered: false
    property bool pressed: false
    property bool focused: false

    readonly property color base: AppKind.tint(kind, Theme.focusRing)
    // High contrast: lighter, as Theme.focusRing is.
    readonly property color tint: Theme.highContrast && kind !== "" ? Qt.lighter(base, 1.3) : base
    // Fill strengths: the hover faintest, a press strongest (focus as
    // Theme.focusFill: 19%, 38% in high contrast).
    readonly property real fillAlpha: pressed ? 0.31
                                    : focused ? (Theme.highContrast ? 0.38 : 0.19)
                                    : hovered ? 0.14 : 0

    visible: hovered || pressed || focused
    radius: Theme.px(10)
    color: Qt.rgba(tint.r, tint.g, tint.b, fillAlpha)
    border.color: focused ? tint : "transparent"
    border.width: focused ? Theme.px(2) : 0
}
