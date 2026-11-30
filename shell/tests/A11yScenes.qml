// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The scenes tst_accessibility (phone) and tst_accessibilitytablet walk,
// and their checks: one shell, its window source and its status, driven
// into each main scene; a11y.js says what is not named there.

import QtQuick
import QtTest
import Phoenix.Shell
import "a11y.js" as A11y

QtObject {
    id: scenes
    property var test
    property var shell
    property var windows
    property var sys
    property var root

    function reset() {
        sys.textSize = 100;
        sys.boldText = false;
        sys.highContrast = false;
        sys.reduceMotion = false;
        sys.batteryPercent = 80;
        sys.charging = false;
        sys.lockScreenPreviews = true;
        sys.showAlertsWhenLocked = true;
        shell.unlock();
        var menu = find("systemMenu");
        if (menu)
            menu.open = false;
        shell.notifications.dashboardOpen = false;
        shell.notifications.bannerActive = false;   // the banner and its queue gone
        if (shell.justTypeOpen)
            shell.gestureBack();
        while (windows.cards.count > 0)
            windows.close(windows.cards.get(0).uid);
        while (windows.notifications.count > 0)
            windows.notifications.remove(0);
        var im = find("iconMenu");
        if (im)
            im.open = false;
        if (shell.launcherOpen)
            shell.gestureUp();
        test.tryCompare(shell, "launcherOpen", false, 2000);
    }
    function acc(o) { return o.Accessible; }
    function find(name, from) { return test.findChild(from || shell, name); }
    // No control on screen without a name.
    function noUnnamed(scene) {
        test.wait(50);
        var bad = A11y.unnamed(root, acc);
        test.verify(bad.length === 0, scene + ": " + bad.length + " controls without a name:\n  " + bad.join("\n  "));
    }
    function names() { return A11y.named(root, acc).map(function (n) { return n.name; }); }
    function hasName(re, scene) {
        var all = names();
        test.verify(all.some(function (n) { return re.test(n); }), scene + ": nothing named " + re + " in " + JSON.stringify(all));
    }
    function threeCards() {
        windows.launch("org.webosphoenix.email", "");
        windows.launch("org.webosphoenix.calendar", "");
        windows.launch("org.webosphoenix.memos", "");
        test.tryVerify(function () { return windows.cards.count === 3; }, 2000);
    }

    function lockScreen() {
        shell.lock();
        test.tryCompare(shell, "locked", true, 2000);
        test.wait(Theme.lockWindowFadeDuration + 100);
        noUnnamed("the lock screen");
        hasName(/unlock/i, "the lock screen");
    }
    function cardView() {
        threeCards();
        test.tryCompare(shell.cardView, "maximizeProgress", 0, 2000);
        test.wait(600);
        noUnnamed("card view");
        hasName(/^Calendar, card 2 of 3$/, "card view");
    }
    function launcher() {
        shell.gestureUp();
        test.tryCompare(shell, "launcherOpen", true, 2000);
        test.wait(600);
        noUnnamed("the launcher");
        hasName(/^Settings$/, "the launcher");
        // An icon's menu (press and hold).
        verify(shell.openLauncherIconMenu(0) !== false);
        test.tryCompare(shell, "iconMenuOpen", true, 2000);
        test.wait(300);
        noUnnamed("an icon's menu");
        hasName(/Close the menu/, "an icon's menu");
    }
    // An open folder (LauncherGroup.qml): its apps, drawn non-interactive
    // under one MouseArea, are each a button named for its app whose press
    // launches it, as a tap does; the folder's name a button that renames it.
    function launcherFolder() {
        var savedLayout = shell.launcherLayout;
        var ids = savedLayout.pages[0].slice(0, 2);
        var g = shell.groupLauncherApps(ids, "Folder");
        test.verify(g, "a folder made");
        try {
            var launched = [], members = [];
            for (var k = 0; k < ids.length; ++k) {
                shell.gestureUp();
                test.tryCompare(shell, "launcherOpen", true, 2000);
                shell.openLauncherGroup(g);
                var view = find("launcherGroup");
                test.tryCompare(view, "open", true, 2000);
                test.wait(400);
                noUnnamed("an open folder");
                hasName(/^Folder, folder name$/, "an open folder");
                members = view.members;
                var m = members[k];
                var buttons = A11y.named(view, acc).filter(function (n) { return n.name === m.title; });
                test.compare(buttons.length, 1, "one control named " + m.title + " in the folder: "
                             + JSON.stringify(A11y.named(view, acc).map(function (n) { return n.name; })));
                test.compare(buttons[0].role, Accessible.Button, m.title + " is a button");
                var before = windows.cards.count;
                buttons[0].item.Accessible.pressAction();
                test.tryVerify(function () { return windows.cards.count === before + 1; }, 2000, m.title + " launched");
                launched.push(windows.cards.get(windows.cards.count - 1).appId);
                test.tryCompare(shell, "launcherOpen", false, 2000);
                // Back to an empty card view for the next app (an app up
                // takes the up gesture to card view, not the launcher).
                while (windows.cards.count > 0)
                    windows.close(windows.cards.get(0).uid);
                test.tryCompare(shell.cardView, "maximizeProgress", 0, 2000);
            }
            test.compare(launched.sort(), members.map(function (x) { return x.appId; }).sort());
        } finally {
            shell.setLauncherLayout(savedLayout);
        }
    }
    function systemMenu() {
        shell.openSystemMenu();
        var menu = find("systemMenu");
        test.tryCompare(menu, "opacity", 1, 2000);
        noUnnamed("the system menu");
        hasName(/^Wi-Fi/, "the system menu");
        hasName(/^Turn on Airplane Mode$/, "the system menu");
        hasName(/^Battery: 80%$/, "the system menu");
        hasName(/^Brightness$/, "the system menu");
        var airplane = A11y.named(root, acc).filter(function (n) { return /Airplane/.test(n.name); })[0];
        test.compare(airplane.description, "Off", "a toggle says its state");
    }
    function dashboard() {
        windows.notify("org.webosphoenix.messaging", "Palm Pre", "It's good to be back.");
        windows.notify("org.webosphoenix.email", "Mail", "Two");
        test.wait(300);
        noUnnamed("a banner");
        shell.notifications.dashboardOpen = true;
        test.wait(800);
        noUnnamed("the dashboard");
        hasName(/Palm Pre/, "the dashboard");
    }
    // A banner that comes while the device is locked is spoken only as the
    // lock screen shows it (LockScreen's privacy settings): the
    // notification bar, hidden under the lock screen, says nothing; with
    // Show previews off the lock screen says "New Message", never who sent
    // it or what it says, and nothing at all with Show notifications when
    // locked off. Nothing on screen names the message either.
    property var _notesSaid: []
    property var _lockSaid: []
    Component.onCompleted: {
        shell.notifications.announced.connect(function (text) { scenes._notesSaid = scenes._notesSaid.concat([text]); });
        shell.lockScreen.announced.connect(function (text) { scenes._lockSaid = scenes._lockSaid.concat([text]); });
    }
    function _lockedBanner(previews, alerts) {
        sys.lockScreenPreviews = previews;
        sys.showAlertsWhenLocked = alerts;
        shell.lock();
        test.tryCompare(shell, "locked", true, 2000);
        test.wait(Theme.lockWindowFadeDuration + 100);
        _notesSaid = [];
        _lockSaid = [];
        windows.notify("org.webosphoenix.messaging", "Palm Pre", "It's good to be back.");
        test.tryCompare(shell.notifications, "bannerActive", true, 2000);
        test.wait(300);
        test.compare(_notesSaid, [], "the hidden notification bar says nothing while locked");
        var leaked = names().filter(function (n) { return /Palm Pre|good to be back/.test(n); });
        if (!previews || !alerts)
            test.compare(leaked, [], "nothing on the lock screen names the message");
    }
    function lockedBannerPrivate() {
        _lockedBanner(false, true);
        test.compare(_lockSaid, ["New Message"], "the lock screen says only what came");
    }
    function lockedBannerNoAlerts() {
        _lockedBanner(true, false);
        test.compare(_lockSaid, [], "no alerts when locked: nothing said");
        _lockedBanner(false, false);
        test.compare(_lockSaid, [], "no alerts, no previews: nothing said");
    }
    function lockedBannerPreviews() {
        _lockedBanner(true, true);
        test.compare(_lockSaid.length, 1, "the lock screen says the banner once: " + JSON.stringify(_lockSaid));
        test.verify(/good to be back/.test(_lockSaid[0]), "with previews, its words: " + _lockSaid[0]);
    }
    // Unlocked, the notification bar says each banner as it comes.
    function unlockedBanner() {
        _notesSaid = [];
        _lockSaid = [];
        windows.notify("org.webosphoenix.messaging", "Palm Pre", "It's good to be back.");
        test.tryCompare(shell.notifications, "bannerActive", true, 2000);
        test.wait(300);
        test.compare(_notesSaid.length, 1, "the bar says the banner: " + JSON.stringify(_notesSaid));
        test.verify(/good to be back/.test(_notesSaid[0]), _notesSaid[0]);
        test.compare(_lockSaid, []);
    }
    // The same words twice (two banners in a row): each one said, as each
    // one shows.
    function repeatedBanner() {
        _notesSaid = [];
        windows.notify("org.webosphoenix.email", "Mail", "Same");
        windows.notify("org.webosphoenix.email", "Mail", "Same");
        test.tryVerify(function () { return scenes._notesSaid.length >= 2; }, 15000,
                       "both banners said: " + JSON.stringify(_notesSaid));
    }
    function justType() {
        shell.startJustType("abc");
        test.tryCompare(shell, "justTypeOpen", true, 2000);
        test.wait(400);
        noUnnamed("Just Type");
    }
    function statusBar() {
        var bar = find("statusBar");
        var spoken = A11y.named(bar, acc).map(function (n) { return n.name + (n.description ? " (" + n.description + ")" : ""); }).join(" | ");
        test.verify(/Battery, 80 percent/.test(spoken), "the battery's level is spoken: " + spoken);
        test.verify(/9:41/.test(spoken), "the time: " + spoken);
        test.verify(/Wi-Fi, \d of 3 bars|Wi-Fi/.test(spoken), "Wi-Fi: " + spoken);
        sys.charging = true;
        spoken = A11y.named(bar, acc).map(function (n) { return n.name; }).join(" | ");
        test.verify(/80 percent, charging/.test(spoken), "charging: " + spoken);
    }
    // Text that does not fit its box (a clipped line), under item.
    function clipped(item) {
        var out = [];
        function walk(o) {
            if (!o || !o.visible)
                return;
            if (o.hasOwnProperty("textFormat") && o.hasOwnProperty("lineCount") && o.text !== "" && o.parent
                    && o.parent.height > 0 && o.implicitHeight > o.parent.height + 0.5 && o.parent.clip !== false)
                out.push(o.text + " (" + o.implicitHeight + " in " + o.parent.height + ")");
            // ... or runs past the screen's right edge.
            if (o.hasOwnProperty("textFormat") && o.hasOwnProperty("lineCount") && o.text !== "" && o.opacity > 0) {
                var r = o.mapToItem(root, 0, 0);
                var w = o.elide !== Text.ElideNone || o.wrapMode !== Text.NoWrap ? Math.min(o.width, o.contentWidth) : o.contentWidth;
                if (r.x + w > root.width + 0.5)
                    out.push(o.text + " (past the edge: " + Math.round(r.x + w) + " of " + root.width + ")");
            }
            for (var i = 0; i < (o.children || []).length; ++i)
                walk(o.children[i]);
        }
        walk(item);
        return out;
    }
    function textSize() {
        var clock = find("centreClock").visible ? find("centreClock") : find("tabletClock");
        compare(Theme.statusBarFontSize, Theme.px(14));
        compare(Theme.systemMenuRowHeight, Theme.px(42), "1x: the original's rows");
        compare(clock.font.pixelSize, Theme.px(15));
        sys.textSize = 150;
        compare(Theme.textSize, 150);
        verify(clock.font.pixelSize > Theme.px(15), "the clock follows Text size at once (" + clock.font.pixelSize + ")");
        verify(Theme.statusBarFontSize > Theme.px(14), "the status bar's text too");
        verify(clock.height <= Theme.statusBarHeight, "and still fits the bar (" + clock.height + ")");
        compare(Theme.fontPx(16), Math.round(Theme.px(16) * 1.5), "elsewhere, 150%");
        // The system menu's rows grow with their text: nothing clipped.
        shell.openSystemMenu();
        var menu = find("systemMenu");
        test.tryCompare(menu, "opacity", 1, 2000);
        var date = find("systemMenuDate", menu);
        verify(date.height > Theme.px(42), "rows grow with their text (" + date.height + ")");
        var bad = clipped(menu);
        verify(bad.length === 0, "no text clipped in the system menu: " + bad.join(", "));
        menu.open = false;
        // The dashboard's rows too.
        windows.notify("org.webosphoenix.messaging", "Palm Pre", "It's good to be back.");
        shell.notifications.dashboardOpen = true;
        test.wait(600);
        verify(Theme.dashboardItemHeight > Theme.px(52), "dashboard rows grow (" + Theme.dashboardItemHeight + ")");
        bad = clipped(shell.notifications);
        verify(bad.length === 0, "no text clipped in the dashboard: " + bad.join(", "));
        shell.notifications.dashboardOpen = false;
        sys.textSize = 100;
        compare(clock.font.pixelSize, Theme.px(15), "and back");
    }
    function compare(a, b, m) { test.compare(a, b, m); }
    function verify(c, m) { test.verify(c, m); }
    function boldText() {
        test.compare(Theme.textWeight, Font.Normal);
        sys.boldText = true;
        test.compare(Theme.textWeight, Font.DemiBold);
        var clock = find("centreClock") || find("tabletClock");
        test.compare(clock.font.weight, Font.DemiBold);
    }
    function highContrast() {
        var dimBefore = Qt.lighter(Theme.textDim, 1.0);
        shell.gestureUp();
        test.tryCompare(shell, "launcherOpen", true, 2000);
        test.wait(600);
        function plates() {
            var n = 0;
            (function walk(o) {
                if (!o || !o.visible) return;
                if (o.objectName === "labelPlate") ++n;
                for (var i = 0; i < (o.children || []).length; ++i) walk(o.children[i]);
            })(find("launcher"));
            return n;
        }
        compare(plates(), 0, "no label plates by default");
        sys.highContrast = true;
        verify(Theme.highContrast);
        verify(plates() > 0, "the launcher's labels on a dark plate");
        // WCAG AA: 4.5:1 for text, on the shell's darkest and lightest
        // backings (black, the menus' grey, the tablet's status bar).
        var pairs = [[Theme.textDim, "#000000"], [Theme.systemMenuTextDim, "#3a3a3a"], [Theme.launcherTabColor, "#4F545A"],
                     [Theme.text, Theme.statusBarFill], ["#ffffff", Qt.rgba(0, 0, 0, 0.75)]];
        for (var i = 0; i < pairs.length; ++i)
            verify(Theme.contrastRatio(pairs[i][0], pairs[i][1]) >= 4.5,
                   "AA: " + pairs[i][0] + " on " + pairs[i][1] + " is " + Theme.contrastRatio(pairs[i][0], pairs[i][1]).toFixed(2));
        verify(Theme.contrastRatio(Theme.textDim, "#000000") > Theme.contrastRatio(dimBefore, "#000000"), "dim text is stronger");
        verify(Theme.contrastBorderWidth > 0, "outlines are drawn");
        shell.gestureUp();
        test.tryCompare(shell, "launcherOpen", false, 2000);
        shell.openSystemMenu();
        var menu = find("systemMenu");
        test.tryCompare(menu, "opacity", 1, 2000);
        var outline = test.findChild(menu, "contrastOutline");
        verify(outline && outline.visible && outline.border.width > 0, "the system menu is outlined");
        sys.highContrast = false;
        verify(!outline.visible, "and not without high contrast");
    }
    function reduceMotion() {
        sys.reduceMotion = true;
        verify(Theme.reduceMotion);
        compare(Theme.cardDeleteDuration, 1);
        compare(Theme.cardGhostDuration, 1);
        // A card thrown away in card view goes at once.
        threeCards();
        test.tryCompare(shell.cardView, "maximizeProgress", 0, 2000);
        var uid = windows.cards.get(1).uid;
        shell.cardView.close(uid);
        test.tryCompare(windows.cards, "count", 2, 150);
        sys.reduceMotion = false;
        verify(Theme.cardDeleteDuration > 1, "and animates again without it");
    }
}
