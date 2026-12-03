// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The card view over the device's window source (fakes/, as tst_lsm.qml):
// a card whose surface goes before anything asked to close it.
//
//   QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import build/qml \
//       -import shell/tests-device/fakes -input shell/tests-device

import QtQuick
import QtTest
import WebOSServices 1.0
import Phoenix.Lsm
import Phoenix.Shell

Item {
    id: root
    width: 400
    height: 600

    // A card surface as WebAppMgr makes it (tst_lsm.qml's).
    component FakeSurface: Item {
        property string appId: ""
        property string title: ""
        property var windowProperties: ({})
        property bool closed: false
        function close() { closed = true; }
        function isProxy() { return false; }
        function isPartOfGroup() { return false; }
    }
    Component {
        id: surface
        FakeSurface {}
    }
    function wam(appId) {
        return surface.createObject(root, { appId: appId, title: appId, windowProperties: {
            appId: appId, instanceId: "1", launchingAppId: "com.webos.surfacemanager", title: appId } });
    }

    LsmWindowSource { id: windows }
    CardView {
        id: cv
        anchors.fill: parent
        source: windows
    }

    TestCase {
        name: "LsmCardView"
        when: windowShown

        // 25 November 2026, the 2.0 preview image: First Use closed its own
        // window, WebAppMgr destroyed the surface, and removeSurface took the
        // card out of the model with no close request: the view stayed
        // maximized over nothing (no Just Type bar, typing ignored).
        function test_cardWhoseSurfaceGoesLeavesCardViewMaximizedNoMore() {
            var a = wam("org.webosphoenix.firstuse"), b = wam("org.webosphoenix.memos");
            var ua = windows._adopt(a);
            cv.maximize(ua);
            tryVerify(function() { return cv.maximized; }, 2000);
            windows.removeSurface(a);
            compare(windows.cards.count, 0);
            compare(cv.maximizeProgress, 0, "card view");
            verify(!cv.maximized);
            // With another card: it is in front, in card view.
            var ub = windows._adopt(b);
            var c = wam("org.webosphoenix.notes");
            var uc = windows._adopt(c);
            cv.maximize(uc);
            tryVerify(function() { return cv.maximized && cv.currentUid === uc; }, 2000);
            windows.removeSurface(c);
            compare(cv.maximizeProgress, 0);
            compare(cv.currentUid, ub);
            windows.removeSurface(b);
            a.destroy(); b.destroy(); c.destroy();
        }
    }
}
