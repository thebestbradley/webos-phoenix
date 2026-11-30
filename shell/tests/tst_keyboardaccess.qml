// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Keyboard accessibility (GAPS V8 (4)): sticky, slow and bounce keys and
// the key repeat, on keys from the keyboard.
// Run: qmltestrunner -import qml -import build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Native

Item {
    id: root
    width: 400
    height: 200

    KeyboardAccess { id: access }
    // The shell's system buttons (Shell.qml systemKeys).
    SystemKeys { id: sysKeys; keys: [Qt.Key_VolumeUp, Qt.Key_PowerOff, Qt.Key_F9] }
    SignalSpy { id: sysPressed; target: sysKeys; signalName: "pressed" }

    TextInput {
        id: field
        width: 300
        height: 40
        focus: true
        // The keys' releases, as the field gets them.
        property var released: []
        Keys.onReleased: (e) => { if (!e.isAutoRepeat) released.push(e.key); }
    }

    // A simulator shortcut with the Communicator's Orange (Alt) in it
    // (phoenix-sim's Ctrl+Alt+digit entries; sim.qml simActions).
    Shortcut {
        id: chordShortcut
        property int fired: 0
        sequence: "Ctrl+Alt+1"
        context: Qt.ApplicationShortcut
        onActivated: fired++
    }

    TestCase {
        name: "KeyboardAccess"
        when: windowShown

        function init() {
            // A key QTest cannot map to a character (qasciikey.cpp
            // keyToAscii) is a warning on Qt 6.11 but QTEST_ASSERT(false), an
            // abort, on 6.8, the device's Qt: fail on the warning here too.
            failOnWarning(/keyToAscii/);
            field.text = "";
            field.released = [];
            field.forceActiveFocus();
        }
        function cleanup() {
            access.stickyKeys = false;
            access.slowKeys = false;
            access.bounceKeys = false;
            access.customRepeat = false;
            access.latchingModifiers = 0;
            access.alternates = ({});
            access.symKey = 0;
            access.suppressTyping = false;
            access.layout = "auto";
            access.keyRemap = ({});
            wait(access.bounceKeysDelay + 50);
        }

        function test_offChangesNothing() {
            keyClick(Qt.Key_A);
            keyClick(Qt.Key_B);
            compare(field.text, "ab");
            verify(access.hardwareKeySeen);
        }

        // Shift alone holds for the next key; twice stays down until
        // pressed again.
        function test_stickyKeys() {
            access.stickyKeys = true;
            keyClick(Qt.Key_Shift);
            compare(access.latchedModifiers, Qt.ShiftModifier);
            keyClick(Qt.Key_A, Qt.NoModifier);
            keyClick(Qt.Key_B);
            compare(field.text, "Ab");
            compare(access.latchedModifiers, 0);
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_Shift);
            compare(access.lockedModifiers, Qt.ShiftModifier);
            keyClick(Qt.Key_C);
            keyClick(Qt.Key_D);
            compare(field.text, "AbCD");
            keyClick(Qt.Key_Shift);
            compare(access.lockedModifiers, 0);
            keyClick(Qt.Key_E);
            compare(field.text, "AbCDe");
            // Held with the key, Shift is just Shift: nothing latches.
            // (QtTest types the letter in lower case whatever the Shift.)
            keyPress(Qt.Key_Shift);
            keyClick(Qt.Key_F, Qt.ShiftModifier);
            keyRelease(Qt.Key_Shift);
            compare(access.latchedModifiers, 0);
            compare(field.text.length, 6);
            // Turning it off lets go of anything latched.
            keyClick(Qt.Key_Shift);
            access.stickyKeys = false;
            compare(access.latchedModifiers, 0);
        }

        // A key counts only once held slowKeysDelay ms.
        function test_slowKeys() {
            access.slowKeys = true;
            access.slowKeysDelay = 200;
            var ignored = signalSpy.createObject(root, { target: access, signalName: "keyIgnored" });
            keyClick(Qt.Key_X);
            compare(field.text, "");
            compare(ignored.count, 1);
            keyPress(Qt.Key_Y);
            compare(field.text, "");
            wait(300);
            compare(field.text, "y");
            keyRelease(Qt.Key_Y);
            compare(field.text, "y");
            ignored.destroy();
        }

        // A key pressed again within bounceKeysDelay ms of its release is
        // dropped.
        function test_bounceKeys() {
            access.bounceKeys = true;
            access.bounceKeysDelay = 300;
            keyClick(Qt.Key_Q);
            keyClick(Qt.Key_Q);
            compare(field.text, "q");
            keyClick(Qt.Key_W);
            compare(field.text, "qw");
            wait(400);
            keyClick(Qt.Key_W);
            compare(field.text, "qww");
        }

        // A held key repeats after repeatDelay, then every repeatInterval.
        function test_customRepeat() {
            access.customRepeat = true;
            access.repeatDelay = 150;
            access.repeatInterval = 50;
            keyPress(Qt.Key_R);
            compare(field.text, "r");
            wait(100);
            compare(field.text, "r");
            wait(250);
            keyRelease(Qt.Key_R);
            var n = field.text.length;
            verify(n >= 3 && n <= 8, "repeated " + n + " times");
            wait(150);
            compare(field.text.length, n);
            // A delay of 0: no repeat at all.
            field.text = "";
            access.repeatDelay = 0;
            keyPress(Qt.Key_S);
            wait(300);
            keyRelease(Qt.Key_S);
            compare(field.text, "s");
        }

        // Settings > Text Assist > Hardware Keyboard (GAPS V8 (5)): the
        // layout, from a US keyboard's keys by their place.
        function test_layout() {
            access.layout = "qwertz";
            keyClick(Qt.Key_Y);
            keyClick(Qt.Key_Z);
            keyClick(Qt.Key_Semicolon);
            keyClick(Qt.Key_At, Qt.ShiftModifier);      // Shift+2
            compare(field.text, "zyö\"");
            field.text = "";
            access.layout = "azerty";
            keyClick(Qt.Key_Q);
            keyClick(Qt.Key_W);
            keyClick(Qt.Key_2);
            keyClick(Qt.Key_Semicolon);
            keyClick(Qt.Key_A, Qt.ShiftModifier);
            compare(field.text, "azémQ");
            // Shortcuts keep their keys' letters (Ctrl+A on its place).
            field.text = "select me";
            keyClick(Qt.Key_A, Qt.ControlModifier);
            compare(field.selectedText, "select me");
            access.layout = "auto";
            field.text = "";
            keyClick(Qt.Key_Y);
            compare(field.text, "y");
        }

        // The modifier keys remapped (as macOS's Modifier Keys), and the
        // TouchPad keyboard's keyboard key (here Caps Lock remapped to it).
        function test_keyRemap() {
            access.keyRemap = { capslock: "control" };
            field.text = "select me";
            keyPress(Qt.Key_CapsLock);
            keyClick(Qt.Key_A);
            keyRelease(Qt.Key_CapsLock);
            compare(field.selectedText, "select me", "Caps Lock as Ctrl: Ctrl+A");
            field.text = "";
            keyClick(Qt.Key_B);
            compare(field.text, "b", "let go: no Ctrl");
            // Ctrl made Meta: Ctrl+A no longer selects all.
            access.keyRemap = { control: "meta" };
            field.text = "abc";
            field.cursorPosition = 3;
            var spy = signalSpy.createObject(root, { target: access, signalName: "keyboardKeyPressed" });
            keyClick(Qt.Key_A, Qt.ControlModifier);
            compare(field.selectedText, "");
            // Caps Lock as the keyboard key: the signal, nothing typed.
            access.keyRemap = { capslock: "keyboard" };
            keyClick(Qt.Key_CapsLock);
            compare(spy.count, 1);
            // "none": the key does nothing.
            access.keyRemap = { alt: "none" };
            keyClick(Qt.Key_Alt);
            access.keyRemap = ({});
            spy.destroy();
        }

        // A keyboard built into the device, as the Pre's and the Clicks
        // Communicator's: Shift and Orange (Alt) latch for the next key and
        // lock pressed twice, sticky keys or not; Orange types the keys'
        // alternates.
        function test_builtInLatching() {
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier;
            access.alternates = { w: "1", e: "2" };
            keyClick(Qt.Key_Shift);
            compare(access.latchedModifiers, Qt.ShiftModifier);
            keyClick(Qt.Key_A);
            keyClick(Qt.Key_B);
            compare(field.text, "Ab");
            keyClick(Qt.Key_Alt);
            keyClick(Qt.Key_W);
            keyClick(Qt.Key_W);
            compare(field.text, "Ab1w", "Orange latched for one key");
            keyClick(Qt.Key_Alt);
            keyClick(Qt.Key_Alt);
            compare(access.lockedModifiers, Qt.AltModifier);
            keyClick(Qt.Key_W);
            keyClick(Qt.Key_E);
            compare(field.text, "Ab1w12", "Orange locked");
            keyClick(Qt.Key_Alt);
            compare(access.lockedModifiers, 0);
            // Held with the key, Orange types its character too.
            keyPress(Qt.Key_Alt);
            keyClick(Qt.Key_E, Qt.AltModifier);
            keyRelease(Qt.Key_Alt);
            compare(field.text, "Ab1w122");
            // Control does not latch (only the ones named).
            keyClick(Qt.Key_Control);
            compare(access.latchedModifiers, 0);
        }

        // A key that a shortcut takes is another key since the modifier
        // went down: Ctrl+Alt+1 (a phoenix-sim shortcut) left Orange
        // latched, as Qt sends the 1 to the shortcut and never as a key
        // press, so Alt looked pressed and let go on its own.
        function test_shortcutDoesNotLatch() {
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier;
            chordShortcut.fired = 0;
            keyPress(Qt.Key_Control);
            keyPress(Qt.Key_Alt, Qt.ControlModifier);
            keyClick(Qt.Key_1, Qt.ControlModifier | Qt.AltModifier);
            keyRelease(Qt.Key_Alt, Qt.ControlModifier);
            keyRelease(Qt.Key_Control);
            compare(chordShortcut.fired, 1, "the shortcut ran");
            compare(access.latchedModifiers, 0, "Orange not latched");
            keyClick(Qt.Key_W);
            compare(field.text, "w");
            // On its own it still latches.
            keyClick(Qt.Key_Alt);
            compare(access.latchedModifiers, Qt.AltModifier);
            keyClick(Qt.Key_Alt);
            keyClick(Qt.Key_Alt);
            compare(access.lockedModifiers, 0);
        }

        // A latched or locked Shift is a held one for every key, not only
        // the letters: sticky Shift then 1 is "!" (it typed "1" with Shift,
        // so a sticky-keys user had no "!" at all), in the layout the
        // keyboard has, and the key's release is the shifted key its press
        // was. Orange with it still types the key's Orange character.
        function test_latchedShiftShiftsSymbols() {
            access.stickyKeys = true;
            [Qt.Key_1, Qt.Key_Period, Qt.Key_Slash].forEach(function (k) {
                keyClick(Qt.Key_Shift);
                keyClick(k);
            });
            compare(field.text, "!>?");
            compare(field.released, [Qt.Key_Shift, Qt.Key_Exclam, Qt.Key_Shift, Qt.Key_Greater, Qt.Key_Shift, Qt.Key_Question]);
            compare(access.keysDown, 0);
            // Locked: every key shifted until Shift again.
            field.text = "";
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_2);
            keyClick(Qt.Key_A);
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_2);
            compare(field.text, "@A2");
            // QWERTZ's Shift+1 and Shift+7 (the layout's own), and its Z.
            field.text = "";
            access.layout = "qwertz";
            [Qt.Key_1, Qt.Key_7, Qt.Key_Y].forEach(function (k) {
                keyClick(Qt.Key_Shift);
                keyClick(k);
            });
            compare(field.text, "!/Z");
            access.layout = "auto";
            // A built-in keyboard's: Shift and Orange latched, the Orange character.
            access.stickyKeys = false;
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier;
            access.alternates = { ".": "$" };
            field.text = "";
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_Alt);
            keyClick(Qt.Key_Period);
            keyClick(Qt.Key_Shift);
            keyClick(Qt.Key_Period);
            compare(field.text, "$>");
        }

        // A held key with Orange repeats its Orange character, from the
        // keyboard's own repeat and from KeyboardAccess's (it repeated the
        // plain letter: "1www").
        function test_orangeRepeat() {
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier;
            access.alternates = { w: "1" };
            // The keyboard's own repeat.
            keyClick(Qt.Key_Alt);
            KeyInjector.sendHardwareKey(field, true, Qt.Key_W, 0, "w");
            KeyInjector.sendHardwareKey(field, true, Qt.Key_W, 0, "w", true);
            KeyInjector.sendHardwareKey(field, true, Qt.Key_W, 0, "w", true);
            KeyInjector.sendHardwareKey(field, false, Qt.Key_W, 0, "w");
            compare(field.text, "111", "the keyboard's repeat");
            // Ours (custom repeat).
            field.text = "";
            access.customRepeat = true;
            access.repeatDelay = 100;
            access.repeatInterval = 40;
            keyClick(Qt.Key_Alt);
            KeyInjector.sendHardwareKey(field, true, Qt.Key_W, 0, "w");
            // Held until two repeats came, however late the timer runs: a
            // fixed wait(260) saw only one on a busy macOS runner (each
            // repeat starts the next interval when it is delivered, so a
            // stalled event loop fits fewer into a fixed time).
            tryVerify(function () { return field.text.length >= 3; }, 5000, "two repeats while held");
            KeyInjector.sendHardwareKey(field, false, Qt.Key_W, 0, "w");
            compare(field.text.replace(/1/g, ""), "", "custom repeat: " + field.text);
        }

        // Orange held or latched types the same character with a layout
        // that moves keys: the alternate of the key's character in that
        // layout (held, the layout was skipped: QWERTZ's Z typed Y's ")",
        // latched it typed "7").
        function test_orangeWithLayout() {
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier;
            access.alternates = { q: "#", w: "1", y: ")", z: "7", a: "*", m: ".", ",": "0" };
            var cases = { qwertz: [Qt.Key_Y, Qt.Key_Z], azerty: [Qt.Key_Q, Qt.Key_A, Qt.Key_W, Qt.Key_Z, Qt.Key_Semicolon, Qt.Key_M] };
            for (var layout in cases) {
                access.layout = layout;
                cases[layout].forEach(function (k) {
                    field.text = "";
                    keyPress(Qt.Key_Alt);
                    keyClick(k, Qt.AltModifier);
                    keyRelease(Qt.Key_Alt);
                    var held = field.text;
                    field.text = "";
                    keyClick(Qt.Key_Alt);
                    keyClick(k);
                    var latched = field.text;
                    compare(held, latched, layout + " key " + k + ": held and latched Orange");
                    verify(held.length === 1, layout + " key " + k + " typed " + held);
                });
            }
            // QWERTZ's Z (the US Y key) is "7".
            access.layout = "qwertz";
            field.text = "";
            keyPress(Qt.Key_Alt);
            keyClick(Qt.Key_Y, Qt.AltModifier);
            keyRelease(Qt.Key_Alt);
            compare(field.text, "7");
            access.layout = "auto";
        }

        // Keys held when the window loses the keyboard (their releases go
        // elsewhere) are not held for ever: the key surface would never
        // scroll again (keysDown), Shift would always select.
        function test_heldKeysLetGoOnFocusLoss() {
            keyPress(Qt.Key_Shift);
            keyPress(Qt.Key_A);
            compare(access.keysDown, 1);
            verify(access.heldModifiers & Qt.ShiftModifier);
            // Another window takes the keyboard.
            var other = Qt.createQmlObject("import QtQuick; Window { width: 50; height: 50; visible: true }", root);
            other.requestActivate();
            tryCompare(access, "keysDown", 0, 1000);
            compare(access.heldModifiers & Qt.ShiftModifier, 0);
            other.destroy();
            root.Window.window.requestActivate();
            tryVerify(function () { return root.Window.active; }, 1000);
            keyRelease(Qt.Key_A);
            keyRelease(Qt.Key_Shift);
            compare(access.keysDown, 0);
        }

        // The Sym key on its own (the Pre's: Control, PreKeymap.h:42).
        function test_symKey() {
            access.symKey = Qt.Key_Control;
            var spy = signalSpy.createObject(root, { target: access, signalName: "symKeyTapped" });
            keyClick(Qt.Key_Control);
            compare(spy.count, 1);
            keyPress(Qt.Key_Control);
            keyClick(Qt.Key_A, Qt.ControlModifier);
            keyRelease(Qt.Key_Control);
            compare(spy.count, 1, "with another key it is a modifier");
            spy.destroy();
        }

        // Sym and the held modifiers follow the modifier keys as Settings
        // remaps them: a Control made nothing is no Sym; an Alt made
        // Control is; Caps Lock made Control is held Control.
        function test_symAndHeldFollowRemap() {
            access.symKey = Qt.Key_Control;
            var spy = signalSpy.createObject(root, { target: access, signalName: "symKeyTapped" });
            access.keyRemap = { control: "none" };
            keyClick(Qt.Key_Control);
            compare(spy.count, 0, "Control made nothing");
            access.keyRemap = { alt: "control" };
            keyClick(Qt.Key_Alt);
            compare(spy.count, 1, "Alt made Control is Sym");
            access.keyRemap = { capslock: "control" };
            keyPress(Qt.Key_CapsLock);
            verify(access.heldModifiers & Qt.ControlModifier, "Caps Lock made Control is held Control");
            keyRelease(Qt.Key_CapsLock);
            compare(access.heldModifiers & Qt.ControlModifier, 0);
            spy.destroy();
        }

        // For the key surface: the keys held, Shift held, and a swipe's
        // keys dropped.
        function test_keySurfaceState() {
            keyPress(Qt.Key_Shift);
            verify(access.heldModifiers & Qt.ShiftModifier);
            keyRelease(Qt.Key_Shift);
            compare(access.heldModifiers & Qt.ShiftModifier, 0);
            keyPress(Qt.Key_A);
            compare(access.keysDown, 1);
            keyRelease(Qt.Key_A);
            compare(access.keysDown, 0);
            field.text = "";
            access.suppressTyping = true;
            keyClick(Qt.Key_X);
            access.suppressTyping = false;
            keyClick(Qt.Key_Y);
            compare(field.text, "y");
            // A key pressed while suppressed: its release is dropped too.
            access.suppressTyping = true;
            keyPress(Qt.Key_Z);
            access.suppressTyping = false;
            keyRelease(Qt.Key_Z);
            compare(field.text, "y");
        }

        // A swipe drops the keyboard's typing keys, never the system's
        // buttons (Power, the volume, and the ones passKeys adds), whichever
        // filter sees them first; nor do those count as keys held or
        // pressed for the key surface.
        function test_suppressionPassesSystemKeys() {
            // Made last, so its filter runs before SystemKeys'.
            var a = Qt.createQmlObject("import Phoenix.Native; KeyboardAccess {}", root);
            var pressedSpy = signalSpy.createObject(root, { target: a, signalName: "hardwareKeyPressed" });
            a.passKeys = [Qt.Key_F9];
            a.suppressTyping = true;
            sysPressed.clear();
            keyPress(Qt.Key_VolumeUp);
            compare(a.keysDown, 0);
            keyRelease(Qt.Key_VolumeUp);
            // Power through the platform's queue as the keyboard's keys
            // come: QTest has no character for Key_PowerOff (see init()).
            KeyInjector.sendHardwareKey(field, true, Qt.Key_PowerOff, 0, "");
            KeyInjector.sendHardwareKey(field, false, Qt.Key_PowerOff, 0, "");
            keyClick(Qt.Key_F9);
            compare(sysPressed.count, 3);
            compare(pressedSpy.count, 0);
            keyClick(Qt.Key_X);
            compare(field.text, "", "typing is still dropped");
            compare(pressedSpy.count, 1);       // (the key surface hears of it)
            a.suppressTyping = false;
            keyClick(Qt.Key_X);
            compare(pressedSpy.count, 2);
            a.destroy();
            pressedSpy.destroy();
        }
    }

    Component {
        id: signalSpy
        SignalSpy {}
    }
}
