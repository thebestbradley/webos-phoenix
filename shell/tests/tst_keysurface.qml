// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The touch-sensitive key surface (KeySurface, KeySurfaceInput; the Clicks
// Communicator's keys: docs/CLICKS-COMMUNICATOR.md, 1): a swipe locks past
// lockDistance mm and then scrolls, moves the cursor (selecting with
// Shift) or the cards; a key press never scrolls and a swipe never types.
// Run: qmltestrunner -import qml -import build/qml -input tests

import QtQuick
import QtTest
import Phoenix.Native
import Phoenix.Shell
import Phoenix.Sim

Item {
    id: root
    width: 320
    height: 480

    KeySurface {
        id: surface
        autoMomentum: false
        screenPixelsPerMm: 10
        gain: 2
    }
    // What the surface did.
    property var scrolls: []
    property var steps: []
    property var cardMoves: []
    property int cardEnds: 0
    Connections {
        target: surface
        function onScrolled(dx, dy, phase) { root.scrolls.push({ dx: dx, dy: dy, phase: phase }); }
        function onCursorStepped(direction, select) { root.steps.push({ direction: direction, select: select }); }
        function onCardSwiped(dx, time) { root.cardMoves.push(dx); }
        function onCardSwipeEnded() { root.cardEnds++; }
    }

    KeySurfaceInput { id: input }
    SignalSpy { id: began; target: input; signalName: "touchBegan" }
    SignalSpy { id: moved; target: input; signalName: "touchMoved" }
    SignalSpy { id: ended; target: input; signalName: "touchEnded" }
    SignalSpy { id: turned; target: input; signalName: "wheelTurned" }

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "phone"
        source: SimWindowSource {
            id: windows
            // As LsmWindowSource's: the keys for an app's field (a device's).
            property var inputKeys: []
            function sendInputKey(uid, key, modifiers, held) {
                inputKeys.push({ uid: uid, key: key, modifiers: modifiers, held: held });
                return true;
            }
        }
        system: SimSystemStatus { id: sys }
    }

    TestCase {
        name: "KeySurface"
        when: windowShown

        function init() {
            surface.mode = "scroll";
            surface.shift = false;
            surface.keyHeld = false;
            surface.stopMomentum();
            // The keys free again after the last test's swipe (keyGuard).
            tryVerify(function () { return !surface.suppressKeys; }, 1000);
            root.scrolls = [];
            root.steps = [];
            root.cardMoves = [];
            root.cardEnds = 0;
        }

        // A finger from (x0, y0) to (x1, y1) mm in n moves, dt ms apart.
        function drag(x0, y0, x1, y1, n, dt, lift) {
            var t = 1000;
            surface.touchBegin(x0, y0, t);
            for (var i = 1; i <= n; ++i) {
                t += dt;
                surface.touchMove(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, t);
            }
            if (lift !== false)
                surface.touchEnd(t);
        }
        function updates() {
            return root.scrolls.filter(function (s) { return s.phase === Qt.ScrollUpdate; });
        }

        // Under lockDistance (3 mm, half a key), nothing: a press rolls
        // the finger about a millimetre.
        function test_threshold() {
            drag(10, 10, 12.5, 10, 5, 10);
            compare(root.scrolls.length, 0);
            compare(root.steps.length, 0);
            verify(!surface.suppressKeys, "no swipe: the keys type");
            drag(10, 10, 10, 13.2, 5, 10, false);
            compare(surface.axis, "v");
            verify(surface.suppressKeys, "a swipe: the keys are dropped");
            surface.touchEnd(2000);
        }

        // Up and down it scrolls, the content following the finger, in the
        // screen's pixels (mm x screenPixelsPerMm x gain); the movement
        // that locked it counts in full.
        function test_scroll() {
            drag(10, 20, 10, 10, 10, 100);      // slowly: no flick
            compare(root.scrolls[0].phase, Qt.ScrollBegin);
            var sum = 0;
            updates().forEach(function (s) { sum += s.dy; compare(s.dx, 0); });
            fuzzyCompare(sum, -10 * 10 * 2, 0.001);
            compare(root.scrolls[root.scrolls.length - 1].phase, Qt.ScrollEnd);
        }

        // A flick goes on: momentum events, each smaller, then the end.
        function test_flickMomentum() {
            drag(10, 20, 10, 8, 6, 8);
            verify(surface.coasting, "a quick swipe coasts");
            var before = root.scrolls.length;
            surface.step(16);
            surface.step(16);
            var m = root.scrolls.slice(before);
            compare(m[0].phase, Qt.ScrollMomentum);
            verify(m[0].dy < 0 && Math.abs(m[1].dy) < Math.abs(m[0].dy), "slowing down");
            for (var i = 0; i < 400 && surface.coasting; ++i)
                surface.step(16);
            verify(!surface.coasting);
            compare(root.scrolls[root.scrolls.length - 1].phase, Qt.ScrollEnd);
            // A slow one stops where the finger lifts.
            init();
            drag(10, 20, 10, 10, 20, 100);
            verify(!surface.coasting);
        }

        // A fast swipe, then the finger held still on the keys, then
        // lifted: no flick. A touch that stops moving sends no events, so
        // the speed of the last move is old news (Android's
        // VelocityTracker: ASSUME_POINTER_STOPPED_TIME, 40 ms). A wheel's
        // touch ends by its quiet timer, its last notch being the lift: it
        // still coasts.
        function test_staleVelocityDoesNotFlick() {
            surface.touchBegin(10, 20, 1000);
            surface.touchMove(10, 10, 1020);       // 10 mm in 20 ms
            surface.touchEnd(2020);                // a second later
            verify(!surface.coasting, "held still, then lifted: no momentum");
            compare(root.scrolls[root.scrolls.length - 1].phase, Qt.ScrollEnd);
            // Lifted as it moved: a flick.
            init();
            surface.touchBegin(10, 20, 1000);
            surface.touchMove(10, 10, 1020);
            surface.touchEnd(1030);
            verify(surface.coasting, "a real flick coasts");
            surface.stopMomentum();
            // A quick wheel turn coasts after its quiet end.
            init();
            for (var i = 0; i < 6; ++i)
                surface.wheel(0, -120, 1000 + i * 8);
            tryVerify(function () { return !surface.touching; }, 1000);
            verify(surface.coasting, "a wheel's flick coasts");
            surface.stopMomentum();
        }

        // The shell's mode changing under a swipe (a card maximized, a
        // field focused) does not change the swipe: card view's swipe
        // still ends (cardSwipeEnded), a scroll still gets its ScrollEnd.
        function test_swipeKeepsItsMode() {
            surface.mode = "cards";
            surface.touchBegin(30, 10, 1000);
            surface.touchMove(20, 10, 1100);
            surface.mode = "scroll";
            surface.touchMove(15, 10, 1200);
            surface.touchEnd(1210);
            compare(root.cardEnds, 1, "card view's swipe ended");
            compare(root.scrolls.length, 0, "and scrolled nothing");
            init();
            surface.mode = "scroll";
            surface.touchBegin(10, 20, 1000);
            surface.touchMove(10, 10, 1500);
            surface.mode = "cards";
            surface.touchMove(10, 5, 1800);
            surface.touchEnd(1810);
            compare(root.scrolls[0].phase, Qt.ScrollBegin);
            compare(root.scrolls[root.scrolls.length - 1].phase, Qt.ScrollEnd, "the scroll ended");
            compare(root.cardMoves.length, 0);
        }

        // The device's surface going away with a finger down ends the
        // touch (no touch left held, the keys dropped for good).
        function test_inputGoneEndsTheTouch() {
            input.kind = "touch";
            input.unitsPerMm = 1;
            ended.clear();
            input.feed(3, 0x39, 1, 0);
            input.feed(3, 0x35, 10, 0);
            input.feed(3, 0x36, 10, 0);
            input.feed(0, 0, 0, 0);
            input.close();
            compare(ended.count, 1);
            // And the next one starts afresh.
            began.clear();
            input.feed(3, 0x39, 2, 10);
            input.feed(3, 0x35, 12, 10);
            input.feed(0, 0, 0, 10);
            compare(began.count, 1);
            input.feed(3, 0x39, -1, 20);
            input.feed(0, 0, 0, 20);
        }

        // In a text field, sideways moves the cursor a character every
        // quarter key (1.6 mm), either way; up or down still scrolls.
        function test_cursorMove() {
            surface.mode = "text";
            drag(10, 10, 10 + 3 + 1.6 * 2, 10, 8, 20);
            compare(root.steps.length, 3);       // 3 mm locked it: one step and 1.4 left, then two more
            verify(root.steps.every(function (s) { return s.direction === 1 && !s.select; }));
            compare(root.scrolls.length, 0, "no scrolling");
            init();
            surface.mode = "text";
            drag(20, 10, 20 - 4.8, 10, 6, 20);
            compare(root.steps.length, 3);
            verify(root.steps.every(function (s) { return s.direction === -1; }));
            init();
            surface.mode = "text";
            drag(10, 20, 10, 10, 5, 50);
            verify(updates().length > 0, "vertical: it scrolls");
        }

        // With Shift held, the cursor's moves select.
        function test_selectWithShift() {
            surface.mode = "text";
            surface.shift = true;
            drag(10, 10, 16, 10, 6, 20);
            verify(root.steps.length >= 3);
            verify(root.steps.every(function (s) { return s.select; }));
        }

        // In card view sideways moves the cards; up or down nothing (no
        // card is thrown away from the keyboard).
        function test_cardSwitchSignals() {
            surface.mode = "cards";
            drag(30, 10, 10, 10, 10, 20);
            var sum = 0;
            root.cardMoves.forEach(function (d) { sum += d; });
            fuzzyCompare(sum, -20 * 10 * 2, 0.001);
            compare(root.cardEnds, 1);
            init();
            surface.mode = "cards";
            drag(10, 25, 10, 5, 10, 20);
            compare(root.cardMoves.length, 0);
            compare(root.scrolls.length, 0);
        }

        // A key pressed before the swipe locks (or held as the finger
        // lands) makes the touch that key's press: nothing scrolls.
        function test_keyPressDoesNotScroll() {
            surface.touchBegin(10, 10, 1000);
            surface.touchMove(10, 11, 1010);
            surface.keyPressed();
            surface.touchMove(10, 30, 1100);
            surface.touchEnd(1200);
            compare(root.scrolls.length, 0);
            surface.keyHeld = true;
            drag(10, 10, 10, 30, 10, 20);
            compare(root.scrolls.length, 0);
            surface.keyHeld = false;
            // Once locked, a key going down does not stop the swipe (the
            // key is dropped: suppressKeys).
            drag(10, 30, 10, 20, 5, 20, false);
            surface.keyPressed();
            verify(surface.suppressKeys);
            surface.touchMove(10, 15, 1200);
            surface.touchEnd(1300);
            verify(updates().length >= 2);
        }

        // A wheel (REL_WHEEL's notches, 120 each, notchMm apart): two
        // notches lock it; it ends by itself after wheelEndDelay.
        function test_wheel() {
            surface.wheel(0, 120);
            compare(root.scrolls.length, 0);
            surface.wheel(0, 120);
            compare(surface.axis, "v");
            var sum = 0;
            updates().forEach(function (s) { sum += s.dy; });
            fuzzyCompare(sum, 2 * surface.notchMm * 10 * 2, 0.001);
            tryVerify(function () { return !surface.touching; }, 1000);
        }

        // ---- KeySurfaceInput: evdev's events, decoded -------------------------------
        function test_inputTouchDecoding() {
            input.kind = "touch";
            input.unitsPerMm = 10;
            began.clear(); moved.clear(); ended.clear();
            // ABS_MT_SLOT 0, TRACKING_ID 5, POSITION_X/Y, SYN_REPORT.
            input.feed(3, 0x2f, 0, 0);
            input.feed(3, 0x39, 5, 0);
            input.feed(3, 0x35, 100, 0);
            input.feed(3, 0x36, 50, 0);
            input.feed(0, 0, 0, 0);
            compare(began.count, 1);
            compare(began.signalArguments[0][0], 10);
            compare(began.signalArguments[0][1], 5);
            // A second finger's slot does not move the first.
            input.feed(3, 0x2f, 1, 10);
            input.feed(3, 0x35, 900, 10);
            input.feed(3, 0x2f, 0, 10);
            input.feed(3, 0x36, 80, 10);
            input.feed(0, 0, 0, 10);
            compare(moved.count, 1);
            compare(moved.signalArguments[0][0], 10);
            compare(moved.signalArguments[0][1], 8);
            input.feed(3, 0x39, -1, 20);
            input.feed(0, 0, 0, 20);
            compare(ended.count, 1);
        }

        function test_inputWheelDecoding() {
            var w = Qt.createQmlObject("import Phoenix.Native; KeySurfaceInput {}", root);
            var spy = Qt.createQmlObject("import QtTest; SignalSpy { signalName: \"wheelTurned\" }", root);
            spy.target = w;
            // REL_WHEEL 1: a notch, 120.
            w.feed(2, 0x08, 1, 0);
            w.feed(0, 0, 0, 0);
            compare(spy.count, 1);
            compare(spy.signalArguments[0][1], 120);
            compare(w.kind, "wheel");
            // With REL_WHEEL_HI_RES beside it, only the fine one counts.
            w.feed(2, 0x0b, 30, 5);
            w.feed(2, 0x08, 0, 5);
            w.feed(0, 0, 0, 5);
            compare(spy.signalArguments[1][1], 30);
            w.feed(2, 0x08, 1, 6);
            w.feed(2, 0x0b, 120, 6);
            w.feed(2, 0x06, -1, 6);      // REL_HWHEEL
            w.feed(0, 0, 0, 6);
            compare(spy.signalArguments[2][0], -120);
            compare(spy.signalArguments[2][1], 120);
            w.destroy();
            spy.destroy();
        }

        // Nothing named, nothing opened (a mouse has a wheel too).
        function test_inputNeedsAName() {
            input.config = { name: "", kind: "auto" };
            verify(!input.open());
            compare(input.devicePath, "");
        }

        // ---- In the shell ------------------------------------------------------------
        // In card view a swipe across the keys moves between the cards
        // (card view's own trackpad handling).
        function test_cardSwitchInShell() {
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
            shell.unlock();
            var cv = shell.cardView;
            windows.launch("org.webosphoenix.email", "");
            windows.launch("org.webosphoenix.messaging", "");
            windows.launch("org.webosphoenix.calendar", "");
            wait(0);
            cv.jumpTo(1);
            tryCompare(cv, "maximizeProgress", 0, 2000);
            var ks = shell.keySurface;
            compare(ks.mode, "cards");
            // Leftward across most of the keyboard, slowly: one card on.
            var mm = cv.groupSpacing() * 0.8 / ks.pixelsPerMm;
            ks.touchBegin(40, 10);
            for (var i = 1; i <= 20; ++i) {
                ks.touchMove(40 - mm * i / 20, 10);
                wait(20);
            }
            ks.touchEnd();
            tryCompare(cv, "position", 2, 2000);
        }

        // On a device the shell's keyboard is not the input method
        // (virtualKeyboard false: no imeClient), and the window source tells
        // of an app's field (LsmWindowSource, from the compositor's input
        // method): a sideways swipe moves its cursor, the arrows going
        // through the source; the field gone, it scrolls again.
        function test_appFieldWithoutTheShellsKeyboard() {
            compare(shell.virtualKeyboard, false);
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
            shell.unlock();
            var uid = windows.launch("org.webosphoenix.email", "");
            shell.cardView.maximize();
            tryVerify(function() { return shell.maximized; }, 2000);
            var ks = shell.keySurface;
            compare(ks.mode, "scroll");
            windows.inputFocusChanged(uid, true, {});
            compare(shell.imeClient, null);
            compare(ks.mode, "text");
            windows.inputKeys = [];
            var mm = ks.cursorStep * 2.5;
            ks.touchBegin(20, 10);
            for (var i = 1; i <= 10; ++i)
                ks.touchMove(20 + (ks.lockDistance + mm) * i / 10, 10);
            ks.touchEnd();
            verify(windows.inputKeys.length >= 2);
            windows.inputKeys.forEach(function(k) {
                compare(k.uid, uid);
                compare(k.key, Qt.Key_Right);
                compare(k.modifiers, Qt.NoModifier);
            });
            windows.inputFocusChanged(uid, false, {});
            compare(ks.mode, "scroll");
            windows.close(uid);
            shell.cardView.maximizeProgress = 0;
        }

        // The device's reports keep their own times (input_event's): a fast
        // swipe whose reports were read together, in one millisecond (the
        // GUI thread busy), still flicks; its speed is the reports'.
        function test_deviceReportsKeepTheirTimes() {
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
            shell.unlock();
            var uid = windows.launch("org.webosphoenix.email", "");
            shell.cardView.maximize();
            tryVerify(function() { return shell.maximized; }, 2000);
            var ks = shell.keySurface, input = shell.keySurfaceInput;
            compare(ks.mode, "scroll");
            input.kind = "touch";
            input.unitsPerMm = 10;
            // A finger at 20 mm, then up 5 mm every 10 ms, then lifted:
            // fed at once, as readEvents() drains a backlog.
            var t0 = 5000000;
            function report(y, t, lift) {
                if (lift) {
                    input.feed(3, 0x39, -1, t);
                } else {
                    input.feed(3, 0x2f, 0, t);
                    if (y === 200)
                        input.feed(3, 0x39, 7, t);
                    input.feed(3, 0x35, 100, t);
                    input.feed(3, 0x36, y, t);
                }
                input.feed(0, 0, 0, t);
            }
            report(200, t0);
            report(150, t0 + 10);
            report(100, t0 + 20);
            report(50, t0 + 30);
            report(0, t0 + 30, true);
            verify(!ks.touching);
            verify(ks.coasting, "a fast swipe coasts, whenever its reports are read");
            ks.stopMomentum();
            // The same swipe held still a second before the lift (its
            // report's time, read with the rest): no flick.
            t0 += 100000;
            report(200, t0);
            report(150, t0 + 10);
            report(100, t0 + 20);
            report(50, t0 + 30);
            report(0, t0 + 1030, true);
            verify(!ks.touching);
            verify(!ks.coasting, "held still, then lifted: no momentum");
            windows.close(uid);
            shell.cardView.maximizeProgress = 0;
        }

        // A key typed while a flick coasts (after the lift's guard) is
        // typed: it stops the coast and is not dropped.
        function test_keyDuringCoastIsTyped() {
            drag(10, 20, 10, 8, 6, 8);
            verify(surface.coasting);
            // The guard's end, however late its timer is delivered (a
            // fixed wait(keyGuard + 50) saw it still running on a busy
            // macOS runner); the coast never ends by itself here
            // (autoMomentum false), so a coast that dropped keys would
            // fail this.
            tryVerify(function () { return !surface.suppressKeys; }, 5000, "a coast alone drops no keys");
            verify(surface.coasting, "still coasting after the guard");
            surface.keyPressed();
            verify(!surface.coasting);
            verify(!surface.suppressKeys, "the key that stopped it is not dropped");
        }
        // The same with the finger landing first, as a touch to type does
        // (and a click on the simulator's drawn keyboard: its press is the
        // touch, its release the key): the landing stops the coast but
        // arms no guard, so the key it types is not dropped.
        function test_touchToTypeDuringCoastIsTyped() {
            drag(10, 20, 10, 8, 6, 8);
            verify(surface.coasting);
            // As above: the guard's end, not a fixed time.
            tryVerify(function () { return !surface.suppressKeys; }, 5000, "a coast alone drops no keys");
            verify(surface.coasting, "still coasting after the guard");
            surface.touchBegin(10, 20, 2000);
            verify(!surface.coasting, "the finger landing stops the coast");
            surface.keyPressed();
            verify(!surface.suppressKeys, "the key it types is not dropped");
            surface.touchEnd(2050);
            verify(!surface.suppressKeys);
        }

        // The mode changing under a coast (the screen locked, a card
        // maximized) stops it: the momentum is the last swipe's, not the
        // new surface's.
        function test_modeChangeStopsTheCoast() {
            drag(10, 20, 10, 8, 6, 8);
            verify(surface.coasting);
            surface.mode = "none";
            verify(!surface.coasting);
        }

        // Events the kernel dropped (SYN_DROPPED) may have held the lift:
        // the touch ends rather than staying down (and the keys dropped)
        // for good, and what follows up to the next SYN_REPORT is ignored.
        function test_inputDroppedEventsEndTheTouch() {
            input.kind = "touch";
            input.unitsPerMm = 10;
            began.clear(); moved.clear(); ended.clear();
            input.feed(3, 0x2f, 0, 0);
            input.feed(3, 0x39, 5, 0);
            input.feed(3, 0x35, 100, 0);
            input.feed(3, 0x36, 50, 0);
            input.feed(0, 0, 0, 0);
            compare(began.count, 1);
            input.feed(0, 3, 0, 10);                // SYN_DROPPED
            compare(ended.count, 1);
            input.feed(3, 0x36, 90, 10);            // part of the dropped frame
            input.feed(0, 0, 0, 10);
            compare(moved.count, 0);
            // The finger still there, no new contact: nothing until one.
            input.feed(3, 0x36, 70, 20);
            input.feed(0, 0, 0, 20);
            compare(began.count, 1);
            compare(moved.count, 0);
            input.feed(3, 0x39, -1, 30);
            input.feed(0, 0, 0, 30);
            compare(ended.count, 1);
            input.feed(3, 0x39, 6, 40);
            input.feed(3, 0x35, 100, 40);
            input.feed(3, 0x36, 50, 40);
            input.feed(0, 0, 0, 40);
            compare(began.count, 2);
            input.feed(3, 0x39, -1, 50);
            input.feed(0, 0, 0, 50);
        }

        // The system's buttons go on during a swipe and its guard: Volume
        // changes the volume (the keys a swipe drops are the typing ones),
        // and a button pressed as the finger lands does not make the touch
        // a key press.
        function test_systemKeysDuringASwipe() {
            shell.unlock();
            var ks = shell.keySurface;
            ks.stopMomentum();
            tryVerify(function () { return !shell.keyboardAccess.suppressTyping; }, 1000);
            ks.touchBegin(10, 10);
            keyPress(Qt.Key_VolumeUp);
            keyRelease(Qt.Key_VolumeUp);
            compare(ks.axis, "", "a system button is not a key of the keyboard");
            ks.touchMove(10, 20);
            verify(shell.keyboardAccess.suppressTyping);
            var v = sys.volume;
            keyClick(Qt.Key_VolumeDown);
            verify(sys.volume < v, "volume changes during a swipe");
            ks.touchEnd();
            verify(shell.keyboardAccess.suppressTyping);
            v = sys.volume;
            keyClick(Qt.Key_VolumeUp);
            verify(sys.volume > v, "and during its guard");
            compare(shell.keyboardAccess.keysDown, 0);
            tryVerify(function () { return !shell.keyboardAccess.suppressTyping; }, 1000);
        }

        // A coast is the window's it began in: another taking the focus
        // (Just Type opened over the card) stops it.
        function test_focusChangeStopsTheCoast() {
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
            shell.unlock();
            var uid = windows.launch("org.webosphoenix.email", "");
            shell.cardView.maximize();
            tryVerify(function() { return shell.maximized; }, 2000);
            var ks = shell.keySurface;
            compare(ks.mode, "scroll");
            var t = ks.now();
            ks.touchBegin(10, 20, t);
            for (var i = 1; i <= 6; ++i)
                ks.touchMove(10, 20 - 2 * i, t + 8 * i);
            ks.touchEnd(t + 48);
            verify(ks.coasting);
            shell.startJustType("");
            verify(!ks.coasting, "Just Type took the focus: no coast");
            shell.goHome ? shell.goHome() : shell.gestureBack();
            tryVerify(function () { return !shell.justTypeOpen; }, 2000);
            windows.close(uid);
            shell.cardView.maximizeProgress = 0;
        }

        // Selecting with a Shift held down on the keyboard: the app has it
        // already, so the source is told (held) and does not send its own.
        function test_physicalShiftReachesTheSource() {
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
            shell.unlock();
            var uid = windows.launch("org.webosphoenix.email", "");
            shell.cardView.maximize();
            tryVerify(function() { return shell.maximized; }, 2000);
            var ks = shell.keySurface;
            windows.inputFocusChanged(uid, true, {});
            compare(ks.mode, "text");
            windows.inputKeys = [];
            keyPress(Qt.Key_Shift);
            ks.touchBegin(20, 10);
            for (var i = 1; i <= 10; ++i)
                ks.touchMove(20 + (ks.lockDistance + ks.cursorStep * 2.5) * i / 10, 10);
            ks.touchEnd();
            keyRelease(Qt.Key_Shift);
            verify(windows.inputKeys.length >= 2);
            windows.inputKeys.forEach(function(k) {
                compare(k.modifiers, Qt.ShiftModifier);
                compare(k.held & Qt.ShiftModifier, Qt.ShiftModifier);
            });
            windows.inputFocusChanged(uid, false, {});
            windows.close(uid);
            shell.cardView.maximizeProgress = 0;
        }

        // The keys a swipe would type are dropped while it lasts.
        function test_shellDropsKeysWhileSwiping() {
            var ks = shell.keySurface;
            ks.mode;  // (bound)
            ks.touchBegin(10, 10);
            ks.touchMove(10, 20);
            verify(shell.keyboardAccess.suppressTyping);
            ks.touchEnd();
            tryVerify(function () { return !shell.keyboardAccess.suppressTyping; }, 1000);
        }
    }
}
