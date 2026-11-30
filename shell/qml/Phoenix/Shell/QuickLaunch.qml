// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Quick launch bar: the glass shelf along the bottom of card view with the
// favourite apps and the launcher button (images/launcher3/quicklaunch-*).
// Up to five items including the launcher button (layoutsettings.cpp:87).
//
// Tablets lay it out as QuickLaunchBar did (quicklaunchbar.cpp:320-345,
// 662-735): the launcher button centred in a 128 px icon cell at the right
// end, its top 20 px down; the apps spread over the rest, each in a 128 px
// cell followed by an equal share of what is left. Phones (the 2.x dock is
// not in the open source) share the width equally, the button last.

import QtQuick
import "AppKind.js" as AppKind

Item {
    id: ql

    property var apps          // ListModel: appId, title, color, glyph, icon
    property bool launcherOpen: false

    signal launchRequested(string appId)
    signal launcherToggled
    // Press and hold on the launcher button: the Assistant
    // (docs/M6-PLAN.md F3; a tap still opens the launcher).
    signal assistantRequested
    // The hold opens it (Shell.assistantEnabled); off, a hold does nothing.
    property bool assistantEnabled: true

    // The app just tapped shows launch feedback for up to 3 s
    // (QuickLaunchBar::setAppLaunchFeedback, quicklaunchbar.cpp:633,
    // 1661-1687).
    property string feedbackId: ""
    Timer {
        running: ql.feedbackId !== ""
        interval: Theme.launchFeedbackTimeout
        onTriggered: ql.feedbackId = ""
    }

    height: Theme.quickLaunchHeight

    // The scene behind the glass, blurred faintly under it.
    property Item backdrop: null

    BackdropBlur {
        anchors.fill: parent
        source: ql.backdrop
    }

    // quicklaunch-bg.png (10 x 105) tiled from the bar's top left, cut at
    // its height (QuickLaunchBar::paintBackground, :283-290). Also with the
    // launcher up: the original loads quicklaunch-bg-solid.png (:111-114)
    // but only ever paints the translucent art (m_qp_currentBg, set once at
    // :115), and the dock's "backgroundOpacity" that OverlayWindowManager
    // animates with the launcher (OverlayWindowManager.cpp:295-297,
    // 1459-1462, 1474-1477, 1543-1546) is stored and nothing paints with it
    // (Quicklauncher::setBackgroundOpacity, dimensionsmain.cpp:372-378), so
    // the dock never turned solid on a device.
    Item {
        anchors.fill: parent
        clip: true
        ArtTiledImage {
            width: parent.width
            height: Theme.artHeight(source)
            source: Theme.asset("launcher3/quicklaunch-bg.png")
            fillMode: Image.Tile
            horizontalAlignment: Image.AlignLeft
            verticalAlignment: Image.AlignTop
        }
    }

    // The dock's apps, in order (LauncherLayout.js dock), at most
    // quickLaunchMaxItems - 1 beside the launcher button.
    property var dock: []
    // The icon being dragged ("" when none).
    property string draggedId: ""

    signal dragStarted(string appId, string from, real x, real y)
    signal dragMoved(real x, real y)
    signal dragEnded(real x, real y)

    function entry(id) {
        if (!apps)
            return null;
        for (var i = 0; i < apps.count; ++i)
            if (apps.get(i).appId === id)
                return apps.get(i);
        return null;
    }

    // A change to an app's fields (its kind, once the Marketplace's record
    // comes: AppKind.js) reaches pinned.
    property int _appsRevision: 0
    Connections {
        target: ql.apps
        ignoreUnknownSignals: true
        function onDataChanged() { ql._appsRevision++; }
    }
    readonly property var pinned: {
        void _appsRevision;
        var list = [];
        var ids = (dock || []).slice(0, Theme.quickLaunchMaxItems - 1);
        for (var i = 0; i < ids.length; ++i) {
            var a = entry(ids[i]);
            if (a)
                list.push({ appId: a.appId, title: a.title, color: a.color, glyph: a.glyph, icon: a.icon, largeIcon: a.largeIcon || "",
                            kind: AppKind.kindOf(a) });
        }
        return list;
    }

    readonly property real slotWidth: width / (pinned.length + 1)
    readonly property int iconSize: Theme.quickLaunchIconSize
    // Tablets: the item area, left of the button's cell, and the space
    // after each 128 px cell in it (rearrangeIcons, :671).
    readonly property real cellWidth: Theme.quickLaunchCellWidth
    readonly property real interSpace: pinned.length === 0 ? 0
        : Math.max(0, Math.floor((width - cellWidth - pinned.length * cellWidth) / pinned.length))

    // Centre of item i's cell; i === pinned.length is the launcher button.
    function slotCentre(i) {
        if (!Theme.tablet)
            return slotWidth * i + slotWidth / 2;
        if (i >= pinned.length)
            return width - cellWidth / 2;
        return i * (cellWidth + interSpace) + cellWidth / 2;
    }

    // Dock slot for a drop at x (0 .. pinned.length): the nearest centre.
    function slotAt(x) {
        if (!Theme.tablet)
            return Math.max(0, Math.min(pinned.length, Math.floor(x / slotWidth)));
        var best = 0;
        for (var i = 1; i <= pinned.length; ++i)
            if (Math.abs(x - slotCentre(i)) < Math.abs(x - slotCentre(best)))
                best = i;
        return best;
    }

    // Keyboard navigation (GAPS V8 (3)): the slot with the keyboard's
    // ring, 0 .. pinned.length (the launcher button), or -1.
    property int keySlot: -1
    function activateSlot(i) {
        if (i >= pinned.length)
            launcherToggled();
        else if (i >= 0) {
            feedbackId = pinned[i].appId;
            launchRequested(pinned[i].appId);
        }
    }
    // The keyboard's ring, tinted by the app's kind (AppKindHighlight;
    // the launcher button's is the plain focus blue).
    AppKindHighlight {
        objectName: "quickLaunchKeyFocus"
        focused: ql.keySlot >= 0 && ql.visible
        kind: ql.keySlot >= 0 && ql.keySlot < ql.pinned.length ? ql.pinned[ql.keySlot].kind : ""
        x: ql.slotCentre(Math.max(0, ql.keySlot)) - width / 2
        y: Theme.quickLaunchIconY - Theme.px(6)
        width: ql.iconSize + Theme.px(12)
        height: ql.iconSize + Theme.px(12)
    }
    // Under a mouse pointer or a finger, a dock app's icon is highlighted
    // the same way (the launcher button has its pressed art).
    readonly property int hoverSlot: {
        if (!dockHover.hovered || dockMouse.pressed || draggedId !== "")
            return -1;
        var i = slotAt(dockHover.point.position.x);
        return i < pinned.length ? i : -1;
    }
    readonly property int pressSlot: dockMouse.pressed && dockMouse.containsPress && dockMouse.heldSlot < 0
                                     && draggedId === "" && dockMouse.pressedSlot < pinned.length ? dockMouse.pressedSlot : -1
    HoverHandler {
        id: dockHover
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    }
    AppKindHighlight {
        objectName: "quickLaunchHighlight"
        readonly property int slot: ql.pressSlot >= 0 ? ql.pressSlot : ql.hoverSlot
        hovered: ql.hoverSlot >= 0 && ql.visible
        pressed: ql.pressSlot >= 0 && ql.visible
        kind: slot >= 0 && slot < ql.pinned.length ? ql.pinned[slot].kind : ""
        x: ql.slotCentre(Math.max(0, slot)) - width / 2
        y: Theme.quickLaunchIconY - Theme.px(6)
        width: ql.iconSize + Theme.px(12)
        height: ql.iconSize + Theme.px(12)
    }

    Repeater {
        model: ql.pinned
        delegate: AppIcon {
            required property var modelData
            required property int index
            x: ql.slotCentre(index) - width / 2
            y: Theme.quickLaunchIconY
            size: ql.iconSize
            showLabel: false
            interactive: false
            opacity: ql.draggedId === modelData.appId ? 0 : 1
            feedback: ql.feedbackId === modelData.appId
            title: modelData.title
            color: modelData.color
            glyph: modelData.glyph
            source: modelData.icon
            largeSource: modelData.largeIcon || ""
            // For a screen reader each icon is a button (the dock's one
            // MouseArea below handles the touches).
            decorative: false
            Accessible.description: qsTr("In the dock, %1 of %2").arg(index + 1).arg(ql.pinned.length)
            onClicked: ql.activateSlot(index)
            Accessible.focused: ql.keySlot === index
        }
    }

    // Launcher button. The art is a 64x128 sprite: top half normal, bottom
    // half active (quicklaunchbar.cpp:65-67).
    Item {
        id: launcherButton
        Accessible.role: Accessible.Button
        Accessible.name: ql.launcherOpen ? qsTr("Close the launcher") : qsTr("Launcher")
        Accessible.description: ql.assistantEnabled ? qsTr("Hold for the assistant") : ""
        Accessible.onPressAction: ql.activateSlot(ql.pinned.length)
        Accessible.focused: ql.keySlot === ql.pinned.length
        x: ql.slotCentre(ql.pinned.length) - width / 2
        y: Theme.quickLaunchIconY
        width: ql.iconSize
        height: ql.iconSize
        clip: true

        Image {
            width: parent.width
            height: parent.height * 2
            y: ((dockMouse.pressed && dockMouse.pressedSlot === ql.pinned.length) || ql.launcherOpen) ? -parent.height : 0
            source: Theme.asset("launcher3/quicklaunch-button-launcher.png")
            smooth: true
        }
    }

    // Tap launches; press and hold (or a right click) opens a dock app's
    // menu (IconMenu.qml), and moving the finger on from there picks it
    // up, to move it along the dock or drag it off, as the hold alone did
    // (quicklaunchbar.cpp).
    signal menuRequested(string appId, string from, rect iconRect)
    function iconRect(i) {
        return Qt.rect(slotCentre(i) - iconSize / 2, Theme.quickLaunchIconY, iconSize, iconSize);
    }
    MouseArea {
        id: dockMouse
        objectName: "quickLaunchMouse"
        anchors.fill: parent
        Accessible.ignored: true   // the icons and the launcher button speak
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        pressAndHoldInterval: Theme.iconMenuHoldInterval
        preventStealing: ql.draggedId !== "" || heldSlot >= 0
        property int pressedSlot: -1
        // The app whose menu the hold opened, while the finger is down.
        property int heldSlot: -1
        property point heldAt
        onPressed: (mouse) => {
            pressedSlot = ql.slotAt(mouse.x);
            heldSlot = -1;
            if (mouse.button === Qt.RightButton && pressedSlot < ql.pinned.length)
                ql.menuRequested(ql.pinned[pressedSlot].appId, "dock", ql.iconRect(pressedSlot));
        }
        onClicked: (mouse) => { if (mouse.button === Qt.LeftButton) ql.activateSlot(ql.slotAt(mouse.x)); }
        onPressAndHold: (mouse) => {
            var i = ql.slotAt(mouse.x);
            if (mouse.button === Qt.LeftButton && i === ql.pinned.length && ql.assistantEnabled) {
                // The press shows as the button's pressed state until it lifts;
                // no click follows a hold.
                ql.assistantRequested();
                return;
            }
            if (mouse.button !== Qt.LeftButton || i >= ql.pinned.length)
                return;
            heldSlot = i;
            heldAt = Qt.point(mouse.x, mouse.y);
            ql.menuRequested(ql.pinned[i].appId, "dock", ql.iconRect(i));
        }
        onPositionChanged: (mouse) => {
            if (heldSlot >= 0 && Math.hypot(mouse.x - heldAt.x, mouse.y - heldAt.y) > Qt.styleHints.startDragDistance) {
                var i = heldSlot;
                heldSlot = -1;
                if (i < ql.pinned.length)
                    ql.dragStarted(ql.pinned[i].appId, "dock", mouse.x, mouse.y);
                return;
            }
            if (ql.draggedId !== "")
                ql.dragMoved(mouse.x, mouse.y);
        }
        onReleased: (mouse) => {
            heldSlot = -1;
            if (ql.draggedId !== "")
                ql.dragEnded(mouse.x, mouse.y);
        }
        onCanceled: heldSlot = -1
    }
}
