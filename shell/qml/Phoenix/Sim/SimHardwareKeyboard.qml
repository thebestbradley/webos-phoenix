// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// phoenix-sim --device clicks-communicator: the device's hardware keyboard,
// drawn under the screen (device-profiles.json "keyboard": its size in mm),
// and usable with a mouse or a trackpad:
//
//   a click on a key types it, as the keyboard does: a key event from the
//       platform (KeyInjector.sendHardwareKey), so KeyboardAccess and the
//       shell take it as typed on the keyboard (Shift and 123, the Orange
//       key, latch for the next key and lock tapped twice)
//   a drag across the keys, a trackpad's swipe or the mouse wheel over them
//       is the touch-sensitive key surface (Shell.keySurface): it scrolls,
//       moves the cursor or the cards; a drag that went further than the
//       surface's lockDistance types nothing
//
// The keys light up with the screen and go dark when it dims or turns off,
// as the Pre's keypad light did (DisplayManager::getKeypadBrightness,
// DisplayManager.cpp:2098-2137: 0 in the off, dim and dock states), which
// phoenix-devices does to the device's kbd_backlight.
//
// Drawn by Phoenix (no Clicks artwork). The layouts are Clicks' QWERTY,
// QWERTZ and AZERTY letters (the layout as Settings > Text Assist >
// Hardware Keyboard sets it); the Orange characters (`alternates`) are
// Phoenix's own, after BlackBerry's (digits on W E R / S D F / Z X C), until
// Clicks' printed legends are known (docs/CLICKS-COMMUNICATOR.md, 1).
//
// The Communicator's fingerprint reader is in its space bar
// (docs/CLICKS-COMMUNICATOR.md, 3): with fingerprintSensor, a faint
// fingerprint marks it there, a little brighter while the simulator's
// reader is being read (fingerprintMode) and with a finger on it
// (fingerprintDown). Device > Fingerprint touches it.

import QtQuick
import Phoenix.Native
import Phoenix.Shell

