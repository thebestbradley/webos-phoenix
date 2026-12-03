// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The dock comes back after the launcher its button opened. Found on a
// device (the 2.0 preview image, 25 November 2026, a PineTab2-sized screen
// in UTM and QEMU; 1.0 has the same code): after Skip Setup the device took
// First Use's card away with no close request, and the card view stayed
// maximized over no card. The dock's launcher button then opened the
// launcher, a swipe up closed it, and closing it "over the card in front"
// put the dock away: only the status bar, the wallpaper and the gesture bar
// were left, and no swipe, tap or lock brought it back (swipes up only
// minimized nothing).
//
// Driven as there: a mouse click on the dock's launcher button and a mouse
// drag up from the gesture bar.
// Run: qmltestrunner -import qml -input tests/tst_docklauncher.qml

import QtQuick
import QtTest
import Phoenix.Shell
import Phoenix.Sim

Item {
    id: root
    width: 1280
    height: 800

    Shell {
        id: shell
        anchors.fill: parent
        formFactor: "auto"
        density: 1
        source: SimWindowSource { id: windows }
        system: SimSystemStatus { id: status }
        // The simulator's placeholders have no First Use app; Memos stands in.
        firstUseAppId: "org.webosphoenix.memos"
    }

    TestCase {
        name: "DockAfterLauncher"
        when: windowShown

        function dock() { return findChild(shell, "quickLaunch"); }
        function closeAll() {
            while (windows.cards.count > 0)
                windows.close(windows.cards.get(0).uid);
        }
        // The dock's launcher button, clicked.
        function clickLauncherButton() {
            var ql = dock();
            var p = ql.mapToItem(root, ql.slotCentre(ql.pinned.length), Theme.quickLaunchIconY + ql.iconSize / 2);
            mouseClick(root, p.x, p.y);
        }
        // A mouse drag up from the gesture bar's middle, as the image's test
        // drove it (press, 15 moves, release).
        function swipeUp() {
            var bar = findChild(shell, "gestureBar");
            var p = bar.mapToItem(root, bar.width / 2, bar.height / 2);
            var x = p.x, y1 = p.y, y2 = root.height * 0.55, steps = 15;
            mouseMove(root, x, y1);
            mousePress(root, x, y1);
            for (var i = 1; i <= steps; ++i) {
                mouseMove(root, x, y1 + (y2 - y1) * i / steps);
                wait(16);
            }
            mouseRelease(root, x, y2);
        }
        function verifyDockShown(why) {
            verify(shell.dockShown, why);
            tryCompare(dock(), "shownProgress", 1, 2000);
            verify(dock().visible, why);
        }

        function init() {
            closeAll();
            shell.cardView.maximizeProgress = 0;
            tryCompare(shell, "tablet", true, 1000);
            shell.unlock();
            shell.dockShown = true;
            tryCompare(dock(), "shownProgress", 1, 2000);
        }
        function cleanup() {
            if (shell.launcherOpen)
                shell.gestureUp();
            tryCompare(shell, "launcherOpen", false, 2000);
            closeAll();
            shell.cardView.maximizeProgress = 0;
        }

        // The image's steps: Skip Setup takes First Use's card away as a
        // device does (WebAppMgr destroys the surface; no close request),
        // then the launcher button, then a swipe up.
        function test_afterTheDeviceTakesFirstUseAway() {
            verify(shell.startFirstUse());
            var uid = windows.cards.get(0).uid;
            tryVerify(function () { return shell.maximized; }, 2000);
            windows.close(uid, true);
            tryVerify(function () { return !shell.firstUse; }, 1000);
            verify(!shell.maximized, "card view, not maximized over nothing");
            verifyDockShown("the dock after First Use");

            clickLauncherButton();
            tryCompare(shell, "launcherOpen", true, 2000);
            verifyDockShown("the dock over the launcher");
            swipeUp();
            tryCompare(shell, "launcherOpen", false, 2000);
            verifyDockShown("the dock after the launcher closes");
            // And the swipe up still opens the launcher from there.
            swipeUp();
            tryCompare(shell, "launcherOpen", true, 2000);
        }

        // However the card view comes to be maximized over no card, closing
        // the launcher never puts the dock away, and a swipe up gets back to
        // the empty card view rather than minimizing nothing.
        function test_maximizedOverNoCardKeepsTheDock() {
            compare(windows.cards.count, 0);
            shell.cardView.maximizeProgress = 1;
            clickLauncherButton();
            tryCompare(shell, "launcherOpen", true, 2000);
            swipeUp();
            tryCompare(shell, "launcherOpen", false, 2000);
            verifyDockShown("no card: nothing for the dock to make way for");
            swipeUp();
            tryCompare(shell.cardView, "maximizeProgress", 0, 2000);
            verifyDockShown("card view");
            swipeUp();
            tryCompare(shell, "launcherOpen", true, 2000);
        }

        // Unchanged: the launcher closing over a maximized card goes back to
        // the card, and the dock makes way for it.
        function test_launcherClosingOverACardStillHidesTheDock() {
            var uid = shell.launch("org.webosphoenix.memos");
            tryVerify(function () { return shell.maximized; }, 3000);
            tryVerify(function () { return !shell.dockShown; }, 1000);
            // (The dock is away over a card: the launcher as its key opens it.)
            findChild(shell, "launcher").open = true;
            tryCompare(shell, "launcherOpen", true, 2000);
            verify(shell.dockShown, "the launcher shows the dock");
            swipeUp();
            tryCompare(shell, "launcherOpen", false, 2000);
            verify(shell.maximized);
            tryVerify(function () { return !shell.dockShown; }, 1000);
        }
    }
}
