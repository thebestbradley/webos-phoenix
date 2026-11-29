// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// phoenix-sim's drawing of a device's keyboard (SimHardwareKeyboard; the
// Clicks Communicator's): each key types what it says, in each layout. A
// key sends its US place, as a keyboard's scan code arrives, and the layout
// (KeyboardAccess, Settings > Text Assist > Hardware Keyboard) is applied
// once: QWERTZ's Z typed Y and AZERTY's A typed Q when the drawn key sent
// the layout's own character and KeyboardAccess translated it again.
// Run: qmltestrunner -import qml -import build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Shell
import Phoenix.Sim

Item {
    id: root
    width: 480
    height: 800

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "phone"
        source: SimWindowSource { id: windows }
        system: SimSystemStatus { id: status }
    }

    TextInput {
        id: field
        width: 300
        height: 40
    }

    SimHardwareKeyboard {
        id: kb
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: 300
        shell: shell
        pixelsPerMm: 7
        keyboardWidthMm: 66
    }

    TestCase {
        name: "SimHardwareKeyboard"
        when: windowShown

        function init() {
            shell.unlock();
            field.text = "";
            field.forceActiveFocus();
        }
        function cleanup() {
            status.hardwareKeyboardPrefs = { layout: "auto", remap: {} };
            kb.layout = "auto";
        }

        // Every key with a character on it types that character.
        function typesItsLabels(layout) {
            status.hardwareKeyboardPrefs = { layout: layout, remap: {} };
            compare(shell.keyboardAccess.layout, layout === "qwerty" ? "auto" : layout);
            kb.layout = layout;
            var keys = kb.keys.filter(function (k) { return k.text.length === 1 && k.text.charCodeAt(0) > 32 && k.label.length === 1; });
            verify(keys.length >= 29, layout + ": the keys drawn");
            var want = "";
            keys.forEach(function (k) {
                kb.type(k);
                want += k.label.toLowerCase();
            });
            compare(field.text, want, layout + ": each key types its label");
        }

        function test_qwerty() { typesItsLabels("qwerty"); }
        function test_qwertz() {
            typesItsLabels("qwertz");
            verify(field.text.indexOf("z") === 5, "QWERTZ's sixth key on the top row is Z");
        }
        function test_azerty() {
            typesItsLabels("azerty");
            compare(field.text.slice(0, 2), "az", "AZERTY's top row starts A Z");
            verify(field.text.indexOf("m") > 0, "AZERTY has its M");
        }
    }
}
