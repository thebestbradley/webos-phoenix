// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A touch-sensitive key surface: the Clicks Communicator's keys, which
// scroll when a finger swipes across them (TechCrunch, 2 January 2026:
// "Scroll through your inbox"; docs/CLICKS-COMMUNICATOR.md, 1). How Clicks
// does it is not known, so this is Phoenix's own behaviour, in webOS's
// manner (a finger's swipe locks to an axis, then follows, and a flick
// carries on):
//
//   mode "scroll"  a swipe scrolls what has the focus, the content
//                  following the finger, and a flick goes on with momentum
//   mode "text"    with a text field in use: sideways, the cursor moves a
//                  character every cursorStep mm (selecting with Shift held:
//                  GAPS V4's cursor control); up or down, it scrolls
//   mode "cards"   card view: sideways it moves between the cards, as a
//                  trackpad's swipe does (TrackpadSwipe, cardSwiped);
//                  up or down nothing (a card is never thrown away from
//                  the keyboard)
//   mode "none"    nothing (the lock screen)
//
// A press is a key and a swipe never types: the swipe locks only once the
// finger has gone lockDistance mm, a key pressed before that (or held as
// the finger lands) makes the whole touch a key press, nothing scrolls
// until the finger lifts; once locked, suppressKeys is true (the shell
// drops the keyboard's keys: KeyboardAccess.suppressTyping) until keyGuard
// ms after the swipe and its momentum end.
//
// The numbers, in millimetres of the surface (the device's evdev units by
// unitsPerMm, or a wheel's notches by notchMm; KeySurfaceInput):
//   lockDistance 3    half a key's pitch: Clicks' 10-key rows on a ~66 mm
//                     wide keyboard are ~6.5 mm a key. A finger pressing a
//                     key rolls about a millimetre; one that went half a
//                     key has left the key it started on. (Theme.tapRadius,
//                     25 legacy px, is 3.5 mm on the screen: about the same.)
//   cursorStep 1.6    a quarter key, as GAPS V4's space-bar cursor control
//                     steps every quarter key
//   keyGuard 150 ms   the keys stay dropped this long after a swipe: the
//                     finger lifting at its end may press the key it ends
//                     on; Theme.wheelGestureEndDelay, a trackpad swipe's end
//   gain 2.5          surface mm to screen mm: the keys are ~25 mm tall, so
//                     a whole swipe moves the content ~60 mm, about the
//                     screen's height, as a finger's full swipe does on it
// and the momentum after a flick (lifted faster than flickVelocity px/ms):
// the speed falls by `deceleration` each ms (0.998: UIScrollView's
// UIScrollViewDecelerationRateNormal, the rate a list on a phone slows by)
// until under stopVelocity.
//
// Inputs: touchBegin / touchMove / touchEnd (mm, ms), wheel (notches of
// 120, as KeySurfaceInput gives them; each notch notchMm of movement, the
// swipe ending after wheelEndDelay ms without one), keyPressed() for a key
// going down. Outputs: scrolled(dx, dy, phase) in screen pixels with a
// trackpad's scroll phases (Qt.ScrollBegin, ScrollUpdate, ScrollMomentum,
// ScrollEnd), cursorStepped(direction, select), and cardSwiped(dx, time) /
// cardSwipeEnded() for card view.

import QtQuick

