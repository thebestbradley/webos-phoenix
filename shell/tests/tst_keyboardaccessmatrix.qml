// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// KeyboardAccess: every key's press gets exactly one release, as the press
// was sent (key and text), and its repeats repeat the press, whatever the
// modifiers and the layout do while it is held. A matrix of layouts
// (QWERTY, QWERTZ, AZERTY), modifiers (Orange, Shift, Sym, Orange+Shift;
// held, latched and locked), the orders the keys go down and up in, the
// keyboard's own repeats and KeyboardAccess's, focus lost mid-press and the
// layout switched while a key is held. The keyboard here is a real one's
// (a US one, as a device's compositor delivers it): a key's Qt key and text
// follow the modifiers held at that moment (Shift+1 is Key_Exclam "!"),
// with and without native scan codes.
// Run: qmltestrunner -import qml -import build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Native

Item {
    id: root
    width: 400
    height: 200

    KeyboardAccess { id: access }

    // Every key event the focused item gets.
    Item {
        id: sink
        width: 10
        height: 10
        focus: true
        property var log: []
        Keys.onPressed: (e) => { log.push({ p: true, k: e.key, t: e.text, r: e.isAutoRepeat }); e.accepted = true; }
        Keys.onReleased: (e) => { log.push({ p: false, k: e.key, t: e.text, r: e.isAutoRepeat }); e.accepted = true; }
    }

    Component {
        id: otherWindow
        Window {
            width: 50
            height: 50
            visible: true
            property alias sink: otherSink
            Item {
                id: otherSink
                anchors.fill: parent
                focus: true
                property var log: []
                Keys.onPressed: (e) => { log.push({ p: true, k: e.key, t: e.text, r: e.isAutoRepeat }); e.accepted = true; }
                Keys.onReleased: (e) => { log.push({ p: false, k: e.key, t: e.text, r: e.isAutoRepeat }); e.accepted = true; }
            }
        }
    }

    TestCase {
        name: "KeyboardAccessMatrix"
        when: windowShown

        // The keys: US positions the layouts move, with Orange characters.
        readonly property var keys: ["y", "z", "q", "a", "w", "m", ";", ",", "/", "1", "2", "7"]
        readonly property string usShift: "!@#$%^&*()_+{}|:\"~<>?"
        readonly property string usBase: "1234567890-=[]\\;'`,./"
        readonly property var modKeys: ({ alt: Qt.Key_Alt, shift: Qt.Key_Shift, ctrl: Qt.Key_Control })
        readonly property var modBits: ({ alt: Qt.AltModifier, shift: Qt.ShiftModifier, ctrl: Qt.ControlModifier })
        readonly property var modScan: ({ alt: 64, shift: 50, ctrl: 37 })
        readonly property var modSets: ({ orange: ["alt"], shift: ["shift"], sym: ["ctrl"], orangeShift: ["alt", "shift"] })
        readonly property var layouts: ["auto", "qwertz", "azerty"]

        property var held: ({ alt: false, shift: false, ctrl: false })
        property bool useScan: false
        property var target: sink
        property var other: null

        function init() {
            failOnWarning(/keyToAscii/);
            access.latchingModifiers = Qt.ShiftModifier | Qt.AltModifier | Qt.ControlModifier;
            access.symKey = Qt.Key_Control;
            access.alternates = { y: ")", z: "7", q: "#", w: "1", a: "*", m: ".", ",": "0" };
            sink.forceActiveFocus();
        }
        function cleanup() {
            access.slowKeys = false;
            access.bounceKeys = false;
            access.stickyKeys = false;
            access.customRepeat = false;
            access.latchingModifiers = 0;
            access.alternates = ({});
            access.symKey = 0;
            access.layout = "auto";
        }

        function mods() {
            return (held.alt ? Qt.AltModifier : 0) | (held.shift ? Qt.ShiftModifier : 0) | (held.ctrl ? Qt.ControlModifier : 0);
        }
        // The key at US position `c` as the keyboard sends it now.
        function key(press, c, repeat) {
            var ch = c;
            if (held.shift) {
                var i = usBase.indexOf(c);
                ch = i >= 0 ? usShift[i] : c.toUpperCase();
            }
            var letter = ch.toLowerCase() !== ch.toUpperCase();
            var code = letter ? ch.toUpperCase().charCodeAt(0) : ch.charCodeAt(0);
            var text = held.ctrl ? (letter ? String.fromCharCode(ch.toUpperCase().charCodeAt(0) - 64) : "") : ch;
            KeyInjector.sendHardwareKey(target, press, code, mods(), text, repeat === true,
                                        useScan ? 100 + keys.indexOf(c) : 0);
        }
        // A modifier key: a press carries the modifiers before it, a release
        // its own too (as xkb's).
        function mod(press, m) {
            if (press) {
                KeyInjector.sendHardwareKey(target, true, modKeys[m], mods(), "", false, useScan ? modScan[m] : 0);
                held[m] = true;
            } else {
                KeyInjector.sendHardwareKey(target, false, modKeys[m], mods(), "", false, useScan ? modScan[m] : 0);
                held[m] = false;
            }
        }
        // The keyboard's own repeat (xkb's: a release and a press).
        function nativeRepeat(c) {
            key(false, c, true);
            key(true, c, true);
        }

        // What `log` breaks: a release or repeat of no press held, or a press
        // never released.
        function check(log, where) {
            var out = [];
            var bad = [];
            function show(e) { return e.k.toString(16) + "/" + JSON.stringify(e.t); }
            for (var i = 0; i < log.length; ++i) {
                var e = log[i];
                if (e.p && !e.r) {
                    out.push(e);
                    continue;
                }
                var j = -1;
                for (var n = 0; n < out.length; ++n)
                    if (out[n].k === e.k && out[n].t === e.t) { j = n; break; }
                if (j < 0)
                    bad.push(where + (e.r ? (e.p ? "repeat " : "repeat release ") : "release ") + show(e) + " of no press held");
                else if (!e.p && !e.r)
                    out.splice(j, 1);
            }
            out.forEach(function (e) { bad.push(where + "press " + show(e) + " never released"); });
            return bad;
        }

        // One cell: steps, a list of "md" (the modifiers down), "mu" (up),
        // "tap" (each pressed and let go: latched), "kd", "ku" (the key),
        // "rep" (a repeat: the keyboard's, or KeyboardAccess's for a while),
        // "switch" (the next layout), "blur" (another window takes the
        // keyboard), "focus" (back).
        function run(layout, set, steps, c, repeat) {
            access.layout = layout;
            access.customRepeat = repeat === "custom";
            access.repeatDelay = 20;
            access.repeatInterval = 20;
            access.clearModifiers();
            held = { alt: false, shift: false, ctrl: false };
            target = sink;
            sink.log = [];
            if (other)
                other.sink.log = [];
            var ms = modSets[set] || [];
            steps.forEach(function (s) {
                if (s === "md") ms.forEach(function (m) { mod(true, m); });
                else if (s === "mu") ms.slice().reverse().forEach(function (m) { mod(false, m); });
                else if (s === "tap") ms.forEach(function (m) { mod(true, m); mod(false, m); });
                else if (s === "kd") key(true, c);
                else if (s === "ku") key(false, c);
                else if (s === "rep") {
                    if (repeat === "native") nativeRepeat(c);
                    else if (repeat === "custom") wait(70);
                } else if (s === "switch") {
                    access.layout = layouts[(layouts.indexOf(access.layout) + 1) % layouts.length];
                } else if (s === "blur") {
                    other.requestActivate();
                    // (Its focus item once it has the keyboard: active is
                    // true before the window system's event comes.)
                    tryVerify(function () { return other.activeFocusItem === other.sink; }, 2000);
                    target = other.sink;
                } else if (s === "focus") {
                    root.Window.window.requestActivate();
                    tryVerify(function () { return other.activeFocusItem === null; }, 2000);
                    sink.forceActiveFocus();
                    target = sink;
                }
            });
            if (repeat === "custom")
                wait(50);           // no repeat after the release
            var where = [layout, set, steps.join(" "), JSON.stringify(c), useScan ? "scan" : "noscan", repeat].join(" | ") + ": ";
            var bad = check(sink.log, where);
            if (other)
                bad = bad.concat(check(other.sink.log, where + "other window: "));
            if (access.keysDown !== 0)
                bad.push(where + "keysDown " + access.keysDown);
            access.clearModifiers();
            if (access.heldModifiers !== 0)
                bad.push(where + "heldModifiers " + access.heldModifiers);
            return bad;
        }

        readonly property var heldOrders: [
            ["md", "kd", "rep", "ku", "mu"],
            ["md", "kd", "rep", "mu", "rep", "ku"],
            ["kd", "rep", "md", "rep", "ku", "mu"],
        ]
        readonly property var latchedOrders: [
            ["tap", "kd", "rep", "ku"],
            ["tap", "kd", "rep", "tap", "rep", "ku"],
        ]
        readonly property var lockedOrders: [
            ["tap", "tap", "kd", "rep", "ku", "tap"],
            ["tap", "tap", "kd", "rep", "tap", "rep", "ku"],
        ]

        // A cell's problems: bad holds each failing cell's, one list each.
        function cell(bad, problems) {
            if (problems.length)
                bad.push(problems);
        }
        function report(cells, bad) {
            console.log("KeyboardAccess matrix: " + cells + " cells, " + bad.length + " failing");
            bad.forEach(function (b) { console.log("  " + b.join("; ")); });
            compare(bad.length, 0, bad.length + " of " + cells + " cells failed; first: " + (bad[0] || []).join("; "));
        }

        function test_matrix() {
            var orders = heldOrders.concat(latchedOrders, lockedOrders);
            var bad = [];
            var cells = 0;
            [false, true].forEach(function (scan) {
                useScan = scan;
                layouts.forEach(function (layout) {
                    for (var set in modSets) {
                        orders.forEach(function (steps) {
                            keys.forEach(function (c) {
                                ["none", "native"].forEach(function (rep) {
                                    cell(bad, run(layout, set, steps, c, rep));
                                    ++cells;
                                });
                            });
                        });
                    }
                });
            });
            useScan = false;
            report(cells, bad);
        }

        // KeyboardAccess's own repeat: the press's text, and none once the
        // key is let go.
        function test_matrixCustomRepeat() {
            var orders = heldOrders.concat(latchedOrders, lockedOrders);
            var bad = [];
            var cells = 0;
            useScan = true;
            layouts.forEach(function (layout) {
                for (var set in modSets) {
                    orders.forEach(function (steps) {
                        ["y", ";", "1"].forEach(function (c) {
                            cell(bad, run(layout, set, steps, c, "custom"));
                            ++cells;
                        });
                    });
                }
            });
            useScan = false;
            report(cells, bad);
        }

        // The layout switched while a key is held.
        function test_matrixLayoutSwitch() {
            var bad = [];
            var cells = 0;
            var orders = [
                ["kd", "switch", "rep", "ku"],
                ["md", "kd", "switch", "rep", "mu", "rep", "ku"],
                ["md", "kd", "rep", "switch", "ku", "mu"],
                ["tap", "kd", "switch", "rep", "ku"],
            ];
            [false, true].forEach(function (scan) {
                useScan = scan;
                layouts.forEach(function (layout) {
                    for (var set in modSets) {
                        orders.forEach(function (steps) {
                            keys.forEach(function (c) {
                                ["none", "native"].forEach(function (rep) {
                                    cell(bad, run(layout, set, steps, c, rep));
                                    ++cells;
                                });
                            });
                        });
                    }
                });
            });
            useScan = false;
            report(cells, bad);
        }

        // Focus lost mid-press: the window that had the key gets its
        // release, and the one that gets the keyboard no release of a key it
        // never saw pressed.
        function test_matrixFocusLoss() {
            other = otherWindow.createObject(root);
            var bad = [];
            var cells = 0;
            var orders = [
                ["md", "kd", "blur", "ku", "mu", "focus"],
                ["md", "kd", "blur", "mu", "ku", "focus"],
                ["tap", "kd", "blur", "ku", "focus"],
            ];
            [false, true].forEach(function (scan) {
                useScan = scan;
                layouts.forEach(function (layout) {
                    for (var set in modSets) {
                        orders.forEach(function (steps) {
                            ["y", "1"].forEach(function (c) {
                                cell(bad, run(layout, set, steps, c, "none"));
                                ++cells;
                            });
                        });
                    }
                });
            });
            useScan = false;
            other.destroy();
            other = null;
            report(cells, bad);
        }
        // ---- The accessibility rules (slow keys, bounce keys, sticky keys,
        // KeyboardAccess's repeat), alone and together, with two and three
        // keys held at once and let go in any order, each held past the slow
        // keys delay or not. Each key's press types once if it counts (held
        // past slowKeysDelay with slow keys; with bounce keys, not pressed
        // again within bounceKeysDelay of its own release) and never
        // otherwise; every press typed gets one release; nothing stays held
        // or waiting to type.
        readonly property int slowDelay: 60
        readonly property int bounceDelay: 200
        readonly property var a11ySets: [
            ["slow"], ["bounce"], ["sticky"], ["repeat"],
            ["slow", "bounce"], ["slow", "sticky"], ["slow", "repeat"], ["bounce", "sticky"],
            ["bounce", "repeat"], ["sticky", "repeat"], ["slow", "bounce", "sticky", "repeat"],
        ]
        // Keys a, b, c down (+) and up (-); T: a wait past the slow keys
        // delay (well inside bounce keys'); W: past bounce keys'.
        readonly property var overlapOrders: [
            "a+ b+ a- b-",
            "a+ b+ T a- b-",
            "a+ b+ a- T b-",
            "a+ T b+ a- b-",
            "a+ b+ T b- a-",
            "a+ b+ b- T a-",
            "a+ b+ c+ b- T a- c-",
            "a+ b+ c+ T c- a- b-",
            "a+ b+ a- c+ T b- c-",
            "a+ T b+ T c+ a- b- T c-",
            "a+ a- a+ T a-",
            "a+ T a- a+ T a-",
            "a+ T a- W a+ T a-",
            "a+ T a- b+ T b-",
            "a+ a- b+ b- a+ T a-",
        ]
        readonly property var physical: ({ a: "a", b: "w", c: "1" })

        // The key of a, b, c a delivered Qt key is (shifted or not).
        function physOf(k) {
            for (var n in physical) {
                var c = physical[n];
                var i = usBase.indexOf(c);
                if (k === c.toUpperCase().charCodeAt(0) || (i >= 0 && k === usShift.charCodeAt(i)))
                    return n;
            }
            return null;
        }

        function runA11y(opts, order, prefix) {
            function on(o) { return opts.indexOf(o) >= 0; }
            access.layout = "auto";
            access.latchingModifiers = 0;
            access.alternates = ({});
            access.symKey = 0;
            access.slowKeysDelay = slowDelay;
            access.slowKeys = on("slow");
            access.bounceKeysDelay = bounceDelay;
            access.bounceKeys = on("bounce");
            if (on("bounce"))
                wait(bounceDelay + 50);         // the last cell's releases are past
            access.stickyKeys = on("sticky");
            access.repeatDelay = 40;
            access.repeatInterval = 25;
            access.customRepeat = on("repeat");
            access.clearModifiers();
            held = { alt: false, shift: false, ctrl: false };
            target = sink;
            useScan = true;
            sink.log = [];
            var where = [opts.join("+"), prefix || "-", order].join(" | ") + ": ";
            var presses = [];
            var open = {};
            var lastRel = {};
            var bad = [];
            var steps = ((prefix ? prefix + " " : "") + order).split(" ");
            steps.forEach(function (s) {
                if (s === "T" || s === "W") {
                    wait(s === "T" ? slowDelay * 2.5 : bounceDelay + 150);
                    for (var o in open)
                        open[o].long = true;
                    return;
                }
                if (s === "latch" || s === "lock") {
                    for (var t = 0; t < (s === "lock" ? 2 : 1); ++t) {
                        if (t && on("bounce"))
                            wait(bounceDelay + 150);
                        mod(true, "shift");
                        if (on("slow"))
                            wait(slowDelay * 2.5);
                        mod(false, "shift");
                    }
                    return;
                }
                var n = s[0];
                var p;
                if (s[1] === "+") {
                    p = { n: n, from: sink.log.length, long: false,
                          bounced: on("bounce") && lastRel[n] !== undefined && Date.now() - lastRel[n] < bounceDelay };
                    open[n] = p;
                    key(true, physical[n]);
                } else {
                    p = open[n];
                    delete open[n];
                    key(false, physical[n]);
                    p.to = sink.log.length;
                    if (!p.bounced)
                        lastRel[n] = Date.now();
                    presses.push(p);
                }
            });
            wait(slowDelay * 2.5);              // nothing left waiting types now
            var counted = presses.map(function () { return 0; });
            sink.log.forEach(function (e, i) {
                if (!e.p || e.r)
                    return;
                var n = physOf(e.k);
                if (!n)
                    return;                     // a modifier
                var j = -1;
                for (var q = 0; q < presses.length; ++q)
                    if (presses[q].n === n && i >= presses[q].from && i < presses[q].to) { j = q; break; }
                if (j < 0)
                    bad.push(where + "typed " + n + " while not held");
                else
                    ++counted[j];
            });
            presses.forEach(function (p, j) {
                var expect = p.bounced ? 0 : (on("slow") && !p.long ? 0 : 1);
                if (counted[j] !== expect)
                    bad.push(where + "press " + (j + 1) + " (" + p.n + (p.long ? ", held long" : "")
                             + (p.bounced ? ", bounced" : "") + ") typed " + counted[j] + " times, not " + expect);
            });
            bad = bad.concat(check(sink.log, where));
            if (access.keysDown !== 0)
                bad.push(where + "keysDown " + access.keysDown);
            access.clearModifiers();
            if (access.heldModifiers !== 0)
                bad.push(where + "heldModifiers " + access.heldModifiers);
            access.slowKeys = false;
            access.bounceKeys = false;
            access.stickyKeys = false;
            access.customRepeat = false;
            useScan = false;
            return bad;
        }

        function test_matrixAccessibility() {
            var bad = [];
            var cells = 0;
            a11ySets.forEach(function (opts) {
                var prefixes = opts.indexOf("sticky") >= 0 ? ["latch", "lock"] : [""];
                prefixes.forEach(function (prefix) {
                    overlapOrders.forEach(function (order) {
                        cell(bad, runA11y(opts, order, prefix));
                        ++cells;
                    });
                });
            });
            report(cells, bad);
        }
    }
}
