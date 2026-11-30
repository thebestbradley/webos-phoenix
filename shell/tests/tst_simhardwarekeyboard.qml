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
import Phoenix.Native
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
            kb.orange = true;
            shell.keyboardAccess.clearModifiers();
            shell.deviceKeyboard = { builtIn: false, orangeKey: "", symKey: "", alternates: {} };
        }
        function drawn(label) {
            return kb.keys.filter(function (k) { return k.label === label; })[0];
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

        // The Clicks Communicator (device.json: builtIn, orangeKey "alt"):
        // the drawn Shift and 123 keys, clicked (a press and release, no
        // key held with another), latch for the next key; Shift then "."
        // is ">", as a held Shift.
        function test_clicksModifiers() {
            shell.deviceKeyboard = { builtIn: true, orangeKey: "alt", symKey: "", alternates: kb.alternates };
            compare(shell.keyboardAccess.latchingModifiers, Qt.ShiftModifier | Qt.AltModifier);
            kb.type(drawn("\u21e7"));
            kb.type(drawn("A"));
            kb.type(drawn("B"));
            kb.type(drawn("123"));
            kb.type(drawn("W"));
            kb.type(drawn("\u21e7"));
            kb.type(drawn("."));
            compare(field.text, "Ab1>");
        }

        // The Minimal Phone 2 (device.json: builtIn, no Orange key known):
        // Shift still latches (it did only with an Orange key, so the drawn
        // Shift, never held, typed lowercase), and no Orange key is drawn
        // (its 123 sent an Alt that did nothing).
        function test_minimalPhoneShiftLatches() {
            shell.deviceKeyboard = { builtIn: true, orangeKey: "", symKey: "", alternates: {} };
            kb.orange = false;
            verify(!kb.keys.some(function (k) { return k.key === Qt.Key_Alt; }), "no Orange key drawn");
            kb.type(drawn("\u21e7"));
            kb.type(drawn("A"));
            kb.type(drawn("B"));
            kb.type(drawn("\u21e7"));
            kb.type(drawn("\u21e7"));
            kb.type(drawn("C"));
            kb.type(drawn("D"));
            compare(field.text, "AbCD");
            compare(shell.keyboardAccess.lockedModifiers, Qt.ShiftModifier);
            compare(shell.keyboardAccess.latchingModifiers, Qt.ShiftModifier);
        }

        // No built-in keyboard (a Bluetooth one, the default): nothing
        // latches unless sticky keys are on.
        function test_noBuiltInNoLatch() {
            compare(shell.keyboardAccess.latchingModifiers, 0);
        }

        // Every key of every layout in every modifier state, against the
        // layout's own table (a German or French keyboard's legends; not
        // KeyboardAccess's): each US key position typed plain, after a
        // latched Shift, with Shift locked, with Shift held (the keyboard
        // sending its shifted US character, as xkb does), and on a
        // keyboard with an Orange key, after a latched Orange and with it
        // held (its alternate). AZERTY's comma (the US M key) after a
        // latched Shift typed "," for "?".
        readonly property string usKeys: "`1234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./"
        readonly property string usShifted: "~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:\"ZXCVBNM<>?"
        readonly property var layoutTables: {"qwerty": ["`1234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./", "~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:\"ZXCVBNM<>?"], "qwertz": ["^1234567890ß´qwertzuiopü+#asdfghjklöäyxcvbnm,.-", "°!\"§$%&/()=?`QWERTZUIOPÜ*'ASDFGHJKLÖÄYXCVBNM;:_"], "azerty": ["²&é\"'(-è_çà)=azertyuiop^$*qsdfghjklmùwxcvbn,;:!", "²1234567890°+AZERTYUIOP¨£µQSDFGHJKLM%WXCVBN?./§"]}
        function hwKey(key, mods, text) {
            KeyInjector.sendHardwareKey(shell, true, key, mods, text);
            KeyInjector.sendHardwareKey(shell, false, key, mods, text);
        }
        function typed(f) {
            field.text = "";
            f();
            return field.text;
        }
        function modifierMatrix(orange) {
            var a = shell.keyboardAccess;
            var failures = [];
            for (var layout in layoutTables) {
                status.hardwareKeyboardPrefs = { layout: layout, remap: {} };
                var plain = layoutTables[layout][0], shifted = layoutTables[layout][1];
                for (var i = 0; i < usKeys.length; ++i) {
                    var c = usKeys[i], sc = usShifted[i];
                    var key = c.toUpperCase().charCodeAt(0), skey = sc.toUpperCase().charCodeAt(0);
                    var want = { plain: plain[i], latched: shifted[i], locked: shifted[i], held: shifted[i] };
                    var got = {
                        plain: typed(function () { hwKey(key, 0, c); }),
                        latched: typed(function () { hwKey(Qt.Key_Shift, 0, ""); hwKey(key, 0, c); }),
                        locked: typed(function () {
                            hwKey(Qt.Key_Shift, 0, ""); hwKey(Qt.Key_Shift, 0, "");
                            hwKey(key, 0, c);
                            hwKey(Qt.Key_Shift, 0, "");
                        }),
                        held: typed(function () {
                            KeyInjector.sendHardwareKey(shell, true, Qt.Key_Shift, 0, "");
                            hwKey(skey, Qt.ShiftModifier, sc);
                            KeyInjector.sendHardwareKey(shell, false, Qt.Key_Shift, Qt.ShiftModifier, "");
                        })
                    };
                    var alt = orange ? kb.alternates[plain[i].toLowerCase()] : undefined;
                    if (alt !== undefined) {
                        want.orangeLatched = want.orangeHeld = alt;
                        got.orangeLatched = typed(function () { hwKey(Qt.Key_Alt, 0, ""); hwKey(key, 0, c); });
                        got.orangeHeld = typed(function () {
                            KeyInjector.sendHardwareKey(shell, true, Qt.Key_Alt, 0, "");
                            hwKey(key, Qt.AltModifier, c);
                            KeyInjector.sendHardwareKey(shell, false, Qt.Key_Alt, Qt.AltModifier, "");
                        });
                    }
                    for (var state in want)
                        if (got[state] !== want[state])
                            failures.push(layout + " US '" + c + "' " + state + ": " + JSON.stringify(got[state]) + " for " + JSON.stringify(want[state]));
                    if (a.latchedModifiers || a.lockedModifiers || a.keysDown)
                        failures.push(layout + " US '" + c + "': left latched " + a.latchedModifiers + ", locked " + a.lockedModifiers + ", keys down " + a.keysDown);
                }
            }
            compare(failures.join("\n"), "");
        }
        function test_modifierMatrixClicks() {
            shell.deviceKeyboard = { builtIn: true, orangeKey: "alt", symKey: "", alternates: kb.alternates };
            modifierMatrix(true);
        }
        function test_modifierMatrixMinimalPhone() {
            shell.deviceKeyboard = { builtIn: true, orangeKey: "", symKey: "", alternates: {} };
            kb.orange = false;
            modifierMatrix(false);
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