Item {
    id: surface

    property string mode: "scroll"
    // Shift held (KeyboardAccess.heldModifiers): the cursor selects.
    property bool shift: false
    // A key of the keyboard is down (KeyboardAccess.keysDown > 0).
    property bool keyHeld: false
    // Screen pixels per mm of the screen (the shell: its density).
    property real screenPixelsPerMm: 180 / 25.4
    property real gain: 2.5
    readonly property real pixelsPerMm: screenPixelsPerMm * gain

    property real lockDistance: 3
    property real cursorStep: 1.6
    property int keyGuard: Theme.wheelGestureEndDelay
    property real horizontalLockRatio: Theme.horizontalLockRatio
    property real notchMm: 2
    property int wheelEndDelay: Theme.wheelGestureEndDelay
    property real flickVelocity: 0.3            // px/ms
    // A finger still for this long before it lifts made no flick: a touch
    // that stops sends no events, so the last move's speed is stale
    // (Android's VelocityTracker, ASSUME_POINTER_STOPPED_TIME: 40 ms,
    // "Some input devices do not send ACTION_MOVE events in the case where
    // a pointer has stopped"; about two reports of a 60 Hz touch panel).
    property int stoppedTime: 40
    property real stopVelocity: 0.02            // px/ms
    property real deceleration: 0.998           // per ms
    property int frameInterval: 16

    // "", "h" or "v" while a swipe is locked, "key" when the touch was a
    // key press (nothing until the finger lifts).
    property string axis: ""
    readonly property bool touching: _down
    readonly property bool coasting: _coast
    // The momentum runs on its own timer (tests step it themselves).
    property bool autoMomentum: true
    // The keys dropped: while a swipe is locked and keyGuard ms after it
    // ends (a finger lifting off the keys may press one). Not while a
    // flick coasts after that: a key typed then is meant, and stops it.
    readonly property bool suppressKeys: axis === "h" || axis === "v" || guard.running

    // The time in ms (tests set their own clock).
    property var clock: null
    function now() { return clock ? clock() : Date.now(); }

    signal scrolled(real dx, real dy, int phase)
    signal cursorStepped(int direction, bool select)
    signal cardSwiped(real dx, real time)
    signal cardSwipeEnded()

    property bool _down: false
    // The mode the touch began in: a swipe ends as it began, whatever
    // changes under it (card view's swipe ends in card view, a scroll
    // with its ScrollEnd), as `mode` follows the shell.
    property string _mode: "scroll"
    property real _startX: 0
    property real _startY: 0
    property real _lastX: 0
    property real _lastY: 0
    property real _lastT: 0
    property real _cursorRest: 0          // mm toward the next cursor step
    property real _vx: 0                  // px/ms, the last moments'
    property real _vy: 0
    property bool _scrollOpen: false      // a ScrollBegin was sent
    property bool _wheelTouch: false      // the touch is a wheel's
    property real _mvx: 0                 // momentum's speed
    property real _mvy: 0
    property real _mT: 0
    property bool _coast: false

    // ---- Inputs -------------------------------------------------------------------

    function touchBegin(x, y, t) {
        // A finger landing stops a coast but arms no guard: it may be a
        // key's press (a touch to type), which is meant; one that swipes
        // drops keys once it locks (axis) and for keyGuard after it lifts.
        cancelMomentum();
        _down = true;
        _startX = _lastX = x;
        _startY = _lastY = y;
        _lastT = t === undefined ? now() : t;
        _vx = _vy = 0;
        _cursorRest = 0;
        // A key held as the finger lands: it is that key's press.
        _mode = mode;
        axis = keyHeld || mode === "none" ? "key" : "";
    }

    function touchMove(x, y, t) {
        if (!_down)
            return;
        var time = t === undefined ? now() : t;
        var dxMm = x - _lastX, dyMm = y - _lastY, dt = time - _lastT;
        _lastX = x;
        _lastY = y;
        _lastT = time;
        if (axis === "key")
            return;
        if (dt > 0) {
            // Smoothed: the last few moments' speed.
            _vx = 0.5 * (dxMm * pixelsPerMm / dt) + 0.5 * _vx;
            _vy = 0.5 * (dyMm * pixelsPerMm / dt) + 0.5 * _vy;
        }
        if (axis === "") {
            var sx = x - _startX, sy = y - _startY;
            if (sx * sx + sy * sy < lockDistance * lockDistance)
                return;
            axis = Math.abs(sx) > horizontalLockRatio * Math.abs(sy) ? "h" : "v";
            // The movement that locked it counts in full, as a finger's.
            _apply(sx, sy, time);
            return;
        }
        _apply(dxMm, dyMm, time);
    }

    function touchEnd(t) {
        if (!_down)
            return;
        var time = t === undefined ? now() : t;
        // A wheel's touch ends by its quiet timer: its last notch was the
        // lift. Any other: still too long before lifting, no flick.
        var stopped = !_wheelTouch && time - _lastT > stoppedTime;
        _down = false;
        _wheelTouch = false;
        wheelEnd.stop();
        var was = axis;
        axis = "";
        if (was === "h" && _mode === "cards") {
            cardSwipeEnded();
        } else if ((was === "h" || was === "v") && _scrollOpen) {
            var v = was === "h" ? _vx : _vy;
            if (!stopped && Math.abs(v) > flickVelocity) {
                _mvx = was === "h" ? _vx : 0;
                _mvy = was === "v" ? _vy : 0;
                _mT = now();
                _coast = true;
                guard.restart();
                return;
            }
            _endScroll();
        }
        if (was === "h" || was === "v")
            guard.restart();
    }

    // A key went down (KeyboardAccess.hardwareKeyPressed). Before the swipe
    // locks, the touch was a key press: nothing moves until the finger
    // lifts. A locked swipe goes on (the key itself is dropped).
    function keyPressed() {
        if (_down && axis === "")
            axis = "key";
        if (coasting)
            cancelMomentum();
    }
    // The mode changing under a coast (locked, a card maximized or put
    // away, a field focused): the momentum was the last surface's.
    onModeChanged: cancelMomentum()

    // A wheel's turn (120 a notch; dy > 0 as a mouse wheel turned away,
    // which moves the content down): a touch that ends wheelEndDelay ms
    // after the last notch.
    function wheel(dx, dy, t) {
        var time = t === undefined ? now() : t;
        if (!_down) {
            touchBegin(0, 0, time);
            _wheelTouch = true;
        }
        if (!_wheelTouch)
            return;
        touchMove(_lastX + dx / 120 * notchMm, _lastY + dy / 120 * notchMm, time);
        wheelEnd.restart();
    }
    Timer {
        id: wheelEnd
        interval: surface.wheelEndDelay
        onTriggered: surface.touchEnd()
    }

    // ---- What a locked swipe does ---------------------------------------------

    function _apply(dxMm, dyMm, time) {
        if (axis === "h" && _mode === "cards") {
            cardSwiped(dxMm * pixelsPerMm, time);
            return;
        }
        if (axis === "h" && _mode === "text") {
            _cursorRest += dxMm;
            while (Math.abs(_cursorRest) >= cursorStep) {
                var dir = _cursorRest > 0 ? 1 : -1;
                _cursorRest -= dir * cursorStep;
                cursorStepped(dir, shift);
            }
            return;
        }
        if (_mode === "cards" || _mode === "none")
            return;
        var dx = axis === "h" ? dxMm * pixelsPerMm : 0, dy = axis === "v" ? dyMm * pixelsPerMm : 0;
        if (!_scrollOpen) {
            _scrollOpen = true;
            scrolled(0, 0, Qt.ScrollBegin);
        }
        scrolled(dx, dy, Qt.ScrollUpdate);
    }

    function _endScroll() {
        if (!_scrollOpen)
            return;
        _scrollOpen = false;
        scrolled(0, 0, Qt.ScrollEnd);
    }

    // The momentum, a frame at a time; step(ms) for tests.
    function step(dt) {
        var f = Math.pow(deceleration, dt);
        _mvx *= f;
        _mvy *= f;
        if (Math.abs(_mvx) < stopVelocity && Math.abs(_mvy) < stopVelocity) {
            stopMomentum();
            return;
        }
        scrolled(_mvx * dt, _mvy * dt, Qt.ScrollMomentum);
    }
    function stopMomentum() {
        if (!_coast)
            return;
        _coast = false;
        _endScroll();
        guard.restart();
    }
    // The same without the key guard: a key, a finger landing, or the
    // shell stopped it.
    function cancelMomentum() {
        if (!_coast)
            return;
        _coast = false;
        _endScroll();
    }
    Timer {
        id: momentum
        interval: surface.frameInterval
        repeat: true
        running: surface._coast && surface.autoMomentum
        onTriggered: {
            var t = surface.now();
            surface.step(Math.max(1, t - surface._mT));
            surface._mT = t;
        }
    }
    Timer {
        id: guard
        interval: surface.keyGuard
    }
}