Rectangle {
    id: kb
    color: "#0e0e10"

    property var shell: null
    property real pixelsPerMm: 15.75
    property real keyboardWidthMm: 66
    // "auto" / "qwerty", "qwertz" or "azerty".
    property string layout: "auto"
    // The keys are a touch surface (device.json keySurface): drags and the
    // wheel over them go to Shell.keySurface. Off (the Minimal Phone 2,
    // whose keys' touch is not confirmed): a click is a key, and that is all.
    property bool keySurface: true

    // The keyboard has an Orange key (device.json orangeKey): it and its
    // characters are drawn and typed. Without one (the Minimal Phone 2's
    // is not known), none: no 123 key, whose Alt would latch nothing.
    property bool orange: true
    // The reader in the space bar (device.json "fingerprint" sensor
    // "spacebar"), and the simulator's reader's state (SimWindowSource).
    property bool fingerprintSensor: false
    property string fingerprintMode: ""
    property bool fingerprintDown: false
    readonly property var alternates: !orange ? ({}) : ({
        q: "#", w: "1", e: "2", r: "3", t: "(", y: ")", u: "_", i: "-", o: "+", p: "@",
        a: "*", s: "4", d: "5", f: "6", g: "/", h: ":", j: ";", k: "'", l: "\"",
        z: "7", x: "8", c: "9", v: "?", b: "!", n: ",", m: ".", ",": "0", ".": "$"
    })

    // The keys by their place on a US keyboard, as the keyboard's scan
    // codes arrive: [label, Qt key, text, width]. A key sends its US key
    // and character, and KeyboardAccess applies the layout once (Settings >
    // Text Assist > Hardware Keyboard, the same preference as `layout`);
    // its label is what that makes of it (KeyboardAccess.translatedText).
    // AZERTY's keyboard has its own shape: M beside L, as French keyboards.
    function rows(layout) {
        var access = shell ? shell.keyboardAccess : null;
        function key(us, width) {
            var label = access ? access.translatedText(layout, us) : us;
            return [label.toUpperCase(), us.toUpperCase().charCodeAt(0), us, width || 1];
        }
        function keys(s) { return s.split("").map(function (c) { return key(c); }); }
        var shift = ["\u21e7", Qt.Key_Shift, "", 1.5];
        var back = ["\u232b", Qt.Key_Backspace, "\b", 1];
        var enter = ["\u21b5", Qt.Key_Return, "\r", 1.5];
        var orange = kb.orange ? [["123", Qt.Key_Alt, "", 2]] : [];
        var space = ["", Qt.Key_Space, " ", 5];
        if (layout === "azerty")
            return [keys("qwertyuiop"), keys("asdfghjkl;"),
                    [shift].concat(keys("zxcvbn"), [back, enter]),
                    orange.concat([key("m"), space, key(","), key(".")])];
        return [keys("qwertyuiop"), keys("asdfghjkl").concat([back]),
                [shift].concat(keys("zxcvbnm"), [enter]),
                orange.concat([key(","), space, key("."), key("/")])];
    }

    // The keys laid out: {label, key, text, x, y, w, h} in this item's pixels.
    readonly property real deckWidth: Math.min(width, keyboardWidthMm * pixelsPerMm)
    readonly property real deckX: (width - deckWidth) / 2
    readonly property real gap: Math.round(0.8 * pixelsPerMm)
    readonly property var keys: {
        var out = [], rs = rows(layout), rowH = (height - gap) / rs.length, unit = (deckWidth - gap) / 10;
        for (var r = 0; r < rs.length; ++r) {
            var total = 0;
            rs[r].forEach(function (k) { total += k[3]; });
            var x = deckX + gap + (10 - total) * unit / 2;
            for (var i = 0; i < rs[r].length; ++i) {
                var k = rs[r][i];
                out.push({ label: k[0], key: k[1], text: k[2], x: x, y: gap + r * rowH,
                           w: k[3] * unit - gap, h: rowH - gap,
                           alt: k[2].trim() !== "" && k[0].length === 1 ? (alternates[k[0].toLowerCase()] || "") : "" });
                x += k[3] * unit;
            }
        }
        return out;
    }
    function keyAt(x, y) {
        for (var i = 0; i < keys.length; ++i) {
            var k = keys[i];
            if (x >= k.x - gap / 2 && x < k.x + k.w + gap / 2 && y >= k.y - gap / 2 && y < k.y + k.h + gap / 2)
                return k;
        }
        return null;
    }

    // The keypad light: on with the screen, off dimmed or dark.
    readonly property bool lit: shell !== null && shell.display.state === "on" && !shell.dockMode
    readonly property int latched: shell ? shell.keyboardAccess.latchedModifiers : 0
    readonly property int locked: shell ? shell.keyboardAccess.lockedModifiers : 0
    function modifierOf(key) {
        return key === Qt.Key_Shift ? Qt.ShiftModifier : key === Qt.Key_Alt ? Qt.AltModifier : 0;
    }

    Repeater {
        model: kb.keys
        Rectangle {
            readonly property var k: modelData
            readonly property int mod: kb.modifierOf(k.key)
            x: k.x
            y: k.y
            width: k.w
            height: k.h
            radius: Math.round(1.2 * kb.pixelsPerMm)
            color: pressedKey.key === k.key && pressedKey.label === k.label ? "#3a3a40" : "#202024"
            border.width: mod !== 0 && ((kb.latched | kb.locked) & mod) ? Math.max(2, Math.round(0.25 * kb.pixelsPerMm)) : 1
            border.color: mod !== 0 && ((kb.latched | kb.locked) & mod) ? "#ff8a1f" : "#2c2c31"
            Text {
                anchors.centerIn: parent
                text: k.label
                color: k.key === Qt.Key_Alt ? "#ff8a1f" : "#f2f2f2"
                opacity: kb.lit ? 1 : 0.28
                font.family: Theme.fontFamily
                font.pixelSize: Math.round(parent.height * (k.label.length > 1 ? 0.32 : 0.42))
                font.underline: parent.mod !== 0 && (kb.locked & parent.mod) !== 0
            }
            // The fingerprint reader's mark, at the space bar's right.
            FingerprintGlyph {
                objectName: "spaceBarFingerprint"
                visible: kb.fingerprintSensor && k.key === Qt.Key_Space
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: parent.right
                anchors.rightMargin: Math.round(1.5 * kb.pixelsPerMm)
                width: Math.round(parent.height * 0.5)
                height: width
                color: kb.fingerprintDown ? "#9fd8ff" : kb.fingerprintMode !== "" ? "#6aa6cc" : "#55555c"
                opacity: kb.lit || kb.fingerprintMode !== "" ? 1 : 0.5
            }
            // The Orange character, at the top right in orange (the Pre's).
            Text {
                visible: k.alt !== ""
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: Math.round(0.5 * kb.pixelsPerMm)
                text: k.alt
                color: "#ff8a1f"
                opacity: kb.lit ? 1 : 0.28
                font.family: Theme.fontFamily
                font.pixelSize: Math.round(parent.height * 0.24)
            }
        }
    }

    // ---- The mouse and the trackpad -----------------------------------------------
    property var pressedKey: ({})
    MouseArea {
        id: mouse
        anchors.fill: parent
        property bool swiped: false
        onPressed: (e) => {
            swiped = false;
            kb.pressedKey = kb.keyAt(e.x, e.y) || {};
            if (kb.keySurface)
                kb.shell.keySurface.touchBegin(e.x / kb.pixelsPerMm, e.y / kb.pixelsPerMm);
        }
        onPositionChanged: (e) => {
            if (!kb.keySurface)
                return;
            kb.shell.keySurface.touchMove(e.x / kb.pixelsPerMm, e.y / kb.pixelsPerMm);
            if (kb.shell.keySurface.axis === "h" || kb.shell.keySurface.axis === "v") {
                swiped = true;
                kb.pressedKey = {};
            }
        }
        onReleased: (e) => {
            var k = kb.pressedKey;
            if (kb.keySurface)
                kb.shell.keySurface.touchEnd();
            kb.pressedKey = {};
            // A press: the key (a swipe types nothing).
            if (!swiped && k && k.key)
                kb.type(k);
        }
        onCanceled: {
            if (kb.keySurface)
                kb.shell.keySurface.touchEnd();
            kb.pressedKey = {};
        }
        // A trackpad's swipe (pixels) or a mouse wheel's notches over the
        // keys: the surface as a wheel (KeySurface.wheel: 120 a notch). The
        // momentum is the surface's own: the system's is not used.
        onWheel: (e) => {
            if (!kb.keySurface) {
                e.accepted = false;
                return;
            }
            if (e.phase === Qt.ScrollMomentum)
                return;
            var s = kb.shell.keySurface;
            if (e.pixelDelta.x !== 0 || e.pixelDelta.y !== 0)
                s.wheel(e.pixelDelta.x / kb.pixelsPerMm / s.notchMm * 120, e.pixelDelta.y / kb.pixelsPerMm / s.notchMm * 120);
            else if (e.angleDelta.x !== 0 || e.angleDelta.y !== 0)
                s.wheel(e.angleDelta.x, e.angleDelta.y);
        }
    }

    // A key typed, as the keyboard sends it: down, then up.
    function type(k) {
        if (!shell)
            return;
        KeyInjector.sendHardwareKey(shell, true, k.key, 0, k.text);
        KeyInjector.sendHardwareKey(shell, false, k.key, 0, k.text);
    }
}
