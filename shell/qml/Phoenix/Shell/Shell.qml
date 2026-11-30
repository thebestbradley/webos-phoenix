// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Top level of the Phoenix system UI. Owns the layer order and the
// navigation model; everything device-specific comes in through `source`
// (windows and apps) and `system` (status: battery, radios, clock).

import QtQuick
import Phoenix.Native
import "LauncherLayout.js" as LauncherLayout
import "KeyboardShortcuts.js" as KeyboardShortcuts
import "LocaleFormat.js" as LocaleFormat

FocusScope {
    id: shell

    property var source
    property var system
    property url wallpaper: ""
    // "auto" picks the tablet layout when the screen's shorter side is at
    // least Theme.tabletMinSide legacy pixels (TouchPad 768; Pre 3 320), so a
    // phone turned sideways stays a phone.
    property string formFactor: "auto"
    // Device pixels per legacy pixel, as webOS scaled for screen density:
    // 1.0 on the Pre and TouchPad, 1.5 on the Pre 3. 0 derives it from the
    // output's pixel density (Theme.densityFor). The size of the output
    // does not change it: a larger screen shows more, not larger, UI.
    property real density: 0

    readonly property real effectiveDensity: density > 0 ? density : Theme.densityFor(Screen.pixelDensity * 25.4)
    readonly property bool tablet: formFactor === "tablet"
        || (formFactor === "auto" && Theme.tabletLayoutFor(width, height, effectiveDensity))
    readonly property bool locked: lockScreen.locked
    readonly property bool maximized: cards.maximized
    // A maximized app in full-screen mode: no status bar or notification
    // area (SystemUiController::isInFullScreenMode).
    readonly property bool fullScreen: cards.maximized && cards.currentFullScreen
    readonly property bool launcherOpen: launcher.open
    readonly property bool justTypeOpen: justType.open
    readonly property bool assistantOpen: assistantView.open
    readonly property alias assistantOverlay: assistantView
    property alias launcherEditMode: launcher.editMode
    // The launcher page shown (LauncherLayout.PAGES: apps 0, downloads 1,
    // favorites 2, prefs 3).
    function showLauncherPage(i) { launcher.showPage(i); }
    // The icon menu of the icon at index on the launcher's page (IconMenu.qml).
    function openLauncherIconMenu(index) { return launcher.requestMenu(index); }
    // App groups and tabs (docs/M6-PLAN.md F4), for the simulator's scenes:
    // ids (on one page) grouped where the first was, named title; a group
    // opened; a tab added.
    function groupLauncherApps(ids, title) {
        var l = launcherLayout;
        for (var i = 1; i < ids.length; ++i)
            l = LauncherLayout.makeGroup(l, ids[i], i === 1 ? ids[0] : LauncherLayout.groupOf(l, ids[0]));
        var g = LauncherLayout.groupOf(l, ids[0]);
        if (g && title)
            l = LauncherLayout.renameGroup(l, g, title);
        setLauncherLayout(l);
        return g;
    }
    function openLauncherGroup(id) { launcher.openGroup(id); }
    // The wave launcher (WaveLauncher.qml) up, the finger at (x, y) in its
    // coordinates: the dock's apps, then the launcher button.
    function openWave(x, y) {
        var items = [];
        var dock = launcherLayout ? launcherLayout.dock.slice(0, Theme.quickLaunchMaxItems - 1) : [];
        for (var i = 0; i < dock.length; ++i) {
            var e = launcher.entry(dock[i]);
            if (e)
                items.push({ appId: e.appId, title: e.title, icon: String(e.icon || ""), largeIcon: String(e.largeIcon || ""),
                             color: String(e.color), glyph: e.glyph });
        }
        items.push({ appId: "" });
        waveView.items = items;
        waveView.begin(x);
        waveView.track(x, y);
    }
    readonly property alias waveLauncher: waveView
    function addLauncherTab(title) { setLauncherLayout(LauncherLayout.addTab(launcherLayout, title)); }
    property alias cardView: cards
    property alias notifications: notes
    property alias searchPill: searchPill
    property alias lockScreen: lockScreen

    focus: true

    // ---- The device's language (localeInfo.locales.UI) ---------------------------
    // The shell's qsTr() strings in it, changed at once (ShellTranslator), as
    // LunaSysMgr's LOCALIZED() strings followed localeInfo (luna-sysmgr-common
    // Localization.cpp:57-106, LocalePreferences.cpp:550-651). Dates and
    // times follow localeInfo's region (LocaleFormat.formatTag) where they are
    // drawn.
    readonly property string uiLocale: LocaleFormat.uiTag(system ? system.localeInfo : null)
    // Written right to left (Arabic, Hebrew, ...): the shell's layout is
    // kept, text runs and aligns right to left (docs/spec/GAPS.md L1).
    readonly property bool rightToLeft: LocaleFormat.isRightToLeft(uiLocale)
    ShellTranslator {
        id: translator
        language: shell.uiLocale
    }
    readonly property string translation: translator.loadedLanguage
    // As luna-surfacemanager logs it (SystemSettings.qml "Localization: UI
    // Locale changed"), LunaSysMgr too (LocalePreferences.cpp:296-299).
    onUiLocaleChanged: _logLocale()
    onTranslationChanged: _logLocale()
    function _logLocale() {
        console.info("Localization: UI locale " + uiLocale + ", formats "
                     + LocaleFormat.formatTag(system ? system.localeInfo : null)
                     + ", translation " + (translation || "none (English)") + (rightToLeft ? ", right to left" : ""));
    }

    Binding { target: Theme; property: "tablet"; value: shell.tablet }
    // The device has a Home button its maker uses instead of the gesture
    // bar (a device's /etc/phoenix/device.json, phoenix-sim --home-button):
    // no gesture bar, and on a tablet the bottom-edge flick stands in for
    // its swipe up, as on the TouchPad.
    property bool hardwareHomeButton: false
    // Where the Home button is, as the angle from the screen's own bottom
    // edge (luna.conf [UI] HomeButtonOrientationAngle: 0, 90, 180 or 270;
    // the TouchPad 270, its button on the right of its landscape screen,
    // luna-topaz.conf:32). The boot animation is drawn turned by it, upright
    // with the button below (BootupAnimation.cpp:167-180, 587-596), and the
    // Touch to Share glow comes from that edge (TouchToShareGlow.cpp:39-64).
    // Anything else counts as 0, and -90 as 270 (Settings.cpp:662-672).
    property int homeButtonOrientationAngle: 0
    // The screen's shape (device.json displayCornerRadius, displayCutouts;
    // phoenix-sim --device): its rounded corners' radius and the camera's
    // holes, in device pixels on the screen upright. webOS's own devices
    // had square screens and no cutouts; a modern phone's front camera
    // sits in the screen. While the UI is upright, a cutout at the top
    // edge makes the status bar tall enough to hold it (Theme.safeAreaTop)
    // and moves the clock beside it (StatusBar); the corners keep the bar's
    // content in from the edges at any turn.
    property real displayCornerRadius: 0
    property var displayCutouts: []
    // The cutouts the status bar can meet: those that start within the
    // Pre's 28 px bar.
    readonly property var topCutouts: (displayCutouts || []).filter(function (c) { return c.y < Theme.px(28); })
    Binding {
        target: Theme
        property: "safeAreaTop"
        value: shell._barAngle !== 0 ? 0 : Math.ceil(shell.topCutouts.reduce(function (m, c) { return Math.max(m, c.y + c.height); }, 0))
    }
    readonly property int homeButtonAngle: {
        var a = homeButtonOrientationAngle;
        if (a >= 360)
            a = a % 360;
        if (a === -90)
            a = 270;
        return a === 90 || a === 180 || a === 270 ? a : 0;
    }
    // System keys with modifiers left to the program's own shortcuts, as
    // [{key, modifiers}] (SystemKeys.passChords): phoenix-sim's Shift+F3
    // and Shift+F2 beside its F3 (Power) and F2.
    property var systemKeyPassChords: []
    Binding { target: Theme; property: "hardwareHomeButton"; value: shell.hardwareHomeButton }
    // Settings > Accessibility > Reduce motion.
    Binding { target: Theme; property: "reduceMotion"; value: !!(shell.system && shell.system.reduceMotion) }
    // ... Text size, Bold text and High contrast: the shell's text and
    // colours (Theme.textSize, boldText, highContrast), as the web apps'.
    Binding { target: Theme; property: "textSize"; value: shell.system && typeof shell.system.textSize === "number" ? shell.system.textSize : 100 }
    Binding { target: Theme; property: "boldText"; value: !!(shell.system && shell.system.boldText) }
    Binding { target: Theme; property: "highContrast"; value: !!(shell.system && shell.system.highContrast) }
    // Settings > Advanced (docs/M6-PLAN.md F4; the system's tweaks, see
    // SimSystemStatus.tweaks): tweak(name) is the setting, or its default.
    readonly property var tweaks: shell.system && shell.system.tweaks ? shell.system.tweaks : ({})
    readonly property var tweakDefaults: ({ infiniteCardCycling: false, maximizeEdges: false, waveLauncher: true, tapRipple: true,
                                            animationSpeed: "normal", gestureSensitivity: "normal", haptics: false,
                                            gridDensity: "normal", batteryPercent: false, numberRow: null,
                                            keyboardStyle: "auto", startupAnimation: "phoenix",
                                            keyboardButton: true, keyboardButtonSide: "right",
                                            keyboardButtonY: 1, keyboardButtonHintShown: false })
    function tweak(name) { return tweaks[name] !== undefined ? tweaks[name] : tweakDefaults[name]; }
    // Changes tweaks the shell itself makes (the keyboard button's place):
    // at once in the system's tweaks, and saved as the system preferences
    // of the same names, which the runtime hands back as tweaks
    // (runtime/phoenix-runtime.js tweaks(); on a device LsmSystemStatus).
    function setTweaks(values) {
        if (shell.system && shell.system.tweaks !== undefined) {
            var t = {};
            for (var k in tweaks)
                t[k] = tweaks[k];
            for (k in values)
                t[k] = values[k];
            shell.system.tweaks = t;
        }
        var bus = source && typeof source.lunaCall === "function" ? source
                : shell.system && typeof shell.system.lunaCall === "function" ? shell.system : null;
        if (bus)
            bus.lunaCall("luna://com.webos.service.systemservice/setPreferences", values, function() {});
    }
    // The keyboard button's menu, Hide Keyboard Button: off (Settings >
    // Text Assist > Keyboard button brings it back), and the first time a
    // banner says so; tapped, it opens that page.
    function hideKeyboardButton() {
        var first = !tweak("keyboardButtonHintShown");
        setTweaks(first ? { keyboardButton: false, keyboardButtonHintShown: true } : { keyboardButton: false });
        if (!first)
            return;
        var settingsId = "org.webosphoenix.settings", a = null;
        for (var i = 0; source && source.apps && i < source.apps.count; ++i)
            if (source.apps.get(i).appId === settingsId)
                a = source.apps.get(i);
        notes.showBanner(qsTr("Keyboard button off: Text Assist"), a && a.icon ? a.icon : "",
                         a ? a.color : "#666666", a ? a.glyph : "", settingsId, JSON.stringify({ page: "textassist" }), "keyboardButton");
    }
    Binding { target: Theme; property: "animationSpeed"; value: shell.tweak("animationSpeed") }
    Binding { target: Theme; property: "gestureSensitivity"; value: shell.tweak("gestureSensitivity") }
    // Tell the window source which card is in front (apps it launches join
    // its stack).
    Binding {
        target: shell.source
        property: "focusedUid"
        when: shell.source !== null && shell.source !== undefined && shell.source.focusedUid !== undefined
        value: cards.maximized ? cards.currentUid : ""
    }
    Binding { target: Theme; property: "u"; value: shell.effectiveDensity }

    // ---- Navigation -----------------------------------------------------------

    // params (optional): launch params, e.g. from a tapped notification.
    // how (optional): what it does if the app runs (the window source's
    // launch): "front" (default), "refresh" or "new".
    // Returns the card's uid ("" for apps without a card).
    function launch(appId, params, how) {
        if (!source)
            return "";
        // An app coming up ends dock mode (cardWindowAdded).
        if (dockMode)
            exitDockMode(true);
        launcher.open = false;
        justType.open = false;
        var uid = source.launch(appId, cards.currentUid, params || null, false, how || "front");
        if (uid !== "")
            Qt.callLater(cards.focusLaunched, uid);
        return uid;
    }

    // Settings > Apps > Opening a running app (system preference
    // appRelaunch, Phoenix): what opening an app that already has a card
    // does. "front": its card comes to the front as it is (the original's
    // behaviour, CardWindowManager focusWindow); "refresh": also relaunched,
    // so it reloads its data; "new": another card of it.
    readonly property string appRelaunch: shell.system && (shell.system.appRelaunch === "refresh" || shell.system.appRelaunch === "new")
                                          ? shell.system.appRelaunch : "front"
    // The window source follows it for launches apps make (a link, the
    // assistant's "Open Memos").
    Binding {
        target: shell.source
        property: "appRelaunch"
        when: shell.source !== null && shell.source !== undefined && shell.source.appRelaunch !== undefined
        value: shell.appRelaunch
    }
    // ---- Developer apps (docs/APP-RUNTIME.md "Developer apps") -------------------------
    // Apps whose appinfo.json says "phoenix": {"developer": true} (the
    // window source's apps entry developer "devmode": Notification Lab, the
    // framework demos, Terminal) are left out of the launcher, the dock and
    // Just Type, and do not open, while Developer Mode is off; "unlock"
    // (Settings' Developer Mode) until it was revealed: Just Type's Konami
    // code (luna-applauncher app/LaunchPointSearch.js:30-36), which sets the
    // devModeUnlocked system preference for good. On a device, OSE's
    // setDevMode restarts it; the simulator follows at once.
    readonly property bool developerMode: !!(shell.system && shell.system.devMode)
    readonly property bool developerUnlocked: developerMode || !!(shell.system && shell.system.devModeUnlocked)
    // The original's switcher app, which Just Type's Konami result launches.
    readonly property string devModeSwitcherId: "com.palm.app.devmodeswitcher"
    function developerShown(entry) {
        var d = entry && entry.developer ? String(entry.developer) : "";
        return d === "" || developerMode || (d === "unlock" && developerUnlocked);
    }
    onDeveloperModeChanged: Qt.callLater(rebuildLauncherLayout)
    onDeveloperUnlockedChanged: Qt.callLater(rebuildLauncherLayout)
    Binding {
        target: shell.source
        property: "developerMode"
        when: shell.source !== null && shell.source !== undefined && shell.source.developerMode !== undefined
        value: shell.developerMode
    }
    // The Konami code's result chosen (Just Type): Settings' Developer Mode
    // shows from now on, and opens. (The original Just Type's own result
    // launches com.palm.app.devmodeswitcher, which the runtime turns into
    // the same: runtime/phoenix-runtime.js revealDeveloperMode.)
    function revealDeveloperMode() {
        if (shell.system)
            shell.system.devModeUnlocked = true;
        if (source && typeof source.lunaCall === "function")
            source.lunaCall("luna://com.webos.service.systemservice/setPreferences", { devModeUnlocked: true }, function() {});
        return launch("org.webosphoenix.settings", { page: "devmode" });
    }
    // A developer app asked to open while Developer Mode is off (the window
    // source refused it): once Developer Mode was revealed, the user is
    // told and offered it; before, the app is as good as not there (no
    // precedent in the original, which had no developer-only apps).
    function developerAppRefused(appId, title) {
        if (developerUnlocked)
            deleteDialog.askDeveloper(appId, title);
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onDeveloperAppRefused(appId, title) { shell.developerAppRefused(appId, title); }
    }

    // The user opening an app (its icon in the launcher, the dock or the
    // wave; Just Type's app results): as appRelaunch says.
    function openApp(appId) {
        if (appId === devModeSwitcherId)
            return revealDeveloperMode();
        return launch(appId, null, appRelaunch);
    }

    // A tap on an app the launcher shows as being installed: the original
    // sent the launch of an app not ready to Software Manager
    // (WebAppMgrProxy.cpp:544-559), where a failed install could be tried
    // again or removed. Here a failed one asks (Try Again, Remove); one
    // still installing opens what installs it (the Marketplace's page for
    // the app), when the window source says.
    function pendingAppTapped(appId) {
        var e = launcher.entry(appId);
        if (!e)
            return;
        if (e.installState === "failed") {
            deleteDialog.ask(appId);
            return;
        }
        var info = source && typeof source.installInfo === "function" ? source.installInfo(appId) : null;
        if (info && info.open && info.open.id)
            launch(info.open.id, info.open.params || null);
    }

    // ---- The icon menu (press and hold, or a right click; docs/M6-PLAN.md F1) -------
    // IconMenu.qml over the launcher and the dock. Its rows, in this order:
    // Move, Share (an app with a link), Uninstall (apps the user installed;
    // Remove for a launch point), Add to Dock / Remove from Dock, Favorite /
    // Unfavorite (the Favorites page), New Window (apps that run several at
    // once), App Info.
    readonly property bool iconMenuOpen: iconMenu.open
    // The share sheet's page for Share (docs/SHARE-AND-FILES.md).
    property string shareSheetAppId: "org.webosphoenix.sharesheet"
    // Haptic feedback as the menu opens: com.palm.vibrate's short effect,
    // which runs the device's motor where it has one (DeviceServices).
    property int iconMenuHaptics: 0
    // Taps that buzzed (Settings > Advanced > Haptics), for the tests.
    property int tapHaptics: 0

    // rect: the icon, in item's coordinates.
    function openIconMenu(appId, from, item, rect) {
        var e = launcher.entry(appId);
        if (!e || locked)
            return;
        var p = item.mapToItem(ui, rect.x, rect.y);
        iconMenu.show(appId, from, Qt.rect(p.x, p.y, rect.width, rect.height), iconMenuItems(appId, from), e);
        iconMenuHaptics++;
        devices.vibrate({ name: "tapdown" });
    }

    // The link Share sends: a launch point's or a site's web address
    // (appinfo.json "main" an http(s) URL: a web app from the Marketplace);
    // "" when the app has none.
    function shareLink(appId) {
        var e = launcher.entry(appId);
        if (!e)
            return "";
        var params = null;
        try { params = e.params ? JSON.parse(e.params) : null; } catch (err) { params = null; }
        var url = params && (params.url || params.target) ? String(params.url || params.target) : "";
        if (/^https?:\/\//i.test(url))
            return url;
        return /^https?:\/\//i.test(String(e.main || "")) ? String(e.main) : "";
    }
    readonly property bool shareAvailable: !!source && typeof source.openSystemWindow === "function"

    function _launcherEntryOf(appId) {
        var all = _launcherEntries();
        for (var i = 0; i < all.length; ++i)
            if (all[i].id === appId)
                return all[i];
        return null;
    }

    function iconMenuItems(appId, from) {
        var e = launcher.entry(appId);
        var l = launcherLayout;
        if (!e || !l)
            return [];
        var list = [{ name: "move", text: qsTr("Move") }];
        if (shareAvailable && shareLink(appId) !== "")
            list.push({ name: "share", text: qsTr("Share") });
        if (e.removable && !e.installState)
            list.push({ name: "uninstall", text: e.dynamic ? qsTr("Remove") : qsTr("Uninstall") });
        if (l.dock.indexOf(appId) >= 0)
            list.push({ name: "undock", text: qsTr("Remove from Dock") });
        else
            list.push({ name: "dock", text: qsTr("Add to Dock"),
                        available: !LauncherLayout.dockFull(l, Theme.quickLaunchMaxItems - 1) });
        // A launch point an app added lives on Favorites (LauncherLayout.pageFor).
        if (!e.dynamic && LauncherLayout.pageOf(l, appId) >= 0)
            list.push(LauncherLayout.isFavorite(l, appId) ? { name: "unfavorite", text: qsTr("Unfavorite") }
                                                         : { name: "favorite", text: qsTr("Favorite") });
        if (e.multipleInstances && source && typeof source.launchNewInstance === "function")
            list.push({ name: "newWindow", text: qsTr("New Window") });
        // An app in a group (LunaCE's folders, docs/M6-PLAN.md F4): out of
        // it, onto the page after the group.
        if (LauncherLayout.groupOf(l, appId) !== "")
            list.push({ name: "ungroup", text: qsTr("Remove from Folder") });
        list.push({ name: "info", text: qsTr("App Info") });
        return list;
    }

    function iconMenuAction(appId, from, name) {
        var l = launcherLayout;
        switch (name) {
        case "move":
            // Edit mode with the icon picked up: it follows the next touch
            // and stays where that lets go (iconDrag.held). From a group, it
            // leaves the group first.
            if (from === "group") {
                setLauncherLayout(LauncherLayout.removeFromGroup(l, appId));
                launcher.closeGroup();
                from = "page";
            }
            if (from === "page")
                launcher.editMode = true;
            var r = iconMenu.iconRect;
            iconDrag.start(appId, from, Qt.point(r.x + r.width / 2, r.y + r.height / 2));
            iconDrag.held = true;
            break;
        case "share":
            shareApp(appId);
            break;
        case "uninstall":
            deleteDialog.ask(appId);
            break;
        case "dock":
            if (!LauncherLayout.dockFull(l, Theme.quickLaunchMaxItems - 1))
                setLauncherLayout(LauncherLayout.addToDock(l, appId, l.dock.length, Theme.quickLaunchMaxItems - 1));
            break;
        case "undock":
            setLauncherLayout(LauncherLayout.removeFromDock(l, appId));
            break;
        case "favorite":
            setLauncherLayout(LauncherLayout.favorite(l, appId));
            break;
        case "unfavorite":
            setLauncherLayout(LauncherLayout.unfavorite(l, appId, _launcherEntryOf(appId)));
            break;
        case "newWindow":
            launchNewInstance(appId);
            break;
        case "info":
            deleteDialog.showInfo(appId);
            break;
        case "ungroup":
            setLauncherLayout(LauncherLayout.removeFromGroup(l, appId));
            break;
        }
    }

    // Another window of an app that runs several at once (appinfo.json
    // "multipleInstances": true; the browser, which opens a card on every
    // launch, BrowserApp.js:132-147), in a stack of its own.
    function launchNewInstance(appId) {
        if (!source || typeof source.launchNewInstance !== "function")
            return "";
        if (dockMode)
            exitDockMode(true);
        launcher.open = false;
        justType.open = false;
        var uid = source.launchNewInstance(appId);
        if (uid !== "")
            Qt.callLater(cards.focusLaunched, uid);
        return uid;
    }

    // "1.2 MB", for App Info.
    function formatSize(bytes) {
        if (bytes < 1024)
            return qsTr("%1 B").arg(bytes);
        if (bytes < 1024 * 1024)
            return qsTr("%1 KB").arg(Math.round(bytes / 1024));
        return qsTr("%1 MB").arg((bytes / (1024 * 1024)).toFixed(1));
    }

    // Share: the system's share sheet (org.webosphoenix.share) with the app's
    // title and link, from its own page laid over everything (a system
    // window: openSystemWindow(shareSheetAppId, {systemShare}, "share")),
    // which closes itself when the sheet is done.
    function shareApp(appId) {
        var e = launcher.entry(appId);
        var url = shareLink(appId);
        if (!e || url === "" || !shareAvailable || shareHost.windowKey !== "")
            return "";
        var key = source.openSystemWindow(shareSheetAppId, { systemShare: { title: e.title, url: url } }, "share");
        shareHost.windowKey = key || "";
        return shareHost.windowKey;
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onSystemWindowClosed(key) {
            if (key === shareHost.windowKey)
                shareHost.windowKey = "";
        }
    }

    // Whether the window's keyboard focus is in item (or below it).
    function _hasFocusInside(item) {
        for (var it = shell.Window.activeFocusItem; it; it = it.parent)
            if (it === item)
                return true;
        return false;
    }

    function startJustType(text) {
        launcher.open = false;
        justType.start(text);
    }

    // The Assistant's view over the screen (AssistantOverlay; docs/
    // M6-PLAN.md F3): held launcher button. Not over the lock screen nor in
    // First Use; nothing when the assistant is off (Settings > Assistant).
    // wanted (optional): asked again once the Assistant's settings are in,
    // the open going ahead only if it still says so (the Prompt Key's
    // press, _promptKeyDown).
    function openAssistant(listen, wanted) {
        // (Nor under the apps' approval sheet, which has the keyboard: the
        // Prompt Key reaches here past it.)
        if (locked || firstUse || dockMode || biometricSheet.shown)
            return;
        var show = function () {
            justType.open = false;
            iconMenu.open = false;
            assistantView.listenOnOpen = !!listen;
            assistantView.open = true;
        };
        var src = assistantView.source;
        if (!src || typeof src.lunaCall !== "function") {
            show();
            return;
        }
        src.lunaCall("luna://org.webosphoenix.assistant/getSettings", {}, function (r) {
            if (r && r.returnValue !== false && r.settings && r.settings.enabled === false)
                return;
            // Asked while the screen locked, the approval sheet came up,
            // or the press that asked was let go or pressed again: what it
            // asked for no longer stands (Codex on #163).
            if (shell.locked || shell.firstUse || shell.dockMode || biometricSheet.shown)
                return;
            if (wanted && !wanted())
                return;
            show();
        });
    }
    function closeAssistant() {
        // Closed before it opened: the Prompt Key's open waiting goes too.
        _promptWaiting = 0;
        if (!assistantView.open)
            return;
        assistantView.open = false;
        shell.forceActiveFocus();
    }

    // Not over the lock screen (LockWindow sits above the menus), nor in First Use.
    // In dock mode it opens over the exhibition (DockModeMenuManager's own).
    function openSystemMenu() { if ((!locked || dockMode) && !firstUse) systemMenu.open = true; }

    function lock() {
        if (firstUse)
            return;
        // Locked again (the screen turning off, Power) while the PIN panel
        // is up: back to the lock screen (LockScreen.relock).
        lockScreen.relock();
        lockScreen.locked = true;
        systemMenu.open = false;
    }
    function unlock() {
        lockScreen.locked = false;
        closeEmergency();
        // Unlocked only with the screen on (a call answered from the
        // lock screen, say).
        backlight.turnOn();
    }

    // ---- The display (DisplayManager; Display.qml) ---------------------------------
    // It dims and turns off when left alone ("Turn off after", the system
    // preference screenTimeout), off on the lock screen after 5 s, and
    // turning off locks. Power turns it off, and Power or Home on again (to
    // the lock screen). Banners, popup alerts, calls and a charger plugged in
    // turn it on. The window source shows the state (the device's
    // backlight; the simulator's veil).
    readonly property alias display: backlight
    property alias stayAwake: backlight.stayAwake
    // A click on the dark screen wakes it (phoenix-sim; see UserActivity).
    property alias tapToWake: userActivity.tapToWake
    Display {
        id: backlight
        timeout: shell.system && shell.system.screenTimeout > 0 ? shell.system.screenTimeout : 60
        // While the lock screen asks for the passcode the screen keeps the
        // user's timeout, not the lock screen's 5 s: the original asked for
        // it unlocked to the display (DisplayOn, DisplayStates.cpp:807-810;
        // LockWindow::slotLockStateChanged, LockWindow.cpp:719-748), and 5 s
        // without a key turned the screen off and dropped what was typed.
        locked: shell.locked && !lockScreen.pinEntry
        // An app in front keeping the screen on (blockScreenTimeout); not
        // under the lock screen.
        blocked: !shell.locked && cards.maximized && cards.currentBlocksScreenTimeout
        onTurnedOff: shell.lock()
        // On the Touchstone it waits for dock mode instead of dimming.
        onPuck: shell._exhibitionsOnPuck
        puckTimeout: shell.system && shell.system.exhibitionStartAfter > 0 ? shell.system.exhibitionStartAfter * 1000 : 0
        dockMode: shell.dockMode
        night: shell.dockMode && shell.nightModeNow
        onPuckTimedOut: shell.enterDockMode()
        // An app holding it on (com.palm.display requestBlock), and the
        // backlight's level (DeviceServices.qml).
        // The assistant's view stays lit while it is up, also over the
        // lock screen (opened there by "Hey Phoenix").
        // The system screens (USB drive mode, a progress animation, the
        // boot animation) hold it on as an app's request does, the lock
        // screen too (DisplayManager::pushDNAST, "brickmode-local",
        // "progress-sequence"): as blocked, the lock screen's 5 s timeout
        // turned the screen off in the middle of the start-up story.
        held: devices.holdsDisplay || assistantView.open || systemScreens.holdsDisplay
        maximumBrightness: shell.system && shell.system.brightness > 0 ? Math.round(shell.system.brightness * 100) : 100
        automaticBrightness: !shell.system || shell.system.automaticBrightness !== false
        lightRegion: devices.lightRegion
    }
    // The device services the apps call: com.palm.display, .keys, .vibrate
    // and .ambientLightSensor (DeviceServices.qml).
    readonly property alias deviceServices: devices
    DeviceServices {
        id: devices
        shell: shell
        source: shell.source
        system: shell.system
        display: backlight
        sounds: shell.sounds
    }
    // ---- Fingerprint (com.webosphoenix.biometric; Biometric.qml) -------------------
    // The reader for the lock screen and the apps' approval sheet
    // (BiometricSheet), over everything but the system's own screens.
    // fingerprintLockdown(): the passcode, and no finger, until it is
    // entered; the one hook the kill switch's lockdown calls (lane 4,
    // docs/CLICKS-COMMUNICATOR.md).
    readonly property Biometric biometric: Biometric { source: shell.source }
    readonly property alias biometricSheet: biometricSheet
    function fingerprintLockdown() { biometric.lockdown(); }

    // ---- The notification light (docs/CLICKS-COMMUNICATOR.md, 2) ---------------------
    // LunaSysMgr's LED throbber with Phoenix's colours and patterns
    // (NotificationLight.qml, NotificationLight.js). The window source shows
    // the program: the simulator's light on the device's edge, phoenix-devices'
    // LED on a device (notificationLight(program)); the pages' new-content
    // indicators come from it (newContentIndicator).
    readonly property alias notificationLight: light
    NotificationLight {
        id: light
        model: shell.source ? shell.source.notifications : null
        alerts: shell.source && shell.source.alerts ? shell.source.alerts : null
        system: shell.system
        displayState: backlight.state
        lightRegion: devices.lightRegion
        iconFor: function (appId) {
            var info = shell.source && typeof shell.source.appInfo === "function" ? shell.source.appInfo(appId) : null;
            return info && info.icon ? String(info.icon) : "";
        }
        onProgramChanged: shell._showLight()
        // The kill switch set to the light (DeviceKeys.lightOff).
        suppressed: deviceKeys.lightOff
    }

    // ---- The Clicks Communicator's keys and switch (docs/CLICKS-COMMUNICATOR.md, 4) ----
    // DeviceKeys.qml: the Prompt Key (push to talk to the Assistant), the
    // Clicks Key (the user's shortcut) and the kill switch (Do Not
    // Disturb, airplane mode or the light), where device.json has them.
    // promptKey(down) and clicksKey() are the keys (the simulator's
    // Device menu presses them too).
    readonly property alias deviceKeys: deviceKeys
    DeviceKeys {
        id: deviceKeys
        objectName: "deviceKeys"
        system: shell.system
        hasPromptKey: DeviceConfig.hasPromptKey
        hasClicksKey: DeviceConfig.hasClicksKey
        hasKillSwitch: DeviceConfig.hasKillSwitch
        promptScanCode: DeviceConfig.hasPromptKey ? DeviceConfig.promptKey.scanCode : 0
        clicksScanCode: DeviceConfig.hasClicksKey ? DeviceConfig.clicksKey.scanCode : 0
        onPromptPressed: shell._promptKeyDown()
        onPromptHeld: assistantView.pushToTalk = true
        onPromptReleased: (held) => shell._promptKeyUp(held)
        onClicksPressed: (shortcut) => shell._clicksShortcut(shortcut)
    }
    function promptKey(down) { deviceKeys.promptKey(down); }
    function clicksKey() { deviceKeys.clicksKey(); }
    // The Prompt Key down: the screen on, then the Assistant listening, as
    // the held launcher button opens it (openAssistant: not over the lock
    // screen, in First Use or dock mode, nor with the Assistant off), from
    // the bottom of the screen, where the key is. Already open: listening
    // again.
    function _promptKeyDown() {
        backlight.turnOn();
        backlight.activity();
        if (assistantView.open) {
            if (!assistantView.listening)
                assistantView.listen();
            return;
        }
        assistantView.pushToTalk = false;
        assistantView.origin = Qt.point(assistantView.width / 2, assistantView.height);
        // The settings are asked first (openAssistant), and the answer
        // can come after the key is up. Each press waits on its own: the
        // answer opens the Assistant only for the latest press, and not
        // once a hold was let go (what was said during it went unheard;
        // opening then recorded after the key, until the speaker stopped:
        // Codex on #163). A tap still opens it, listening until the
        // speaker stops, as a tap does (DeviceKeys).
        var press = ++_promptPress;
        _promptWaiting = press;
        openAssistant(true, function () {
            var go = shell._promptWaiting === press;
            if (go)
                shell._promptWaiting = 0;
            return go;
        });
    }
    property int _promptPress: 0
    property int _promptWaiting: 0      // the press whose open waits, 0 none
    // Let go (or the key lost, DeviceKeys.keysLost): a hold ends the
    // recording, or, the Assistant not open yet, its open.
    function _promptKeyUp(held) {
        if (!held)
            return;
        _promptWaiting = 0;
        assistantView.endPushToTalk();
    }
    // The Clicks Key's shortcut: the flashlight at once, whatever the
    // screen (torchd's toggle, as the Flashlight app and the system menu's
    // row use it); an app or a Just Type action with the screen on and
    // unlocked (otherwise the screen comes on, and the lock screen is what
    // shows), as the launcher opens an app.
    function _clicksShortcut(s) {
        if (s.kind === "flashlight") {
            if (source && typeof source.lunaCall === "function")
                source.lunaCall("luna://org.webosports.service.torch/toggle", {}, function () {});
            return;
        }
        backlight.turnOn();
        backlight.activity();
        // Under the apps' approval sheet everything waits for its answer.
        if (locked || firstUse || biometricSheet.shown)
            return;
        if (s.kind === "app")
            openApp(s.appId);
        else if (s.kind === "action")
            launch(s.appId, s.params, appRelaunch);
    }
    function _showLight() {
        if (source && typeof source.notificationLight === "function")
            source.notificationLight(light.program);
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onNewContentIndicator(appId, id, on) { light.indicator(appId, id, on); }
    }

    // Every touch and key resets its timers; while it is off the touch
    // panel takes nothing and only Power, Home and the volume keys get
    // through.
    // On the lock screen a keyboard's keys go through too: they wake the
    // screen and open the passcode's entry (lockKeys, below; type to
    // unlock, the owner, 14 and 15 October 2026).
    UserActivity {
        id: userActivity
        asleep: !backlight.on
        onWakeRequested: backlight.turnOn()
        passKeys: [Qt.Key_Home, Qt.Key_F3, Qt.Key_PowerOff, Qt.Key_VolumeUp, Qt.Key_VolumeDown, Qt.Key_F10, Qt.Key_F11]
                  .concat(lockKeys.enabled ? lockScreen.keyboardKeys : [])
        // The Communicator's Prompt Key and Clicks Key (DeviceKeys), known
        // only by their scan codes: they act with the screen off, as Power
        // does (the Prompt Key wakes it, the Clicks Key's flashlight
        // leaves it dark). Passed here, where the asleep policy lives,
        // rather than by putting DeviceKeys' filter ahead of this one: the
        // order of application event filters is only their creation order.
        passScanCodes: deviceKeys.scanCodes
        onActivity: backlight.activity()
        tapRadius: Theme.tapRadius
        onTapped: (pos) => {
            // Settings > Advanced > Haptics: every tap a short buzz (the
            // Haptic Feedback Manager patch), keys included.
            if (shell.tweak("haptics")) {
                shell.tapHaptics++;
                devices.vibrate({ name: "tapdown" });
            }
            var p = shell.mapFromItem(null, pos.x, pos.y);
            // Not over the keyboard, whose keys show their own
            // (InputWindowManager::doReticle).
            var k = ime.mapFromItem(shell, p.x, p.y);
            if (ime.visible && ime.contains(k))
                return;
            // Settings > Advanced > Tap ripple off: none (LunaCE's
            // showReticleAnimation, tap-ripple.json).
            if (shell.tweak("tapRipple"))
                reticle.startAt(p.x, p.y);
        }
    }
    Connections {
        target: notes
        // DisplayManager::alert: a banner (shown on the lock screen only
        // with "Show notifications when locked"), a popup alert, a call
        // (on while it rings).
        function onBannerActiveChanged() {
            if (notes.bannerActive && (!shell.locked || lockScreen.showAlertsWhenLocked))
                backlight.alert(false);
        }
        function onAlertShownChanged() {
            if (notes.alertShown)
                backlight.alert(notes.incomingCall);
        }
        function onIncomingCallChanged() {
            if (notes.incomingCall)
                backlight.alert(true);
            else
                backlight.callDone();
        }
    }
    // A charger plugged in turns it on (DisplayOff: DisplayEventUsbIn).
    Connections {
        target: shell.system
        ignoreUnknownSignals: true
        function onChargingChanged() {
            // The Touchstone has its own rules (dock mode, below).
            if (shell.system.charging && backlight.state !== "on" && !shell.onPuck)
                backlight.turnOn();
        }
    }

    // ---- Dock mode, "Exhibition" (GAPS R5) ------------------------------------------
    // On a Touchstone, the inductive charger (powerd's DockConnected with
    // DockPower; system.onPuck), the device shows an exhibition: the Time
    // clocks, Photos' slideshow, ... (DockMode.qml). When, as DisplayManager's
    // states had it (Src/base/DisplayStates.cpp):
    //   - set on it with the screen off: at once (DisplayOff, DisplayEventOnPuck);
    //   - set on it with the screen on: the screen stays bright, and when it
    //     would have turned off (or after Settings > Exhibition's "Start
    //     after") the exhibition starts (DisplayOnPuck); locked, the lock
    //     screen first asks to unlock, as DisplayOnPuck's lock state did;
    //   - Power, or the shell locking, while on it (DisplayOn / DisplayOnPuck,
    //     DisplayEventPowerKeyPress, DisplayEventLockScreen);
    //   - not on a call, nor with one ringing (DisplayEventOnCall), nor in
    //     First Use or the emergency window; only with exhibitions on
    //     (Settings > Exhibition).
    // In dock mode the device is locked, in the lock screen's dock state
    // (LockWindow StateDockMode); the screen stays on (DisplayDockMode),
    // dimmed to the night brightness in night mode. It ends on Home, the
    // swipe up, Back with nothing to close, the tablet's edge flick
    // (SystemUiController.cpp:450-453, 529-532, 944-951, 2082-2085), an app
    // card coming up (a banner or dashboard tapped: cardWindowAdded,
    // setCardWindowMaximized) or lifting the device off; then the lock screen
    // asks to unlock (DisplayDockMode -> DisplayOnPuck / DisplayOn, lock state
    // Unlocked: LockWindow::tryUnlock), unless the screen is off. A call
    // coming in ends it too, to the lock screen and its call
    // (DisplayDockMode, DisplayEventOnCall). Power turns the screen off and
    // on again without leaving it (DisplayDockMode -> DisplayOff -> on the
    // puck, DisplayDockMode). The transition: the screen shrinks to nothing
    // as it fades over 900 ms while dock mode grows in from twice its size
    // over 500 ms after 270 ms, InOutQuad, and the reverse to leave
    // (WindowServerLuna::initDockModeAnimations; AnimationSettings
    // dockFade*); with the screen off, at once.
    readonly property bool onPuck: !!(system && system.onPuck)
    readonly property bool exhibitionEnabled: !system || system.exhibitionEnabled !== false
    readonly property bool _exhibitionsOnPuck: onPuck && exhibitionEnabled && !firstUse
    property bool dockMode: false
    property bool _dockTransition: false
    readonly property alias dock: dockLayer

    // Night mode (Settings > Exhibition): between nightStart and nightEnd.
    property bool nightModeNow: false
    function _minutesOf(hhmm) {
        var m = /^(\d\d):(\d\d)$/.exec(hhmm || "");
        return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : -1;
    }
    function _updateNightMode() {
        var s = system;
        if (!s || !s.exhibitionNightMode) {
            nightModeNow = false;
            return;
        }
        var now = s.fixedTime ? s.fixedTime : new Date();
        var t = now.getHours() * 60 + now.getMinutes();
        var a = _minutesOf(s.exhibitionNightStart), b = _minutesOf(s.exhibitionNightEnd);
        nightModeNow = a >= 0 && b >= 0 && a !== b && (a < b ? t >= a && t < b : t >= a || t < b);
    }
    Timer {
        interval: 30000
        repeat: true
        running: shell.dockMode
        triggeredOnStart: true
        onTriggered: shell._updateNightMode()
    }
    Connections {
        target: shell.system
        ignoreUnknownSignals: true
        function onExhibitionNightModeChanged() { shell._updateNightMode(); }
        function onExhibitionNightStartChanged() { shell._updateNightMode(); }
        function onExhibitionNightEndChanged() { shell._updateNightMode(); }
    }
    // The sound preference: "mute" keeps an exhibition quiet.
    Binding {
        target: shell.sounds
        property: "quiet"
        value: shell.dockMode && !!shell.system && shell.system.dockModeSound === "mute"
    }

    function _dockAllowed() {
        return _exhibitionsOnPuck && !emergencyShown && !notes.incomingCall
            && !(source && source.activeCallBanner) && !systemScreens.holdsDisplay;
    }
    // USB drive mode (brick mode), the boot or progress animation and Full
    // Erase's countdown take the screen: dock mode ends at once
    // (SystemUiController::slotEnterBrickMode, SystemUiController.cpp:1900-1903),
    // and does not start while they do.
    Connections {
        target: systemScreens
        function onHoldsDisplayChanged() {
            if (systemScreens.holdsDisplay && shell.dockMode)
                shell.exitDockMode(false);
        }
    }

    // Returns whether dock mode is up.
    function enterDockMode() {
        if (dockMode)
            return true;
        if (!_dockAllowed())
            return false;
        var animate = backlight.on;
        systemMenu.open = false;
        siteMenu.open = false;
        notes.dashboardOpen = false;
        justType.open = false;
        launcher.open = false;
        lockScreen.locked = true;
        lockScreen.dockMode = true;
        dockMode = true;
        dockLayer.enter();
        _dockTransitionTo(true, animate);
        backlight.turnOn();
        return true;
    }

    // unlock: ask to unlock after (the lock screen's passcode if one is
    // needed), as leaving DisplayDockMode for DisplayOnPuck / DisplayOn did.
    function exitDockMode(unlock) {
        if (!dockMode)
            return;
        var animate = backlight.on;
        dockLayer.exit();
        dockMode = false;
        lockScreen.dockMode = false;
        _dockTransitionTo(false, animate);
        if (unlock && backlight.on)
            lockScreen.requestUnlock();
    }

    function _dockTransitionTo(entering, animate) {
        dockEnterAnimation.stop();
        dockExitAnimation.stop();
        if (!animate || Theme.reduceMotion) {
            _dockTransition = false;
            screenLayers.opacity = 1;
            screenLayers.scale = 1;
            screenLayers.visible = !entering;
            dockLayer.opacity = 1;
            dockLayer.scale = 1;
            return;
        }
        _dockTransition = true;
        screenLayers.visible = true;
        if (entering) {
            // From the first frame: not yet there, twice its size.
            dockLayer.opacity = 0;
            dockLayer.scale = 2;
        } else {
            screenLayers.opacity = 0;
            screenLayers.scale = 0;
        }
        (entering ? dockEnterAnimation : dockExitAnimation).start();
    }
    ParallelAnimation {
        id: dockEnterAnimation
        NumberAnimation { target: screenLayers; property: "opacity"; from: 1; to: 0; duration: Theme.dockScreenFadeDuration; easing.type: Easing.InOutQuad }
        NumberAnimation { target: screenLayers; property: "scale"; from: 1; to: 0; duration: Theme.dockScreenFadeDuration; easing.type: Easing.InOutQuad }
        SequentialAnimation {
            PauseAnimation { duration: Theme.dockStartDelay }
            ParallelAnimation {
                NumberAnimation { target: dockLayer; property: "opacity"; from: 0; to: 1; duration: Theme.dockFadeDuration; easing.type: Easing.InOutQuad }
                NumberAnimation { target: dockLayer; property: "scale"; from: 2; to: 1; duration: Theme.dockFadeDuration; easing.type: Easing.InOutQuad }
            }
        }
        onFinished: {
            shell._dockTransition = false;
            screenLayers.visible = !shell.dockMode;
            screenLayers.opacity = 1;
            screenLayers.scale = 1;
        }
    }
    // The same run backwards: the screen grows back over 900 ms, dock mode
    // shrinks away into twice its size from 130 ms to 630 ms.
    ParallelAnimation {
        id: dockExitAnimation
        NumberAnimation { target: screenLayers; property: "opacity"; from: 0; to: 1; duration: Theme.dockScreenFadeDuration; easing.type: Easing.InOutQuad }
        NumberAnimation { target: screenLayers; property: "scale"; from: 0; to: 1; duration: Theme.dockScreenFadeDuration; easing.type: Easing.InOutQuad }
        SequentialAnimation {
            PauseAnimation { duration: Theme.dockScreenFadeDuration - Theme.dockStartDelay - Theme.dockFadeDuration }
            ParallelAnimation {
                NumberAnimation { target: dockLayer; property: "opacity"; from: 1; to: 0; duration: Theme.dockFadeDuration; easing.type: Easing.InOutQuad }
                NumberAnimation { target: dockLayer; property: "scale"; from: 1; to: 2; duration: Theme.dockFadeDuration; easing.type: Easing.InOutQuad }
            }
        }
        onFinished: {
            shell._dockTransition = false;
            dockLayer.opacity = 1;
            dockLayer.scale = 1;
        }
    }

    // Set on or lifted off the Touchstone.
    on_ExhibitionsOnPuckChanged: {
        if (_exhibitionsOnPuck) {
            if (!backlight.on)
                enterDockMode();
            else if (locked && !dockMode)
                lockScreen.requestUnlock();
        } else if (dockMode) {
            exitDockMode(true);
        }
    }
    // A call ringing ends it, to the lock screen and the call.
    Connections {
        target: notes
        function onIncomingCallChanged() {
            if (notes.incomingCall && shell.dockMode)
                shell.exitDockMode(false);
        }
    }
    // An app's card coming up ends it (a banner tapped, a call answered).
    Connections {
        target: shell.source ? shell.source.cards : null
        function onRowsInserted() {
            if (shell.dockMode)
                shell.exitDockMode(true);
        }
    }

    // ---- First Use (LunaSysMgr's minimal UI) --------------------------------------
    // Until First Use has run, LunaSysMgr started in its minimal UI with
    // only com.palm.app.firstuse (LunaSysMgr.upstart: "-u minimal -a
    // com.palm.app.firstuse" while /var/luna/preferences/ran-first-use is
    // missing; WindowManagerMinimal): a status bar and the app, full screen,
    // no launcher, lock screen or system menu (SystemUiController ignores the
    // launcher key in UI_MINIMAL). Here the app is the one maximized card:
    // no dock, launcher, search pill or Just Type; swipe up shows card view
    // only when First Use opened another app (Accounts, Help), and First
    // Use's card cannot be flicked away. It ends when the app closes its
    // window (after setting the system preference firstUseComplete).
    property string firstUseAppId: "org.webosphoenix.firstuse"
    property string _firstUseUid: ""
    readonly property bool firstUse: _firstUseUid !== ""
    signal firstUseEnded

    function startFirstUse() {
        if (!source || firstUse)
            return firstUse;
        var uid = source.launch(firstUseAppId, "", { firstUse: true });
        if (uid === "")
            return false;
        lockScreen.locked = false;
        systemMenu.open = false;
        launcher.open = false;
        justType.open = false;
        notes.dashboardOpen = false;
        _firstUseUid = uid;
        dockShown = false;
        Qt.callLater(cards.focusLaunched, uid);
        return true;
    }
    function _checkFirstUseCard() {
        if (!firstUse || !source || !source.cards)
            return;
        for (var i = 0; i < source.cards.count; ++i)
            if (source.cards.get(i).uid === _firstUseUid)
                return;
        _firstUseUid = "";
        _showDock();
        firstUseEnded();
    }
    Connections {
        target: shell.source ? shell.source.cards : null
        function onRowsRemoved() { shell._checkFirstUseCard(); }
    }

    // ---- The emergency window (EmergencyWindowManager) ------------------------------
    // The PIN pad's Emergency Call opens Phone's restricted mode as the
    // emergency window, over the lock screen (EmergencyWindow.qml). The
    // window source makes it: openSystemWindow(appId, params, "emergency")
    // -> key, closeSystemWindow(key), systemWindowClosed(key) when the page
    // closes itself.
    property string emergencyAppId: "org.webosphoenix.phone"
    readonly property bool emergencyShown: emergencyWindow.windowKey !== ""
    readonly property bool emergencyAvailable: !!source && typeof source.openSystemWindow === "function"

    // extra: the Assistant's emergency call ({number, countdown}: Phone calls,
    // after counting down with Cancel when countdown is given; apps/phone
    // views/Emergency.tsx), which replaces a window already open.
    function openEmergency(extra) {
        if (emergencyShown && extra)
            closeEmergency();
        if (emergencyShown || !emergencyAvailable)
            return emergencyShown;
        var params = { emergency: true };
        if (extra && extra.number) {
            params.number = String(extra.number);
            params.countdown = Number(extra.countdown) || 0;
        }
        var key = source.openSystemWindow(emergencyAppId, params, "emergency");
        emergencyWindow.windowKey = key || "";
        return emergencyShown;
    }
    // The Home button closes it (EmergencyWindowManager::slotHomeButtonPressed).
    function closeEmergency() {
        var key = emergencyWindow.windowKey;
        if (key === "")
            return;
        emergencyWindow.windowKey = "";
        if (source && typeof source.closeSystemWindow === "function")
            source.closeSystemWindow(key);
        _emergencyClosed();
    }
    // Back to the PIN pad, which takes the keys again.
    function _emergencyClosed() {
        if (lockScreen.pinEntry)
            lockScreen.unlockPanel.forceActiveFocus();
        else
            shell.forceActiveFocus();
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onSystemWindowClosed(key) {
            if (key !== emergencyWindow.windowKey)
                return;
            emergencyWindow.windowKey = "";
            shell._emergencyClosed();
        }
        // The Assistant's emergency call, its countdown over ({number, countdown}).
        function onEmergencyCallRequested(params) {
            if (params && params.number)
                shell.openEmergency(params);
        }
    }

    // ---- The dock's state (OverlayWindowManager's dock state machine,
    // :340-395, and SystemUiController's show / hide calls) --------------
    // Hidden when a card is added or maximizes, when Just Type opens, and
    // on phones when the dashboard opens; shown as a card starts to
    // minimize, when the launcher opens, and when Just Type or the
    // dashboard closes in card view - never over Just Type (slotShowDock).
    property bool dockShown: true
    function _showDock() {
        if (!justType.open && !firstUse)
            dockShown = true;
    }
    Connections {
        target: cards
        function onMaximizeProgressChanged() {
            if (cards.maximizeProgress > 0 && !cards.minimizing) {
                shell.dockShown = false;
                shell._inCardView = false;
            } else if (cards.maximizeProgress === 0) {
                Qt.callLater(shell._checkCardViewEntered);
            }
        }
        function onMinimizingChanged() {
            if (cards.minimizing)
                shell._showDock();
        }
        function onRisingUidChanged() { shell._cardViewStep(cards.risingUid); }
        function onLoadingUidChanged() { shell._cardViewStep(cards.loadingUid); }
        function onWaitingUidChanged() { shell._cardViewStep(cards.waitingUid); }
    }
    Connections {
        target: shell.source ? shell.source.cards : null
        function onRowsInserted() {
            shell.dockShown = false;
            shell._inCardView = false;
        }
        function onRowsRemoved() { Qt.callLater(shell._checkCardViewEntered); }
    }
    // Card view entered by any way, not only by a minimize: the card in
    // front closed by its app (straight back to card view, no minimize:
    // CardView._closeInFront; Screenshot's preview closing itself), a card
    // closed while it waited or rose, a touch that stops a rise, a jump to
    // a card. Every entry into card view showed the dock
    // (MinimizeState::onEntry, CardWindowManagerStates.cpp:181-194:
    // setCardWindowMaximized(false) -> signalShowDock,
    // SystemUiController.cpp:737-744). Card view is left at once (a card
    // added, waiting, loading, rising or maximizing) and looked at again
    // once a step back has finished: a launch's rise starts a moment after
    // its card is added (launch: Qt.callLater(focusLaunched)).
    property bool _inCardView: true
    function _cardViewStep(uid) {
        if (uid !== "")
            _inCardView = false;
        else
            Qt.callLater(_checkCardViewEntered);
    }
    function _checkCardViewEntered() {
        if (_inCardView || cards.maximizeProgress !== 0 || cards.risingUid !== "" || cards.loadingUid !== "" || cards.waitingUid !== "")
            return;
        _inCardView = true;
        // Not over a phone's dashboard (it owns the negative space).
        if (Theme.tablet || !notes.dashboardOpen)
            _showDock();
    }
    Connections {
        target: justType
        function onOpenChanged() {
            if (justType.open)
                shell.dockShown = false;
            else if (!cards.maximized)
                shell._showDock();
            // Its page had the keys: they come back to the shell, so typing
            // in card view starts Just Type again.
            if (!justType.open && shell._hasFocusInside(justType))
                shell.forceActiveFocus();
        }
    }
    Connections {
        target: launcher
        function onOpenChanged() {
            // The launcher opened over a card still getting ready to rise
            // (PreparingState, LoadingState): the card stays in card view
            // rather than maximizing over it later
            // (CardWindowManager::slotLauncherShown, CardWindowManager.cpp:3069-3078).
            if (launcher.open && (cards.risingUid !== "" || cards.loadingUid !== ""))
                cards.minimize();
            if (launcher.open)
                shell._showDock();
            else if (cards.maximizeProgress > 0 && !cards.minimizing)
                shell.dockShown = false;
        }
    }
    Connections {
        target: notes
        // SystemUiController::setDashboardOpened (:896-925): phones' dashboard
        // owns the negative space.
        function onDashboardOpenChanged() {
            if (Theme.tablet)
                return;
            if (notes.dashboardOpen)
                shell.dockShown = false;
            else if (!cards.maximized && !launcher.open)
                shell._showDock();
        }
    }

    // The gesture area's swipe up, Key_CoreNavi_Launcher (SystemUiController
    // .cpp:445-495, sysUiNoHomeButtonMode): the dashboard and menu close,
    // then Just Type hides, or the launcher closes, or the app minimizes, or
    // the launcher opens.
    function gestureUp() {
        // Under the approval sheet everything waits for its answer.
        if (biometricSheet.shown)
            return;
        if (emergencyShown) {
            closeEmergency();
            return;
        }
        // Dock mode: out (SystemUiController.cpp:450-453).
        if (dockMode) {
            exitDockMode(true);
            return;
        }
        if (locked)
            return;
        // First Use: card view only to switch to an app it opened.
        if (firstUse) {
            if (cards.maximizeProgress > 0 && !cards.minimizing && cards.count > 1)
                cards.minimize();
            return;
        }
        systemMenu.open = false;
        notes.dashboardOpen = false;
        if (justType.open)
            justType.open = false;
        else if (launcher.open)
            launcher.open = false;
        else if (cards.maximizeProgress > 0 && !cards.minimizing)
            cards.minimize();
        else
            launcher.open = true;
    }

    // Settings > Text Assist > Hardware keyboard: "ipad" or "desktop"
    // (KeyboardShortcuts.js).
    readonly property string keyboardShortcuts: system && system.keyboardShortcuts === "desktop" ? "desktop" : "ipad"

    // The meta key's Edit commands (SystemUiController::slotCopy and the
    // rest): to Just Type while it is open, else to the app in front.
    function metaEdit(action) {
        if (locked || biometricSheet.shown)
            return;
        backlight.activity();
        if (justType.open) {
            justType.edit(action);
            return;
        }
        if (!cards.maximized || !source || !source.windowFor)
            return;
        var w = source.windowFor(cards.activeUid);
        if (w && typeof w.edit === "function")
            w.edit(action);
    }

    // A hardware keyboard shortcut's action (GAPS V8). Not over the lock
    // screen (but for nothing), First Use or the emergency window.
    function shortcut(action) {
        if (locked || firstUse || emergencyShown || biometricSheet.shown)
            return;
        shortcutSheet.shown = false;
        if (action === "next" || action === "previous") {
            justType.open = false;
            launcher.open = false;
            cards.switchApp(action === "next");
        } else if (action === "cardView") {
            justType.open = false;
            launcher.open = false;
            if (cards.maximizeProgress > 0 && !cards.minimizing)
                cards.minimize();
        } else if (action === "justType") {
            searchKey();
        } else if (action === "close") {
            if (cards.count > 0 && !launcher.open && !justType.open)
                cards.close(cards.currentUid, false);
        } else if (action === "launcher") {
            if (launcher.open) {
                launcher.open = false;
            } else {
                justType.open = false;
                if (cards.maximizeProgress > 0)
                    cards.minimize();
                launcher.open = true;
            }
        } else if (action === "maximize") {
            gestureDown();
        } else if (action === "notifications") {
            notes.dashboardOpen = !notes.dashboardOpen;
        } else if (action === "lock") {
            lock();
        }
    }

    // A keyboard's Search key: Just Type opens, or closes if it is open;
    // not over the lock screen or the emergency window (Qt::Key_Search,
    // SystemUiController.cpp:607-618).
    function searchKey() {
        if (locked || biometricSheet.shown || emergencyShown || firstUse)
            return;
        if (justType.open)
            justType.open = false;
        else
            startJustType("");
    }

    // The Home button, Key_CoreNavi_Home (:527-583): one thing per press -
    // the dashboard, the popup alert (closed, as signalCloseAlert did), the
    // menu, the launcher, Just Type - then the app minimizes; with nothing
    // left it toggles the launcher. A double press reaches the launcher: the
    // second arrives while the card is still minimizing (the original saw
    // it as the release's auto-repeat flag).
    function homeKey() {
        // Off, Home only turns the screen on (to the lock screen).
        if (!backlight.on) {
            backlight.turnOn();
            return;
        }
        if (biometricSheet.shown)
            return;
        if (emergencyShown) {
            closeEmergency();
            return;
        }
        // Dock mode: out (SystemUiController.cpp:529-532).
        if (dockMode) {
            exitDockMode(true);
            return;
        }
        if (locked || firstUse)
            return;
        if (notes.dashboardOpen) {
            notes.dashboardOpen = false;
        } else if (notes.alertShown) {
            if (source && typeof source.closeAlert === "function")
                source.closeAlert(notes.alertKey);
        } else if (systemMenu.open) {
            systemMenu.open = false;
        } else if (launcher.open) {
            launcher.open = false;
        } else if (justType.open) {
            justType.open = false;
        } else if (cards.maximizeProgress > 0 && !cards.minimizing) {
            cards.minimize();
        } else {
            launcher.open = !launcher.open;
        }
    }

    // Key_CoreNavi_SwipeDown (SystemUiController.cpp:498-525): in card view,
    // with nothing open over it, the active card comes up maximized.
    function gestureDown() {
        if (locked || biometricSheet.shown || emergencyShown || notes.dashboardOpen || systemMenu.open || launcher.open || justType.open)
            return;
        if (cards.count > 0 && cards.maximizeProgress === 0)
            cards.maximize();
    }

    // SystemUiController::handleEvent, Key_CoreNavi_Back (:424-443): the
    // dashboard, then the status bar menu, then the launcher (whose hiding
    // ends its edit mode, LauncherObject::slotSystemHidingLauncher), unless
    // Just Type is up: the key goes to its page, which closes it. Otherwise
    // the focused app gets it.
    function gestureBack() {
        // The approval sheet over everything: Back (or Esc) cancels it, in
        // either mode, as it cancels the lock screen's panel (below).
        if (biometricSheet.shown) {
            biometricSheet.cancel();
            return;
        }
        if (emergencyShown) {
            source.back(emergencyWindow.windowKey);
            return;
        }
        // Dock mode (SystemUiController.cpp:424-443, 940-951): the dashboard,
        // then a menu, close; otherwise Back leaves it.
        if (dockMode) {
            if (notes.dashboardOpen)
                notes.dashboardOpen = false;
            else if (systemMenu.open)
                systemMenu.open = false;
            else if (dockLayer.menuOpen)
                dockLayer.appMenu.open = false;
            else
                exitDockMode(true);
            return;
        }
        // The keyboard's clip strip first: Back brings the keys back.
        if (ime.clipsOpen && !locked) {
            ime.closeClips();
            return;
        }
        if (locked) {
            // The back gesture (or Esc) on the passcode panel cancels it,
            // and what was typed toward it (type to unlock) goes.
            if (lockScreen.unlockPanel.shown)
                lockScreen.unlockPanel.entryCanceled();
            else
                lockScreen.cancelTyping();
            return;
        }
        // The assistant's view closes (its "Connect model" sheet first).
        if (assistantView.open) {
            if (assistantView.connecting !== null)
                assistantView.connecting = null;
            else
                closeAssistant();
            return;
        }
        // The share sheet over the launcher gets it (it goes back inside
        // the sheet, or closes it).
        if (shareHost.windowKey !== "") {
            source.back(shareHost.windowKey);
            return;
        }
        // The launcher's app dialog first: Back (or Esc) cancels it.
        if (deleteDialog.appId !== "") {
            _setKeyButton(null);
            deleteDialog.appId = "";
        } else if (iconMenu.open)
            iconMenu.open = false;
        else if (iconDrag.held)
            iconDrag.cancel();
        else if (notes.dashboardOpen)
            notes.dashboardOpen = false;
        else if (siteMenu.open)
            siteMenu.open = false;
        else if (systemMenu.open)
            systemMenu.open = false;
        else if (justType.open) {
            // The original's page gets it (its app menu closes first).
            if (justType.surface && source && typeof source.justTypeBack === "function")
                source.justTypeBack();
            else
                justType.open = false;
        } else if (launcher.open && launcher.closeOverlay()) {
            // The launcher's tab name dialog, open group or "+" went first.
        } else if (launcher.open)
            launcher.open = false;
        else if (cards.maximized) {
            // A modal card up: Back is its page's. The focused window is
            // the modal child (CardWindowManager::activeWindow,
            // CardWindowManager.cpp:2970-2982), which the key goes to.
            var uid = cards.activeUid;
            _backUid = uid;
            _backMoves = _cardMoves;
            if (!source.back(uid))
                _backUnhandled(uid);
        }
    }
    // The app did not take Back (nothing left to go back to): its card
    // minimizes to card view (SystemUiController::slotKeyEventRejected,
    // SystemUiController.cpp:941-954). Only if it is still the card in front.
    // A modal card that did not take it goes, faded, as for the minimize
    // gesture (minimizeActiveWindow with m_addingModalWindow,
    // CardWindowManager.cpp:1151-1164).
    // In First Use, as for the swipe up, only to switch to an app it opened:
    // its own card stays (LunaSysMgr's minimal UI had no card view).
    function _backUnhandled(uid) {
        if (firstUse && cards.count < 2)
            return;
        if (cards.maximized && !cards.minimizing && cards.activeUid === uid && !launcher.open && !justType.open)
            cards.minimize();
    }
    // A page's answer comes later (backUnhandled): it counts only for the
    // last Back, and only if the cards have not moved since (the user
    // switched away and back, maximized or minimized a card): the user has
    // gone on, and a late answer must not pull the card from under them.
    property int _cardMoves: 0
    property string _backUid: ""
    property int _backMoves: -1
    function _lateBackUnhandled(uid) {
        if (uid === _backUid && _backMoves === _cardMoves)
            _backUnhandled(uid);
        _backUid = "";
    }

    // The forward swipe (left to right; Key_CoreNavi_Menu, or Next turned
    // into Menu while advanced gestures are off): on its release it closes
    // the dashboard and the menus, and is eaten while they or the launcher
    // are up (SystemUiController::handleKeyEvent, SystemUiController.cpp:
    // 306-337, 410-422). Otherwise it goes to the app; webOS apps had no
    // forward of their own (Enyo 1.0 has none, and the key it reached Mojo
    // as is not recorded), so a site or web app goes forward in its history,
    // as Back goes back.
    function gestureForward() {
        // Dock mode: it closes the dashboard and the menus (Key_CoreNavi_Menu).
        if (dockMode) {
            notes.dashboardOpen = false;
            systemMenu.open = false;
            dockLayer.appMenu.open = false;
            return;
        }
        if (locked || emergencyShown)
            return;
        if (notes.dashboardOpen || siteMenu.open || systemMenu.open) {
            notes.dashboardOpen = false;
            siteMenu.open = false;
            systemMenu.open = false;
            return;
        }
        if (justType.open || launcher.open || !cards.maximized || !source)
            return;
        if (typeof source.siteState !== "function")
            return;
        var st = source.siteState(cards.currentUid);
        if (st && st.canGoForward)
            source.siteAction(cards.currentUid, "forward");
    }

    // Advanced gestures' long swipes (Key_CoreNavi_Previous / Next): on
    // the release they close the dashboard and the menus and, unless the
    // launcher is up, show the app beside this one, maximized if this one
    // was (SystemUiController.cpp:394-408; MaximizeState / MinimizeState::
    // changeCardWindow, CardWindowManagerStates.cpp:173-179, 443-449: Next,
    // rightward, is the card to the left). toRight: the card to the right.
    function gestureSwitchApp(toRight) {
        if (locked || emergencyShown)
            return;
        notes.dashboardOpen = false;
        siteMenu.open = false;
        systemMenu.open = false;
        if (launcher.open || justType.open)
            return;
        cards.switchApp(toRight);
    }

    // A tap on the gesture area: what is open over the cards closes first,
    // as for the Home key (Key_CoreNavi_Home, SystemUiController.cpp:528-571:
    // the dashboard, the menu, the launcher, then Universal Search, Just
    // Type, hides), and as the swipe up does; only then does it toggle
    // between the app and card view (so a tap in Just Type closes it, rather
    // than maximizing the card behind it).
    function gestureTap() {
        if (locked || biometricSheet.shown || emergencyShown || (firstUse && cards.count < 2))
            return;
        if (notes.dashboardOpen)
            notes.dashboardOpen = false;
        else if (systemMenu.open)
            systemMenu.open = false;
        else if (launcher.open)
            launcher.open = false;
        else if (justType.open)
            justType.open = false;
        else if (cards.maximizeProgress > 0)
            cards.minimize();
        else if (cards.count > 0)
            cards.maximize();
    }

    // Apps opening a second window (e.g. compose) ask for it to be shown.
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onCardFocusRequested(uid) { Qt.callLater(cards.focusLaunched, uid); }
        // An app the card in front launched as a modal window (launchModalApp).
        function onModalCardRequested(uid) { Qt.callLater(cards.addModal, uid); }
        // Back in an app another opened ({returnToCaller}): its caller's card
        // comes back to the front; the app stays open behind it.
        function onCardReturnRequested(uid, fromUid) { Qt.callLater(cards.returnTo, uid, fromUid); }
        function onCardCloseRequested(uid) { cards.close(uid, true); }
        function onBackUnhandled(uid) { shell._lateBackUnhandled(uid); }
        function onJustTypeDismissed() { justType.open = false; }
        function onBannerRequested(appId, text, icon, params, soundClass, soundFile, soundDuration, bannerId) {
            var a = null;
            for (var i = 0; shell.source.apps && i < shell.source.apps.count; ++i)
                if (shell.source.apps.get(i).appId === appId)
                    a = shell.source.apps.get(i);
            // BannerMessageHandler::aboutToShowBanner: its sound as it shows
            // (after the ones queued before it).
            notes.showBanner(text, icon, a ? a.color : "#666666", a ? a.glyph : "", appId, params || "", bannerId || "",
                             function () { sounds.notification(appId, soundClass || "", soundFile || "", soundDuration || 0, false); });
            shell._noteUnseen(appId, soundClass || "", soundFile || "", soundDuration || 0);
        }
        function onBannerRemoved(appId, bannerId) { notes.removeBanner(appId, bannerId); }
        function onBannersCleared(appId) { notes.clearBanners(appId); }
        // PalmSystem.playSoundNotification, or a notification with a sound.
        function onSoundRequested(appId, soundClass, soundFile, duration) {
            sounds.notification(appId, soundClass, soundFile, duration, false);
            shell._noteUnseen(appId, soundClass, soundFile, duration);
        }
    }

    // ---- Repeat until seen (docs/M6-PLAN.md F4) ------------------------------------------
    // Settings > Sounds & Ringtones > Repeat alerts (the community's
    // Notification Repeat patches for Messaging, Email, Phone and Calendar,
    // lclarkjr): an app's notification sounds again every so many minutes
    // (2 by default) while it has a notification nobody has looked at. Seen:
    // the dashboard opened, the app's card in front, or its notifications
    // gone. Not ringtones or alarms, which have their own popup alerts.
    readonly property var notificationRepeat: system && system.notificationRepeat ? system.notificationRepeat : ({})
    readonly property int notificationRepeatInterval: Math.max(100, Math.round((notificationRepeat.minutes || 2) * 60000))
    function repeatsFor(appId) {
        var r = notificationRepeat;
        return !!r.enabled && !(r.apps && r.apps[appId] === false);
    }
    // appId -> the sound it came with.
    property var _unseen: ({})
    // How often a repeat sounded, for the tests.
    property int notificationRepeats: 0
    function _noteUnseen(appId, soundClass, soundFile, duration) {
        if (!appId || !repeatsFor(appId) || soundClass === "ringtones" || soundClass === "alarm" || soundClass === "none")
            return;
        if (notes.dashboardOpen || (cards.maximized && _appOf(cards.currentUid) === appId))
            return;
        var u = Object.assign({}, _unseen);
        u[appId] = { soundClass: soundClass, soundFile: soundFile, duration: duration };
        _unseen = u;
    }
    function markNotificationsSeen(appId) {
        if (appId === undefined) {
            _unseen = {};
            return;
        }
        if (!_unseen[appId])
            return;
        var u = Object.assign({}, _unseen);
        delete u[appId];
        _unseen = u;
    }
    function _appOf(uid) {
        for (var i = 0; source && source.cards && i < source.cards.count; ++i)
            if (source.cards.get(i).uid === uid)
                return source.cards.get(i).appId;
        return "";
    }
    function _hasNotification(appId) {
        for (var i = 0; notes.model && i < notes.model.count; ++i)
            if (notes.model.get(i).appId === appId && !notes.model.get(i).ongoing)
                return true;
        return false;
    }
    Timer {
        id: repeatTimer
        interval: shell.notificationRepeatInterval
        repeat: true
        running: Object.keys(shell._unseen).length > 0
        onTriggered: {
            var u = Object.assign({}, shell._unseen), any = false;
            for (var appId in u) {
                if (!shell.repeatsFor(appId) || !shell._hasNotification(appId)) {
                    delete u[appId];
                    continue;
                }
                var s = u[appId];
                shell.sounds.notification(appId, s.soundClass, s.soundFile, s.duration, false);
                any = true;
            }
            shell._unseen = u;
            if (any) {
                shell.notificationRepeats++;
                // The screen lights as for a new notification (DisplayManager::alert).
                backlight.alert(false);
            }
        }
    }
    Connections {
        target: notes
        function onDashboardOpenChanged() { if (notes.dashboardOpen) shell.markNotificationsSeen(); }
    }
    Connections {
        target: cards
        function onCurrentUidChanged() { shell._cardMoves++; }
        function onCardMinimized(uid) { shell._cardMoves++; }
        function onCardMaximized(uid) {
            shell._cardMoves++;
            // A card about to maximize, whoever asked (an app or a service
            // launching one, a window it opened): the launcher, Just Type
            // and the dashboard give way, and dock mode ends, so the card is
            // not left hidden under them
            // (SystemUiController::setCardWindowAboutToMaximize,
            // SystemUiController.cpp:692-708).
            if (shell.dockMode)
                shell.exitDockMode(true);
            launcher.open = false;
            justType.open = false;
            notes.dashboardOpen = false;
            shell.markNotificationsSeen(shell._appOf(uid));
        }
    }

    // ---- System sounds -----------------------------------------------------------------
    // What plays for banners, popup alerts, the keyboard, closing a card and
    // the battery (SystemSounds.qml, SoundPolicy.js).
    readonly property SystemSounds sounds: SystemSounds {
        source: shell.source
        system: shell.system
        playBootSound: shell.bootSound
    }
    // WindowServer's boot and shutdown sounds (phoenix-sim turns them on
    // when interactive).
    property bool bootSound: false

    // The popup alert in front is the active one (AlertWindow::activate):
    // it sounds, and stops when it leaves the front or closes.
    property string _soundingAlert: ""
    function _updateAlertSound() {
        var key = notes.alertKey;
        if (key === _soundingAlert)
            return;
        var old = _soundingAlert;
        _soundingAlert = key;
        if (old !== "") {
            var open = false;
            for (var i = 0; notes.alerts && i < notes.alerts.count; ++i)
                if (notes.alerts.get(i).key === old)
                    open = true;
            if (open)
                sounds.alertDeactivated(old);
            else
                sounds.alertClosed(old);
        }
        if (key !== "") {
            var a = notes.alerts.get(0);
            sounds.alertActivated(key, a.appId, a.sound || "", a.soundClass || "");
        }
    }
    Connections {
        target: notes
        function onAlertKeyChanged() { Qt.callLater(shell._updateAlertSound); }
    }

    // An overlay that takes the keys while it is open (the system menu):
    // the item that had the keyboard gets it back when it closes.
    property Item _focusBeforeOverlay: null
    function _overlayFocus(opened) {
        if (opened) {
            if (Window.activeFocusItem !== shell)
                _focusBeforeOverlay = Window.activeFocusItem;
            shell.forceActiveFocus();
        } else if (_focusBeforeOverlay) {
            var f = _focusBeforeOverlay;
            _focusBeforeOverlay = null;
            if (Window.activeFocusItem === shell && f.visible)
                f.forceActiveFocus();
        }
    }

    Connections {
        target: notes
        function onDashboardOpenChanged() { shell._overlayFocus(notes.dashboardOpen); }
    }

    // The shell's own dialogs with the keyboard (GAPS V8 (3)): the
    // launcher's app dialog, and the popup alerts the shell draws (Too Many
    // Cards, USB Drive failed). Tab / Shift+Tab and the arrows move a ring
    // over the buttons, starting on the first (Cancel, where there is
    // one); Enter or Space presses it; Esc cancels (or, with one button,
    // presses it).
    property Item _keyButton: null
    function _setKeyButton(b) {
        if (_keyButton)
            _keyButton.keyFocused = false;
        _keyButton = b;
        if (b)
            b.keyFocused = true;
    }
    function _keyButtons(root) {
        var out = [];
        (function walk(o) {
            for (var i = 0; i < o.children.length; ++i) {
                var c = o.children[i];
                if (c.keyFocused !== undefined && c.caption !== undefined && c.visible && c.active)
                    out.push(c);
                else if (c.visible)
                    walk(c);
            }
        })(root);
        out.sort(function (a, b) { var p = a.mapToItem(shell, 0, 0), q = b.mapToItem(shell, 0, 0); return p.y - q.y || p.x - q.x; });
        return out;
    }
    function _dialogKey(event) {
        // A popup alert's keys, but not Just Type's (alertKeys): the shell
        // holds what is typed while Just Type's page takes its first letter.
        var host = deleteDialog.appId !== "" ? deleteDialog
            : notes.alertShown && notes.alertKey !== "" && !justType.open && source && source.windowFor ? source.windowFor(notes.alertKey) : null;
        if (!host) {
            _setKeyButton(null);
            return false;
        }
        var buttons = _keyButtons(host);
        var k = event.key;
        // A popup alert that is a page (luna-systemui's, an app's
        // createPopupAlert): its buttons are its own; the runtime rings and
        // presses them (keyNav), the same keys as here. Esc stays Back.
        if (!buttons.length && host !== deleteDialog && typeof host.runScript === "function") {
            var nav = k === Qt.Key_Tab || k === Qt.Key_Down || k === Qt.Key_Right ? "next"
                    : k === Qt.Key_Backtab || k === Qt.Key_Up || k === Qt.Key_Left ? "previous"
                    : k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space ? "press" : "";
            if (nav === "")
                return false;
            host.runScript("window.__phoenixRuntime && __phoenixRuntime.keyNav && __phoenixRuntime.keyNav(\"" + nav + "\", \"buttons\")");
            return true;
        }
        if (!buttons.length)
            return false;
        var i = buttons.indexOf(_keyButton);
        if (k === Qt.Key_Tab || k === Qt.Key_Backtab || k === Qt.Key_Down || k === Qt.Key_Up || k === Qt.Key_Left || k === Qt.Key_Right) {
            var back = k === Qt.Key_Backtab || k === Qt.Key_Up || k === Qt.Key_Left;
            i = i < 0 ? 0 : (i + (back ? -1 : 1) + buttons.length) % buttons.length;
            _setKeyButton(buttons[i]);
            return true;
        }
        if (k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space) {
            var b = i >= 0 ? buttons[i] : buttons[0];
            _setKeyButton(null);
            b.action();
            return true;
        }
        if (k === Qt.Key_Escape) {
            _setKeyButton(null);
            if (host === deleteDialog)
                deleteDialog.appId = "";
            else if (buttons.length === 1)
                buttons[0].action();
            return true;
        }
        return false;
    }

    // Esc puts an icon picked up by the menu's Move back.
    function _iconDragKey(event) {
        if (!iconDrag.held || event.key !== Qt.Key_Escape)
            return false;
        iconDrag.cancel();
        return true;
    }

    // Desktop / hardware keyboard shortcuts.
    Keys.onPressed: (event) => {
        // The system menu's and the launcher's own keys (GAPS V8 (3)).
        if (systemMenu.handleKey(event) || (!locked && (_dialogKey(event) || iconMenu.handleKey(event) || _iconDragKey(event) || siteMenu.handleKey(event) || launcher.handleKey(event) || notes.handleKey(event)))) {
            event.accepted = true;
            return;
        }
        // Typed on the lock screen: with a PIN or password set, it opens
        // the panel with the key in it (type to unlock, LockScreen.typeKey).
        // Every other key the lock screen eats (LockWindow.cpp:1713-1718).
        if (locked && !dockMode) {
            lockScreen.typeKey(event);
            event.accepted = true;
            return;
        }
        // Typed while Just Type's page is still taking its first letter.
        if (justType.open && event.text.length === 1 && !(event.modifiers & (Qt.ControlModifier | Qt.MetaModifier))
                && justType.typeAhead(event.text)) {
            event.accepted = true;
            return;
        }
        // The dock with the keyboard (GAPS V8 (3)): Down from card view
        // puts a ring on it; Left / Right move along it, Enter launches
        // (the last slot opens the launcher), Up goes back to the cards.
        if (!locked && quickLaunch.keySlot >= 0) {
            var slots = quickLaunch.pinned.length + 1;
            if (!quickLaunch.visible || cards.maximizeProgress > 0 || justType.open || event.key === Qt.Key_Up) {
                quickLaunch.keySlot = -1;
                if (event.key === Qt.Key_Up) {
                    event.accepted = true;
                    return;
                }
            } else if (event.key === Qt.Key_Left || event.key === Qt.Key_Right) {
                quickLaunch.keySlot = Math.max(0, Math.min(slots - 1, quickLaunch.keySlot + (event.key === Qt.Key_Left ? -1 : 1)));
                event.accepted = true;
                return;
            } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) {
                var slot = quickLaunch.keySlot;
                quickLaunch.keySlot = -1;
                quickLaunch.activateSlot(slot);
                event.accepted = true;
                return;
            }
        }
        if (!locked && event.key === Qt.Key_Down && cards.maximizeProgress === 0 && !launcher.open && !justType.open
                && quickLaunch.visible && quickLaunch.keySlot < 0) {
            quickLaunch.keySlot = 0;
            event.accepted = true;
            return;
        }
        // Card view keys (CardWindowManager.cpp:1189-1212).
        if (!locked && cards.maximizeProgress === 0 && !launcher.open && !justType.open) {
            if (event.key === Qt.Key_Left || event.key === Qt.Key_Right) {
                cards.slideTo(cards.currentGroup + (event.key === Qt.Key_Left ? -1 : 1));
                event.accepted = true;
                return;
            }
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && cards.count > 0) {
                cards.maximize();
                event.accepted = true;
                return;
            }
            if (event.key === Qt.Key_Backspace && (event.modifiers & Qt.ControlModifier) && cards.count > 0) {
                cards.close(cards.currentUid);
                event.accepted = true;
                return;
            }
        }
        // A keyboard built into the device, as the Pre's: Shift or Orange
        // pressed in card view or the launcher opens Just Type at once, and
        // holds (or latches) for the key that follows, so Orange and a
        // key's digit dials or searches a number (OverlayWindowManager.cpp:
        // 981-985: Key_Shift and Key_Alt, the Pre's Orange, opened it too).
        if (deviceKeyboard.builtIn && !locked && !firstUse && !cards.maximized && !justType.open && !event.isAutoRepeat
                && (event.key === Qt.Key_Shift || (deviceKeyboard.orangeKey !== "" && event.key === _modifierKey(deviceKeyboard.orangeKey)))) {
            startJustType("");
            return;
        }
        if (!locked && !firstUse && !cards.maximized && !justType.open && event.text.length === 1
                   && event.text.trim() !== "" && !(event.modifiers & (Qt.ControlModifier | Qt.MetaModifier))) {
            // Just Type: typing in card view starts a search (not a
            // shortcut: Super, the card-view key, held with a letter is a
            // modifier).
            startJustType(event.text);
            event.accepted = true;
        }
    }

    // The system's keys, whatever has the keyboard focus (an app's web
    // view takes every key it is given): Home and Power act on release, as
    // the original, and together are a screen capture; Print Screen, F9 (the
    // simulator, for keyboards without Home) and Ctrl+Alt+P (the phones'
    // Orange+Sym+P, WindowServer.cpp:687-697) capture at once. On a Mac,
    // Qt's Ctrl is Command and Meta is Control: both Command+Option+P and
    // Control+Option+P capture.
    // A popup alert in front takes the navigation keys, whatever had the
    // focus (the app's page under it takes every key): Tab and the arrows
    // ring its buttons, Enter or Space presses one (_dialogKey; GAPS V8 (3)).
    // Not while Just Type is open: every key typed then is its search's
    // (Space a space, Enter its top result, the arrows its cursor), as the
    // original passed the keys it did not use on to the page
    // (SystemUiController::handleKeyEvent, SystemUiController.cpp:353-365).
    // Typing in card view starts it, and the first time in card view the
    // "Dismissing Cards" tutorial is up: the first space typed pressed its
    // OK instead ("how do" came out "howdo").
    // Nor while a field has the keyboard (a text field of the shell's or a
    // page's editable element, imeClient; on a device, where the shell
    // does not hear of an app's field, while the platform's keyboard is
    // up for one): what is typed is the field's,
    // as the original's focused window kept every key (popup alerts never
    // took the keyboard focus; SystemUiController::handleKeyEvent,
    // SystemUiController.cpp:353-365, gave the keys it did not use to the
    // active window). A popup alert up as an app's field was typed into
    // took its first space as its button, and went.
    readonly property bool _alertTakesKeys: notes.alertShown && !shell.locked && !justType.open && !biometricSheet.shown
                                           && imeClient === null && platformKeyboardHeight <= 0
    SystemKeys {
        id: alertKeys
        enabled: shell._alertTakesKeys
        keys: [Qt.Key_Tab, Qt.Key_Backtab, Qt.Key_Up, Qt.Key_Down, Qt.Key_Left, Qt.Key_Right,
               Qt.Key_Return, Qt.Key_Enter, Qt.Key_Space]
        onPressed: (key, autoRepeat) => shell._dialogKey({ key: key })
    }

    SystemKeys {
        id: systemKeys
        // Also the simulator's gestures and demo keys (sim/main.cpp): Esc
        // (or Back) the back gesture, F1 the up gesture, F2 a notification.
        keys: [Qt.Key_Home, Qt.Key_F3, Qt.Key_PowerOff, Qt.Key_Print, Qt.Key_F9,
               Qt.Key_VolumeUp, Qt.Key_VolumeDown, Qt.Key_F10, Qt.Key_F11,
               Qt.Key_Escape, Qt.Key_Back, Qt.Key_F1, Qt.Key_F2,
               // A Bluetooth keyboard's (the TouchPad keyboard's): Search
               // opens or closes Just Type (SystemUiController.cpp:607-618).
               Qt.Key_Search]
        // Its card-view key, Super (Qt's Meta on Linux), is the swipe up
        // (Key_Super_L, :338-343) when pressed on its own; with another key
        // it is a modifier. On a Mac Meta is Control: not there.
        soloKeys: Qt.platform.os === "osx" ? [Qt.Key_Super_L, Qt.Key_Super_R]
                                           : [Qt.Key_Super_L, Qt.Key_Super_R, Qt.Key_Meta]
        onTapped: (key) => {
            if (!backlight.on)
                return;
            backlight.activity();
            shell.gestureUp();
        }
        // The screen capture's two, then the shortcut scheme's
        // (KeyboardShortcuts.js; Settings > Text Assist > Hardware keyboard).
        readonly property var captureChords: [{ key: Qt.Key_P, modifiers: Qt.ControlModifier | Qt.AltModifier },
                                              { key: Qt.Key_P, modifiers: Qt.MetaModifier | Qt.AltModifier }]
        // Not a chord of the Orange key alone, on a keyboard whose Orange is
        // a modifier (the Clicks Communicator's 123 key is Alt): Orange
        // held with a key types that key's Orange character, as the Pre's
        // did (Orange+N is ",", not Alt+N's notifications).
        readonly property var shortcuts: {
            var orange = shell.deviceKeyboard.builtIn ? shell._modifierMask(shell.deviceKeyboard.orangeKey) : 0;
            return KeyboardShortcuts.scheme(shell.keyboardShortcuts).filter(function (s) {
                return !orange || s.modifiers !== orange;
            });
        }
        // With the gesture area held (the meta key), C, X, V and A are the
        // Edit commands (MetaKeyManager::handleEvent).
        readonly property var metaChords: [{ key: Qt.Key_C, modifiers: 0, action: "copy" },
                                           { key: Qt.Key_X, modifiers: 0, action: "cut" },
                                           { key: Qt.Key_V, modifiers: 0, action: "paste" },
                                           { key: Qt.Key_A, modifiers: 0, action: "selectAll" }]
        chords: captureChords.concat(shortcuts.map(function (s) { return { key: s.key, modifiers: s.modifiers }; }))
                             .concat(gesture.metaHeld ? metaChords.map(function (c) { return { key: c.key, modifiers: c.modifiers }; }) : [])
        // Held on its own, the scheme's modifier lists them (ShortcutSheet).
        watchKeys: [KeyboardShortcuts.sheetKey(shell.keyboardShortcuts)]
        passChords: shell.systemKeyPassChords
        onHolding: (key, down) => {
            if (down && !shell.locked && !shell.firstUse && backlight.on)
                sheetDelay.restart();
            else {
                sheetDelay.stop();
                shortcutSheet.shown = false;
            }
        }
        onPressed: (key, autoRepeat) => {
            if (!autoRepeat)
                devices.hardwareKey(key, true);
            // Power with a volume key: the Full Erase and USB drive chords
            // (SystemScreens.systemKey); their keys do nothing else.
            if (autoRepeat ? systemScreens.comboDown && systemScreens.isChordKey(key)
                           : systemScreens.systemKey(key, true)) {
                // A chord, not the power menu (DisplayManager stops m_power
                // for Power with another key).
                powerHold.stop();
                return;
            }
            // A system screen (USB drive mode, Full Erase...) takes the
            // keys, but for Power and the volume.
            if (systemScreens.blocksInput && (key === Qt.Key_Home || key === Qt.Key_Escape || key === Qt.Key_Back
                                              || key === Qt.Key_F1 || key === Qt.Key_F2 || key === Qt.Key_Search
                                              || key === Qt.Key_Print || key === Qt.Key_F9))
                return;
            // The volume keys repeat while held (the simulator's F10, F11).
            if (key === Qt.Key_VolumeUp || key === Qt.Key_VolumeDown || key === Qt.Key_F10 || key === Qt.Key_F11) {
                backlight.activity();
                shell.volumeKey(key === Qt.Key_VolumeUp || key === Qt.Key_F11);
                return;
            }
            if (autoRepeat)
                return;
            // The screen is off: only Power and Home do anything.
            if (!backlight.on && key !== Qt.Key_Home && !shell._isPowerKey(key))
                return;
            backlight.activity();
            if (key === Qt.Key_Print || key === Qt.Key_F9)
                shell.takeScreenshot();
            else if (key === Qt.Key_Escape || key === Qt.Key_Back)
                shell.gestureBack();
            else if (key === Qt.Key_F1)
                shell.gestureUp();
            else if (key === Qt.Key_Search)
                shell.searchKey();
            else if (key === Qt.Key_F2) {
                if (shell.source)
                    shell.source.notify("org.webosphoenix.messaging", "Palm Pre", "It's good to be back.");
            } else
                shell._buttonDown(key === Qt.Key_Home);
        }
        onReleased: (key, autoRepeat) => {
            if (autoRepeat)
                return;
            devices.hardwareKey(key, false);
            if (systemScreens.systemKey(key, false)) {
                // A chord's key: let go of, and nothing else.
                if (key === Qt.Key_Home)
                    shell._homeDown = false;
                else if (shell._isPowerKey(key))
                    shell._powerDown = false;
                return;
            }
            if (systemScreens.blocksInput && key === Qt.Key_Home) {
                shell._homeDown = false;
                return;
            }
            if (key === Qt.Key_Home || shell._isPowerKey(key))
                shell._buttonUp(key === Qt.Key_Home);
        }
        onChord: (index) => {
            // (Off, a chord's keys reach here only because they type toward
            // the lock screen's passcode, UserActivity's passKeys: as Print
            // Screen, the capture chord captures nothing then.)
            if (index < captureChords.length) {
                if (backlight.on)
                    shell.takeScreenshot();
            } else if (index >= captureChords.length + shortcuts.length) {
                if (backlight.on)
                    shell.metaEdit(metaChords[index - captureChords.length - shortcuts.length].action);
            } else if (backlight.on) {
                backlight.activity();
                shell.shortcut(shortcuts[index - captureChords.length].action);
            }
        }
    }

    // A keyboard's key on the lock screen (type to unlock; the owner, 14 and
    // 15 October 2026: "Two keyboard presses when asleep or locked should
    // wake and allow immediate pin entering with the keyboard"): as the
    // original's DisplayManager took a key down from an external keyboard
    // with the screen off, dimmed or locked (DisplayManager::handleEvent,
    // DisplayManager.cpp:3352-3378: user activity from external input), the
    // screen comes on and the lock screen opens the passcode's entry
    // (LockScreen.keyboardActivity). Watched at the window, before the
    // keyboard focus, as DisplayManager saw every key: whatever holds the
    // focus (an app's page under the lock screen, or nothing, the screen's
    // window not focused), the key still wakes the screen and opens the
    // entry; what it types goes on to the focus (LockScreen.typeKey).
    // Created after the system keys and UserActivity: its filter runs
    // before theirs (the screen is on before UserActivity sees the key).
    // Not in dock mode, First Use, or under the emergency window or the
    // Assistant (whose own fields take the keys).
    SystemKeys {
        id: lockKeys
        enabled: shell.locked && !shell.dockMode && !shell.firstUse && !shell.emergencyShown && !assistantView.open
        // (Emptied when off: a key held as it turns off is let go of.)
        watchKeys: enabled ? lockScreen.keyboardKeys : []
        onHolding: (key, down) => {
            if (!down)
                return;
            if (!backlight.on || backlight.dimmed)
                backlight.turnOn();
            lockScreen.keyboardActivity();
        }
    }

    // ---- Keyboard accessibility (GAPS V8 (4)) ------------------------------------
    // Settings > Accessibility > Keyboard: sticky, slow and bounce keys and
    // the key repeat, on the hardware keyboard's keys before SystemKeys
    // and the apps see them (created after SystemKeys, so its filter runs
    // first). Not over the lock screen's latches: locking drops them.
    readonly property KeyboardAccess keyboardAccess: KeyboardAccess {
        readonly property var prefs: shell.system && shell.system.keyboardAccess ? shell.system.keyboardAccess : ({})
        stickyKeys: !!prefs.stickyKeys
        slowKeys: (prefs.slowKeys || 0) > 0
        slowKeysDelay: prefs.slowKeys || 300
        bounceKeys: (prefs.bounceKeys || 0) > 0
        bounceKeysDelay: prefs.bounceKeys || 300
        customRepeat: !!prefs.customRepeat
        repeatDelay: prefs.repeatDelay !== undefined ? prefs.repeatDelay : 500
        repeatInterval: prefs.repeatInterval || 50
        // Settings > Text Assist > Hardware Keyboard (GAPS V8 (5)): its
        // layout and the modifier keys remapped.
        readonly property var hw: shell.system && shell.system.hardwareKeyboardPrefs ? shell.system.hardwareKeyboardPrefs : ({})
        layout: hw.layout || "auto"
        keyRemap: hw.remap || ({})
        onKeyboardKeyPressed: shell.keyboardKey()
        // A keyboard built into the device, as the Pre's (device.json
        // hardwareKeyboard): Shift and Orange latch for the next key and
        // lock pressed twice; Orange types the keys' alternates; Sym alone
        // shows the symbols (symbolKey).
        // Shift latches on every built-in keyboard, Orange where there is
        // one: each its own key, as luna-sysmgr kept them
        // (WindowServer.cpp:937-950, sShiftDown and aAltDown apart). A
        // keyboard with no Orange key known (the Minimal Phone 2's) still
        // latches Shift: one-handed, a key is never held with another.
        latchingModifiers: shell.deviceKeyboard.builtIn
            ? (Qt.ShiftModifier | shell._modifierMask(shell.deviceKeyboard.orangeKey)) : 0
        alternates: shell.deviceKeyboard.alternates
        symKey: shell._modifierKey(shell.deviceKeyboard.symKey)
        onSymKeyTapped: shell.symbolKey()
        // A swipe across the keys never types (KeySurface).
        suppressTyping: keySurface.suppressKeys
        // The system's buttons, never dropped (SystemKeys' list: the
        // simulator's F-keys and Escape beside the device's own).
        passKeys: systemKeys.keys
    }
    // The keyboard built into the device, from its device.json
    // hardwareKeyboard (DeviceConfig; a test sets its own).
    property var deviceKeyboard: ({
        builtIn: DeviceConfig.builtInKeyboard,
        orangeKey: DeviceConfig.orangeKey,
        symKey: DeviceConfig.symKey,
        alternates: DeviceConfig.keyboardAlternates
    })
    // The modifiers held down on the keyboard now (not latched or locked):
    // those reached the app with the keyboard's own keys.
    function _physicalModifiers() {
        var a = keyboardAccess;
        return a.heldModifiers & ~(a.latchedModifiers | a.lockedModifiers);
    }
    function _modifierMask(name) {
        return ({ shift: Qt.ShiftModifier, control: Qt.ControlModifier, alt: Qt.AltModifier, meta: Qt.MetaModifier })[name] || 0;
    }
    function _modifierKey(name) {
        return ({ shift: Qt.Key_Shift, control: Qt.Key_Control, alt: Qt.Key_Alt, meta: Qt.Key_Meta })[name] || 0;
    }
    // The Sym key on its own: in a text field, the virtual keyboard on its
    // symbol page (the Pre's Sym opened WebKit's symbol picker over the
    // field: cKey_SymbolPicker, PreKeymap.h:42); a key typed on the
    // keyboard puts it away again, as any asked-for keyboard (V8 (1)).
    function symbolKey() {
        if (!imeClient || locked)
            return;
        if (!_imeOpened)
            showVirtualKeyboard();
        Qt.callLater(function () { ime.showSymbols(); });
    }

    // ---- The key surface (docs/CLICKS-COMMUNICATOR.md, 1) --------------------------
    // A touch-sensitive keyboard's swipes (KeySurface): in card view they
    // move between the cards through card view's own trackpad handling, in
    // a text field sideways they move the cursor, else they scroll what
    // has the focus: the maximized app's page or Just Type's (its window's
    // item: source.scrollTarget, else inputTarget), or the shell's own
    // surface under the middle of the screen (the launcher), as a
    // trackpad's swipe would, so each surface scrolls as it does for one.
    readonly property alias keySurface: keySurface
    KeySurface {
        id: keySurface
        mode: shell.locked || shell.firstUse || shell.emergencyShown ? "none"
            : (!cards.maximized && cards.maximizeProgress === 0 && !launcher.open && !justType.open) ? "cards"
            : shell.imeClient || shell._appFieldFocused ? "text" : "scroll"
        shift: (shell.keyboardAccess.heldModifiers & Qt.ShiftModifier) !== 0
        keyHeld: shell.keyboardAccess.keysDown > 0
        screenPixelsPerMm: shell.effectiveDensity * 180 / 25.4
        notchMm: DeviceConfig.keySurface.notchMm > 0 ? DeviceConfig.keySurface.notchMm : 2
        onScrolled: (dx, dy, phase) => shell._keySurfaceScroll(dx, dy, phase)
        onCursorStepped: (direction, select) => {
            var key = direction < 0 ? Qt.Key_Left : Qt.Key_Right;
            var mods = select ? Qt.ShiftModifier : Qt.NoModifier;
            var t = shell._imeTarget();
            if (t)
                KeyInjector.sendImeKey(t, key, mods);
            else if (shell._appFieldFocused && typeof shell.source.sendInputKey === "function")
                shell.source.sendInputKey(shell._webInput.uid, key, mods, shell._physicalModifiers());
        }
        onCardSwiped: (dx, time) => {
            var w = cards.trackpadSwipe;
            // Phased, so a pause between two moves does not end it: the
            // finger lifting does (cardSwipeEnded).
            w.phased = true;
            w.swipe(cards.width / 2, cards.height / 2, dx, 0, time);
        }
        onCardSwipeEnded: cards.trackpadSwipe.finish()
    }
    Connections {
        target: shell.keyboardAccess
        function onHardwareKeyPressed(key) { keySurface.keyPressed(); }
    }
    // The device's surface itself (device.json keySurface; none in the
    // simulator, whose keyboard drawing feeds keySurface directly).
    readonly property alias keySurfaceInput: keySurfaceInput
    KeySurfaceInput {
        id: keySurfaceInput
        config: DeviceConfig.keySurface
        Component.onCompleted: open()
        // Each report at its own time (input_event's), not when it is
        // handled: reports read together (readEvents drains a backlog while
        // the GUI thread was busy) keep their spacing, so a swipe's speed,
        // and its flick, are the finger's (_keySurfaceTime).
        onTouchBegan: (x, y, time) => keySurface.touchBegin(x, y, shell._keySurfaceTime(time, true))
        onTouchMoved: (x, y, time) => keySurface.touchMove(x, y, shell._keySurfaceTime(time, false))
        onTouchEnded: (time) => keySurface.touchEnd(shell._keySurfaceTime(time, false))
        onWheelTurned: (dx, dy, time) => keySurface.wheel(dx, dy, shell._keySurfaceTime(time, !keySurface.touching))
    }
    // A report's time on the key surface's clock (its momentum, timers and
    // key guard run on now()): the evdev clock moved by an offset fixed at
    // the gesture's first report, so the reports after it keep their
    // intervals.
    property real _keySurfaceClockOffset: 0
    function _keySurfaceTime(time, starts) {
        if (starts)
            _keySurfaceClockOffset = keySurface.now() - time;
        return time + _keySurfaceClockOffset;
    }
    property point _keySurfaceRest: Qt.point(0, 0)
    function _keySurfaceTarget() {
        var uid = _focusedWindowUid;
        if (uid !== "" && source) {
            var f = typeof source.scrollTarget === "function" ? source.scrollTarget
                : typeof source.inputTarget === "function" ? source.inputTarget : null;
            var it = f ? f.call(source, uid) : null;
            if (it)
                return it;
        }
        return shell;
    }
    function _keySurfaceScroll(dx, dy, phase) {
        var t = _keySurfaceTarget();
        // Whole pixels (a wheel event's), the rest carried to the next.
        var x = _keySurfaceRest.x + dx, y = _keySurfaceRest.y + dy;
        var px = Math.round(x), py = Math.round(y);
        _keySurfaceRest = phase === Qt.ScrollEnd ? Qt.point(0, 0) : Qt.point(x - px, y - py);
        if (phase === Qt.ScrollUpdate || phase === Qt.ScrollMomentum) {
            if (px === 0 && py === 0)
                return;
        }
        // The angle delta too: a web view on Linux scrolls by it alone and
        // left a pixel-only event unscrolled (checked in phoenix-sim with
        // Memos, 29 November 2026); TrackpadSwipe goes by the pixel delta.
        KeyInjector.sendWheel(t, t.width / 2, t.height / 2, Qt.point(px, py), Qt.point(px, py), phase, false);
    }
    // The TouchPad keyboard's keyboard key: the virtual keyboard up or down
    // (SystemUiController.cpp:620-623, IMEController::setIMEActive). With a
    // field in use it comes up even with the keyboard attached (V8 (1)).
    // Down, the field keeps the focus (setIMEActive(false) hides the IME,
    // unlike the hide key, which ends the editing).
    function keyboardKey() {
        if (_imeOpened) {
            _keyboardAskedFor = false;
            _hideIMEInternal();
        } else if (imeClient) {
            showVirtualKeyboard();
        }
    }

    // ---- The volume keys ----------------------------------------------------------
    // They change the volume the system menu's slider shows, in steps of
    // 10, and the indicator shows it in the picture for what is playing
    // (audiod's scenario, from the system: a call, a ringing call, media,
    // else the ringer's). With the ringer switched off (Mute), the ringer's
    // volume is not changed: the bell, crossed out
    // (NativeAlertManager::actOnChanged). On the lock screen too
    // (LockWindow lets the volume keys through), and with the screen off
    // they change it without waking it.
    readonly property alias volumeIndicator: volumeIndicator
    function volumeKey(up) {
        var sys = shell.system;
        if (!sys || sys.volume === undefined)
            return;
        var scenario = sys.audioScenario || "system";
        if (sys.muted && (scenario === "ringtone" || scenario === "system")) {
            if (backlight.on)
                volumeIndicator.show("mute", 0);
            return;
        }
        sys.volume = Math.max(0, Math.min(100, sys.volume + (up ? 10 : -10)));
        if (backlight.on)
            volumeIndicator.show(scenario === "phone" ? "phone" : scenario === "media" ? "media" : "ringtone", sys.volume);
    }

    // ---- Home + Power: a screen capture -----------------------------------------
    // WindowServer.cpp:629-683: releasing one of the two while the other is
    // held, within 3 s of its press, takes the capture, and the other's
    // release is then eaten (no Home, no screen off). Alone, each does its
    // job on release. (The simulator's Power is F3.)
    property bool _homeDown: false
    property bool _powerDown: false
    property real _homeDownAt: 0
    property real _powerDownAt: 0
    property bool _eatHomeUp: false
    property bool _eatPowerUp: false
    function _isPowerKey(k) { return k === Qt.Key_F3 || k === Qt.Key_PowerOff; }
    function _buttonDown(home) {
        if (home) {
            _homeDown = true;
            _eatHomeUp = false;
            _homeDownAt = Date.now();
            // Home with Power held: a capture, not the power menu.
            powerHold.stop();
        } else {
            _powerDown = true;
            _eatPowerUp = false;
            _powerDownAt = Date.now();
            // Held 3 s with the screen on and unlocked (or in dock mode):
            // the power menu (DisplayManager: DISPLAY_EVENT_POWER_BUTTON_DOWN
            // starts m_power in DisplayStateOn, OnPuck, DockMode and Dim).
            if (backlight.on && !_homeDown && (!locked || dockMode))
                powerHold.restart();
        }
    }

    // ---- The power menu (docs/M6-PLAN.md F4) ------------------------------------------
    // Power held 3 s (DisplayManager m_powerKeyTimeout, DisplayManager.cpp:
    // 232) sends com.palm.display's powerKeyPressed {showDialog: true}
    // (DisplayManager::power, :3085-3099); luna-systemui answers with its
    // power menu, the PowerOffAlert popup (PowerdService.js:195-213): in
    // Phoenix, as in webOS CE 3.1.0, Airplane Mode, Luna Restart, Device
    // Restart, Shut Down and Cancel (compat overlay of PowerdAlerts.js). The
    // release that follows is eaten (m_dropPowerKey): the screen stays on.
    readonly property int powerHoldInterval: 3000
    Timer {
        id: powerHold
        interval: shell.powerHoldInterval
        onTriggered: shell.powerKeyHeld()
    }
    // Power held (also the simulator's Hold Power Button).
    function powerKeyHeld() {
        powerHold.stop();
        if (_powerDown)
            _eatPowerUp = true;
        if (locked && !dockMode)
            return false;
        backlight.activity();
        if (source && typeof source.displaySignal === "function")
            source.displaySignal("powerKeyPressed", { showDialog: true });
        return true;
    }
    function _buttonUp(home) {
        var now = Date.now();
        if (home) {
            _homeDown = false;
            if (_eatHomeUp) {
                _eatHomeUp = false;
            } else if (_powerDown && now - _homeDownAt <= 3000) {
                takeScreenshot();
                _eatPowerUp = true;
            } else {
                homeKey();
            }
        } else {
            _powerDown = false;
            powerHold.stop();
            if (_eatPowerUp) {
                _eatPowerUp = false;
            } else if (_homeDown && now - _powerDownAt <= 3000) {
                takeScreenshot();
                _eatHomeUp = true;
            } else if (devices.powerKeyBlocked) {
                // An app has it (com.palm.display powerKeyBlock).
                devices.powerKeyReleased();
            } else {
                // Power turns the screen off (and so locks), or on again to
                // the lock screen (DisplayManager: DisplayEventPowerKeyPress).
                // On the Touchstone it starts dock mode instead of turning
                // the screen off (DisplayOn / DisplayOnPuck), and on again,
                // locked, it is back in dock mode (DisplayOff on the puck).
                if (backlight.on) {
                    if (!dockMode && _exhibitionsOnPuck && enterDockMode())
                        return;
                    // Power on the lock screen: what it showed has been
                    // seen (DisplayOnLocked::leave, DisplayStates.cpp:1289-1293).
                    if (locked)
                        light.seen();
                    backlight.turnOff();
                } else {
                    backlight.turnOn();
                    if (!dockMode && _exhibitionsOnPuck && locked)
                        enterDockMode();
                }
            }
        }
    }

    // ---- Screen captures (docs/SCREENSHOTS.md SC1) ------------------------------
    // WindowServer::takeAndSaveScreenShot: the UI as it is, the "shutter"
    // feedback sound, then the flash; the window source saves the PNG
    // (the simulator: runtime.saveScreenshot, which files it under
    // /media/internal/screencaptures and posts the "Screen captured"
    // notification that opens the Screenshot app's preview), named after
    // the app in front.
    signal screenshotTaken(string name, int bytes)
    property bool _capturing: false
    function captureName() {
        if (locked)
            return qsTr("Lock Screen");
        // The card in front once it fills most of the screen: a capture
        // taken while it is still maximizing (or minimizing) shows it.
        if (cards.maximizeProgress > 0.5 && cards.currentUid !== "") {
            var c = cards.cardItem(cards.currentUid);
            if (c && c.title)
                return c.title;
        }
        return launcher.open ? qsTr("Launcher") : qsTr("Card View");
    }
    // Back in card view, or with the launcher or nothing in front, the
    // shell has the keyboard again (arrow keys, type to search): the card's
    // web view kept it otherwise.
    Connections {
        target: cards
        function onMaximizeProgressChanged() {
            if (cards.maximizeProgress === 0 && !shell.locked && !justType.open)
                shell.forceActiveFocus();
        }
    }
    property var _captureResult: null
    property int _captureCount: 0
    // The runtime's "Screen captured" notification names the file and the
    // capture (params {path, capture}): the thumbnail opens that file. A
    // tap on the thumbnail before it is saved (a big capture takes a
    // moment to encode and store; at start-up the page that stores it may
    // still be loading) opens it once it is, however long that takes,
    // rather than the newest capture saved before it.
    property string _openWhenSaved: ""
    readonly property string screenshotAppId: "org.webosphoenix.screenshot"
    Connections {
        target: shell.source && shell.source.notifications ? shell.source.notifications : null
        ignoreUnknownSignals: true
        function onRowsInserted(parent, first, last) {
            for (var i = first; i <= last; ++i) {
                var n = shell.source.notifications.get(i);
                if (n.appId !== shell.screenshotAppId || !n.params)
                    continue;
                var p = null;
                try { p = JSON.parse(n.params); } catch (e) { /* not ours */ }
                if (!p || !p.path)
                    continue;
                if (p.capture && p.capture === shell._openWhenSaved) {
                    shell._openWhenSaved = "";
                    shell._openPreview(p.path);
                } else if (captureThumbnail.shown && (!p.capture || p.capture === captureThumbnail.capture)) {
                    captureThumbnail.path = p.path;
                }
            }
        }
    }
    // Not saved after all (the window source says so: the runtime could not
    // store it, the device's file manager refused it): the preview's newest
    // capture. Not after a fixed time: a save that is slow is not a save
    // that failed (the preview opened on another capture, or on none).
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onCaptureSaveFailed(capture) {
            if (capture === "" || capture !== shell._openWhenSaved)
                return;
            shell._openWhenSaved = "";
            shell._openPreview("");
        }
    }
    // The preview opened on a capture ("": the newest).
    signal capturePreviewOpened(string path)
    function _openPreview(path) {
        shell.launch(screenshotAppId, path ? { path: path } : null);
        capturePreviewOpened(path);
    }
    function openCapture(path, capture) {
        if (path || !capture) {
            _openPreview(path);
        } else {
            _openWhenSaved = capture;
        }
    }
    function takeScreenshot() {
        if (_capturing)
            return false;
        _capturing = true;
        var name = captureName();
        var ok = ui.grabToImage(function(result) {
            shell._capturing = false;
            sounds.feedback("shutter");
            captureFlash.start();
            // Kept while its thumbnail shows (the url lives as long as it).
            shell._captureResult = result;
            var id = "capture-" + Date.now() + "-" + (++shell._captureCount);
            captureThumbnail.show(result.url, id);
            var png = ImageTools.pngBase64(result.image);
            if (png !== "" && source && typeof source.saveScreenshot === "function")
                source.saveScreenshot(png, name, id);
            shell.screenshotTaken(name, png.length);
        });
        if (!ok)
            _capturing = false;
        return ok;
    }

    // ---- Launcher layout: icon order on the pages and in the dock --------------
    // Built from the apps, kept across sessions when the window source can
    // store it (savedLauncherLayout / saveLauncherLayout).

    property var launcherLayout: null

    function _launcherEntries() {
        var entries = [];
        for (var i = 0; source && source.apps && i < source.apps.count; ++i) {
            var a = source.apps.get(i);
            // page: the page the app's appinfo.json names ("" for none);
            // dynamic: a launch point an app added (addLaunchPoint), for
            // Favorites; category, keywords and installed place the rest
            // (LauncherLayout.pageFor).
            // A developer app while Developer Mode is off: hidden (tab -1).
            entries.push({ id: a.appId, appId: a.webAppId || a.appId, title: a.title,
                           tab: developerShown(a) ? a.tab : -1, quickLaunch: a.quickLaunch,
                           page: a.page || "", dynamic: !!a.dynamic, category: a.category || "",
                           keywords: a.keywords ? String(a.keywords).split("\n").filter(function(k) { return k !== ""; }) : [],
                           installed: !!a.installed });
        }
        return entries;
    }

    function rebuildLauncherLayout() {
        if (!source || !source.apps)
            return;
        var entries = _launcherEntries();
        var saved = launcherLayout;
        if (!saved && typeof source.savedLauncherLayout === "function") {
            try { saved = JSON.parse(source.savedLauncherLayout() || "null"); } catch (e) { saved = null; }
        }
        launcherLayout = LauncherLayout.build(entries, saved);
    }

    function setLauncherLayout(l) {
        launcherLayout = l;
        if (source && typeof source.saveLauncherLayout === "function")
            source.saveLauncherLayout(JSON.stringify(l));
    }

    // A backup brought a layout back: it replaces this one, for the apps
    // that are installed (LauncherLayout.build keeps those only). "null":
    // Settings > Device Info > Reset > Reset Home Screen Layout (iOS's; the
    // reset service, org.webosphoenix.service.reset): the layout built
    // afresh from the apps, as on a new device, removed apps back and the
    // user's tabs and groups gone.
    function restoreLauncherLayout(json) {
        var l;
        try { l = JSON.parse(json); } catch (e) { return; }
        if (l !== null && typeof l !== "object" || !source || !source.apps)
            return;
        setLauncherLayout(LauncherLayout.build(_launcherEntries(), l));
    }

    Connections {
        target: shell.source ? shell.source.apps : null
        function onCountChanged() { Qt.callLater(shell.rebuildLauncherLayout); }
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onLauncherLayoutRestored(json) { shell.restoreLauncherLayout(json); }
    }
    onSourceChanged: {
        Qt.callLater(rebuildLauncherLayout);
        Qt.callLater(_showLight);
    }

    // ---- Virtual keyboard (IMEController, InputWindowManager) --------------------------
    // [VirtualKeyboard] VirtualKeyboardEnabled: off in luna.conf (:116-117),
    // on for the phones and tablets that had one (luna-topaz.conf:48-49,
    // luna-pyramid.conf:99-100, ...). The simulator turns it on; a device
    // leaves it off and reports OSE's own keyboard (platformKeyboardHeight).
    property bool virtualKeyboard: false
    // A hardware keyboard is attached (the TouchPad's Bluetooth keyboard;
    // system.hardwareKeyboard): the virtual keyboard stays down when a
    // field takes the focus, as with webOS's keyboard-open state, and comes
    // up only when asked for (the keyboard button above the gesture bar,
    // the keyboard's own keyboard key); typing on the hardware keyboard
    // puts it away again (GAPS V8 (1)).
    // A keyboard built into the device (the Clicks Communicator's: device.json
    // hardwareKeyboard.builtIn) is always attached.
    readonly property bool hardwareKeyboard: !!(system && system.hardwareKeyboard) || deviceKeyboard.builtIn
    property bool _keyboardAskedFor: false
    function showVirtualKeyboard() {
        if (!imeClient)
            return;
        _keyboardAskedFor = true;
        _showIMEInternal(true);
    }
    onHardwareKeyboardChanged: {
        _keyboardAskedFor = false;
        Qt.callLater(_updateImeClient);
    }
    Connections {
        target: shell.keyboardAccess
        function onHardwareKeyPressed(key) {
            if (shell.hardwareKeyboard && shell._imeOpened && shell._keyboardAskedFor) {
                shell._keyboardAskedFor = false;
                shell._hideIMEInternal();
            }
        }
    }
    // The height of a keyboard the platform draws (OSE's IME panel on a
    // device, PhoenixViewsRoot): the shell makes room for it the same way.
    property real platformKeyboardHeight: 0
    // Dictation's transcriber (Phoenix.Native Dictation.command): [] for the
    // device's (luna-send to org.webosphoenix.transcriber); phoenix-sim runs
    // the same code on the computer.
    property var dictationCommand: []
    // WAV files dictation hears instead of the microphone, one per
    // recording (phoenix-sim --microphone-file); [] for the microphone.
    property var dictationInputFiles: []
    // The microphone, for the keyboard and for the apps (the window source
    // routes org.webosphoenix.dictation to it, e.g. Voice Dial); null when
    // the device cannot record.
    readonly property var dictation: dictationEngine.available || dictationInputFiles.length > 0 ? dictationEngine : null
    Binding {
        target: shell.source
        property: "dictation"
        value: shell.dictation
        when: !!shell.source && ("dictation" in shell.source)
    }
    // ---- "Hey Phoenix" (docs/AI-AND-MCP.md, Voice) -----------------------------------
    // The wake word spotter (Dictation.wakeCommand: services/wakeword's
    // phoenix-wakeword with its model); [] for none. Settings > Assistant
    // turns it on (wakeWord, off by default) and lets it listen while the
    // screen is off or locked (wakeWhenLocked, off by default). It listens
    // only while nothing else uses the microphone, the assistant's view is
    // closed and nothing is being spoken; the status bar shows its own
    // subtle microphone meanwhile. Heard: a chime and a tap of the motor,
    // the screen on, and the view opens listening (the words said after it
    // in the same breath kept).
    property var wakeWordCommand: []
    // Settings > Assistant's (org.webosphoenix.assistant getSettings, subscribed).
    property var assistantSettings: ({})
    readonly property bool wakeWordOn: !!dictation && dictation.wakeAvailable && assistantSettings.enabled !== false
                                       && assistantSettings.wakeWord === true
    readonly property bool wakeWordListening: wakeWordOn && !firstUse && !dockMode && !assistantView.open
                                              && !speechEngine.speaking
                                              // Not on a call, nor with one ringing: the call has the microphone.
                                              && !notes.incomingCall && !(source && source.activeCallBanner)
                                              && (assistantSettings.wakeWhenLocked === true || (!locked && backlight.on))
    // Times it was heard, for the tests.
    property int wakeWordHeard: 0
    Binding { target: dictationEngine; property: "wakeWord"; value: shell.wakeWordOn }
    Binding { target: dictationEngine; property: "standby"; value: shell.wakeWordListening }
    function _watchAssistantSettings() {
        if (!source || typeof source.lunaSubscribe !== "function")
            return;
        source.lunaSubscribe("luna://org.webosphoenix.assistant/getSettings", { subscribe: true }, function (r) {
            if (r && r.returnValue !== false && r.settings) {
                shell.assistantSettings = r.settings;
                assistantSettingsRetry.stop();
            }
        });
    }
    // Until the system UI's page answers (it starts with the shell).
    Timer {
        id: assistantSettingsRetry
        interval: 2000
        repeat: true
        running: true
        triggeredOnStart: true
        onTriggered: shell._watchAssistantSettings()
    }
    Connections {
        target: dictationEngine
        function onWakeHeard(heard) { shell.wakeAssistant(); }
    }
    // The notification list for the services that read it, and each new
    // notification for the Assistant to announce (driving mode; headphones
    // in with Announce Messages on): NotificationFeed.qml.
    NotificationFeed {
        id: notificationFeed
        source: shell.source
        locked: shell.locked
        previews: !shell.system || shell.system.lockScreenPreviews !== false
        headphones: !!shell.system && ((shell.system.headset !== undefined && shell.system.headset !== "none")
                                       || /head(?:set|phone)|ear ?(?:bud|phone)|airpods/i.test(String(shell.system.bluetoothDevice || ""))
                                       || (!!shell.system.earbuds && (shell.system.earbuds.devices || []).some(function (d) { return d.connected; })))
        onReplyByVoice: (threadId) => shell.listenForReply(threadId)
    }
    // Put on charge, connected to the car: the Assistant's routines that
    // wait for them (AssistantMoments.qml).
    AssistantMoments {
        source: shell.source
        system: shell.system
    }
    // AirPods (docs/ACCESSORIES.md): the card when a case opens nearby,
    // pausing what plays when an earbud comes out, their low battery.
    EarbudsMonitor {
        id: earbudsMonitor
        objectName: "earbudsMonitor"
        source: shell.source
        system: shell.system
        deviceServices: devices
    }
    // Driving mode: a message read aloud asks "Want to reply?", and the
    // Assistant listens for the answer in that conversation (over the lock
    // screen too, as a spoken request may be).
    function listenForReply(threadId) {
        if (firstUse || dockMode)
            return;
        justType.open = false;
        iconMenu.open = false;
        assistantView.listenOnOpen = false;
        assistantView.origin = Qt.point(assistantView.width / 2, assistantView.height);
        if (!assistantView.open)
            assistantView.open = true;
        assistantView.replyByVoice(threadId);
    }
    function wakeAssistant() {
        if (!wakeWordListening)
            return;
        wakeWordHeard++;
        backlight.turnOn();
        sounds.feedback("listen");
        devices.vibrate({ name: "tapdown" });
        justType.open = false;
        iconMenu.open = false;
        assistantView.listenOnOpen = false;
        assistantView.origin = Qt.point(assistantView.width / 2, assistantView.height);
        // Listening first, while the microphone is still the spotter's: the
        // recording goes on from the end of the phrase.
        assistantView.startVoice();
        assistantView.open = true;
    }
    // Asked over the lock screen for something that needs it unlocked: asked
    // again once it is (within two minutes).
    property var _afterUnlock: null
    function _askAfterUnlock() {
        var a = _afterUnlock;
        _afterUnlock = null;
        if (locked || !a || Date.now() - a.time > 120000)
            return;
        // After the view's own binding to locked has followed.
        Qt.callLater(function () {
            if (shell.locked)
                return;
            assistantView.origin = Qt.point(assistantView.width / 2, assistantView.height);
            assistantView.listenOnOpen = false;
            assistantView.open = true;
            assistantView.askByVoice(a.text);
        });
    }

    // The Assistant's on-device models: where they are downloaded ("" for
    // none: no downloads), llama-server ([] for the one on the PATH), and
    // the program that speaks its answers ([] for espeak-ng or say).
    property string localModelsDir: ""
    property var llamaServerCommand: []
    property var speechCommand: []
    readonly property alias localModels: localModelsEngine
    readonly property alias speech: speechEngine
    Binding {
        target: shell.source
        property: "localModels"
        value: shell.localModelsDir !== "" ? localModelsEngine : null
        when: !!shell.source && ("localModels" in shell.source)
    }
    Binding {
        target: shell.source
        property: "speech"
        value: speechEngine
        when: !!shell.source && ("speech" in shell.source)
    }
    // Search your phone's model (services/index: EmbeddingGemma 2), in the
    // models folder's index/, its own llama-server beside the Assistant's.
    readonly property alias indexModels: indexModelsEngine
    Binding {
        target: shell.source
        property: "indexModels"
        value: shell.localModelsDir !== "" ? indexModelsEngine : null
        when: !!shell.source && ("indexModels" in shell.source)
    }
    // When the app in front is resized for a change of the negative space
    // (the keyboard, the dashboard, a banner, an alert), as CardWindowManager
    // did while maximized (MaximizeState::positiveSpaceAboutToChange and
    // positiveSpaceChangeFinished, CardWindowManagerStates.cpp:256-318): when
    // the positive space grows (the keyboard going), at the start of the
    // 400 ms slide (resizeEventSync); when it shrinks (the keyboard coming),
    // at its end, the keyboard sliding up over the app meanwhile. Size
    // changes without a slide (rotation, the tablet keyboard's sizes) at once.
    property real _spaceFrom: 0
    // (Within half a pixel: the slide eases into its end.)
    readonly property bool _spaceSettled: Math.abs(notes.negativeSpace - notes.negativeSpaceTarget) < 0.5
    readonly property real cardBottomInset: _spaceSettled
        ? notes.negativeSpaceTarget : Math.min(notes.negativeSpaceTarget, _spaceFrom)
    Connections {
        target: notes
        function onNegativeSpaceTargetChanged() { shell._spaceFrom = notes.negativeSpace; }
        // positiveSpaceChangeFinished: an app that keeps its size is told the
        // positive space instead (adjustForPositiveSpaceSize ->
        // Mojo.positiveSpaceChanged, enyo-1.0 palm/system/keyboard.js:224).
        function onNegativeSpaceChanged() {
            if (notes.negativeSpace !== notes.negativeSpaceTarget || !cards.maximized)
                return;
            var uid = cards.currentUid;
            if (uid !== "" && shell._cardKeepsSize(uid) && source && typeof source.positiveSpaceChanged === "function")
                source.positiveSpaceChanged(uid, Math.round(cards.windowWidth),
                                            Math.round(ui.height - cards.topInset - notes.negativeSpace));
        }
    }
    // The app asked not to be resized (PalmSystem.allowResizeOnPositiveSpaceChange(false)).
    function _cardKeepsSize(uid) {
        var m = source ? source.cards : null;
        for (var i = 0; m && i < m.count; ++i)
            if (m.get(i).uid === uid)
                return m.get(i).allowResize === false;
        return false;
    }

    // IMEController::isIMEOpened (or the platform's keyboard is up). With
    // it the tablet's bezel flick must travel further.
    readonly property bool keyboardOpen: _imeOpened || platformKeyboardHeight > 0
    readonly property alias keyboard: ime
    // What the keyboard types into: {kind: "item", item} for a text field of
    // the shell's, {kind: "web", uid} for a web page's editable element
    // (source.inputFocusChanged; uid "justtype" for Just Type's page), with
    // its PalmIME::EditorState.
    property var imeClient: null
    property bool _imeOpened: false               // IMEController::m_imeOpened
    property string _pendingVisibility: ""        // m_pendingVisibility: "show", "hide"
    // The keyboard is on screen (it slides out with the negative space).
    property bool _imeOwnsSpace: false
    property string _keyboardShownUid: ""         // CardWindow::m_keyboardShownMessageSent
    // Each card's page's focused field, by window uid: {uid: state}. Per
    // card, as each of the original's windows kept its own (the IME's
    // client was the active window's field, IMEController::setClient on a
    // focus change): a page whose field kept the focus while another card
    // had the keyboard has it again when back in front, though it says
    // nothing new (its field never lost the focus). With only the last
    // page's kept, the Browser's address bar, back in front, had no
    // keyboard, and a popup alert took its spaces.
    property var _webInputs: ({})
    readonly property var _webInput: _focusedWindowUid !== "" && _webInputs[_focusedWindowUid] !== undefined
                                     ? { uid: _focusedWindowUid, state: _webInputs[_focusedWindowUid] } : null
    // An app's field has the focus while the shell's keyboard is not the
    // input method (a device, where maliit-server's is: virtualKeyboard
    // false, so imeClient stays null): the window source says so
    // (inputFocusChanged; LsmWindowSource hears it from luna-surfacemanager's
    // input method) and takes the keys for it (sendInputKey).
    readonly property bool _appFieldFocused: !virtualKeyboard && !locked && _webInput !== null
        && _webInput.uid === _focusedWindowUid
    readonly property Item _focusItem: Window.activeFocusItem
    // The window that has the keyboard focus: Just Type's, else the
    // maximized card's, or its modal card's while one is up (CardWindow
    // focus; a card in card view has none; CardWindowManager::activeWindow,
    // CardWindowManager.cpp:2970-2982).
    readonly property string _focusedWindowUid: emergencyShown ? emergencyWindow.windowKey
        : justType.open ? "justtype" : (cards.maximized ? cards.activeUid : "")

    function _isTextField(item) {
        return item !== null && item !== undefined && item.inputMethodHints !== undefined
            && item.cursorPosition !== undefined && !item.readOnly;
    }
    // PalmIME::EditorState for a text field of the shell's.
    function _editorStateFor(item) {
        var h = item.inputMethodHints, type = 0;
        if (item.echoMode !== undefined && item.echoMode !== TextInput.Normal)
            type = 1;                                           // FieldType_Password
        else if (h & Qt.ImhEmailCharactersOnly)
            type = 4;                                           // FieldType_Email
        else if (h & Qt.ImhUrlCharactersOnly)
            type = 7;                                           // FieldType_URL
        else if (h & Qt.ImhDialableCharactersOnly)
            type = 6;                                           // FieldType_Phone
        else if (h & (Qt.ImhDigitsOnly | Qt.ImhFormattedNumbersOnly))
            type = 5;                                           // FieldType_Number
        // Auto-capitalisation (GAPS V1): off unless the field asks, as
        // LunaSysMgr's own fields never had it (LockWindow.cpp:1547); a
        // field with Qt.ImhPreferUppercase starts sentences with a capital,
        // Qt.ImhUppercaseOnly is all capitals.
        var cap = "none";
        if (type === 0 && !(h & (Qt.ImhNoAutoUppercase | Qt.ImhLowercaseOnly | Qt.ImhSensitiveData)))
            cap = h & Qt.ImhUppercaseOnly ? "characters" : h & Qt.ImhPreferUppercase ? "sentences" : "none";
        return { type: type, actions: 0, flags: 0, enterKeyLabel: "", autoCap: cap };
    }

    // Which client has the input focus now; IMEController::setClient /
    // notifyInputFocusChange on a change.
    function _updateImeClient() {
        if (!virtualKeyboard)
            return;
        var c = null;
        var panel = lockScreen.unlockPanel;
        if (locked) {
            // Only the lock screen's password panel (LockWindow).
            if (panel.inputClient)
                c = { kind: "item", item: panel, state: { type: 1, actions: 0, flags: 0, enterKeyLabel: "" } };
        } else if (biometricSheet.shown) {
            // Only the approval sheet's password panel, as the lock
            // screen's: not the app's field or page under it.
            if (biometricSheet.panel.inputClient)
                c = { kind: "item", item: biometricSheet.panel, state: { type: 1, actions: 0, flags: 0, enterKeyLabel: "" } };
        } else if (_isTextField(_focusItem)) {
            c = { kind: "item", item: _focusItem, state: _editorStateFor(_focusItem) };
        } else if (_webInput && _webInput.uid === _focusedWindowUid) {
            c = { kind: "web", uid: _webInput.uid, state: _webInput.state };
        }
        var old = imeClient;
        var same = old !== null && c !== null && old.kind === c.kind && old.item === c.item && old.uid === c.uid;
        imeClient = c;
        if (!same)
            _keyboardAskedFor = false;
        if (!same && c)
            ime.inputClientChanged();
        if (c && hardwareKeyboard && !_keyboardAskedFor) {
            ime.editorState = c.state;
            _hideIMEInternal();
        } else if (c)
            _showIMEInternal(!same || JSON.stringify(old.state) !== JSON.stringify(c.state));
        else if (old)
            _hideIMEInternal();
    }
    on_FocusItemChanged: Qt.callLater(_updateImeClient)
    on_FocusedWindowUidChanged: {
        // A flick's coast was the last window's.
        keySurface.cancelMomentum();
        Qt.callLater(_updateImeClient);
    }
    Connections {
        target: lockScreen.unlockPanel
        function onInputClientChanged() { Qt.callLater(shell._updateImeClient); }
    }
    onVirtualKeyboardChanged: Qt.callLater(_updateImeClient)
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        // A page's editable element got or lost the focus (WebKit's IME
        // client), or the app showed or hid the keyboard itself
        // (PalmSystem.keyboardShow / keyboardHide in manual mode).
        function onInputFocusChanged(uid, focused, state) {
            var inputs = Object.assign({}, shell._webInputs);
            if (focused)
                inputs[uid] = state || {};
            else
                delete inputs[uid];
            shell._webInputs = inputs;
            Qt.callLater(shell._updateImeClient);
        }
    }

    // IMEController::showIMEInternal: not while a finger is on the screen
    // (then when it lifts); restartInput hands the field's state over.
    function _showIMEInternal(restart) {
        if (fingers.active) {
            _pendingVisibility = "show";
            return;
        }
        _pendingVisibility = "";
        // The field first: it decides the keyboard's height (the candidate bar).
        if (imeClient && restart)
            ime.editorState = imeClient.state;
        if (!_imeOpened) {
            _imeOpened = true;
            _slotShowIME();
        }
    }
    function _hideIMEInternal() {
        if (fingers.active) {
            _pendingVisibility = "hide";
            return;
        }
        _pendingVisibility = "";
        if (_imeOpened) {
            _imeOpened = false;
            _slotHideIME();
        }
    }
    // slotTouchesReleasedFromScreen
    Connections {
        target: fingers
        function onActiveChanged() {
            if (fingers.active)
                return;
            if (shell._pendingVisibility === "hide")
                shell._hideIMEInternal();
            else if (shell._pendingVisibility === "show")
                shell._showIMEInternal(true);
        }
    }
    // The hide key (IMEController::hideIME): the field loses the focus, and
    // with it the keyboard.
    function hideKeyboard() {
        var c = imeClient;
        // The lock screen's and the approval sheet's password panels keep
        // their focus.
        if (!c || c.item === lockScreen.unlockPanel || c.item === biometricSheet.panel) {
            _hideIMEInternal();
            return;
        }
        if (c.kind === "item") {
            c.item.focus = false;
        } else {
            if (source && typeof source.removeInputFocus === "function")
                source.removeInputFocus(c.uid);
            var inputs = Object.assign({}, _webInputs);
            delete inputs[c.uid];
            _webInputs = inputs;
        }
        Qt.callLater(_updateImeClient);
    }

    // InputWindowManager::slotShowIME / slotHideIME: the keyboard's height
    // becomes the negative space, animated, and the app in front hears of it
    // (CardWindow::slotShowIME / slotHideIME -> Mojo.keyboardShown).
    function _slotShowIME() {
        ime.shown = true;
        _imeOwnsSpace = true;
        _setKeyboardSpace(ime.keyboardHeight, false);
        var uid = cards.maximized ? cards.activeUid : "";
        if (uid !== "" && source && typeof source.keyboardShown === "function") {
            _keyboardShownUid = uid;
            source.keyboardShown(uid, true);
        }
    }
    function _slotHideIME() {
        ime.shown = false;
        _setKeyboardSpace(0, false);
        if (_keyboardShownUid !== "" && source && typeof source.keyboardShown === "function")
            source.keyboardShown(_keyboardShownUid, false);
        _keyboardShownUid = "";
    }
    function _setKeyboardSpace(h, immediate) {
        notes.spaceImmediate = immediate;
        notes.keyboardHeight = h;
        notes.spaceImmediate = false;
    }
    // slotKeyboardHeightChanged: the keyboard's host (panelHeight, above).
    // The platform's keyboard (a device): its panel's height, as it slides.
    onPlatformKeyboardHeightChanged: if (!_imeOpened) _setKeyboardSpace(platformKeyboardHeight, true)

    // The scene behind the overlays (wallpaper, cards, launcher): what the
    // translucent surfaces above blur (BackdropBlur).
    readonly property alias backdrop: sceneBackdrop
    // The UI root, which turns with the device.
    readonly property alias uiRoot: ui
    readonly property alias rotator: uiRotation

    // ---- Rotation (UiRotation; WindowServer.cpp:1646-2090) ---------------------------
    // The device's orientation comes from system.deviceOrientation ("up",
    // "down", "left", "right", "faceup", "facedown"). The UI follows it
    // unless the rotation lock or the maximized card holds it.

    // conf/luna.conf:121 DisplayUiRotates: phones and tablets alike
    // (luna-tuna.conf:27-28 turns the phone UI).
    property bool uiRotates: true
    // How the UI is turned now, and the device orientation it went with.
    readonly property string uiOrientation: uiRotation.uiOrientation
    readonly property string deviceOrientation: uiRotation.orientation
    // Preferences::rotationLock: the orientation the rotation lock holds,
    // "" when rotation is free. The system menu's toggle
    // (system.rotationLocked) locks the UI as it is turned now
    // (SystemMenu::slotRotationLockTriggered, SystemMenu.cpp:857-866), and
    // the system keeps that orientation (system.rotationLockOrientation, the
    // preference), so the next start is locked the same way
    // (WindowServer::bootupFinished, WindowServer.cpp:1187-1203).
    property string rotationLock: ""
    Connections {
        target: shell.system
        ignoreUnknownSignals: true
        function onRotationLockedChanged() { shell._followRotationLock(); }
        function onRotationLockOrientationChanged() { shell._followRotationLock(); }
    }
    function _followRotationLock() {
        var on = !!(system && system.rotationLocked);
        var kept = system && typeof system.rotationLockOrientation === "string" ? system.rotationLockOrientation : "";
        if (on && rotationLock === "")
            rotationLock = uiRotation.isFourWay(kept) ? kept : uiRotation.uiOrientation;
        else if (!on)
            rotationLock = "";
        if (on && system && system.rotationLockOrientation !== undefined && kept !== rotationLock)
            system.rotationLockOrientation = rotationLock;
    }

    // The card in front, from when it starts to maximize until it starts to
    // minimize (CardWindowManager MaximizeState / MinimizeState onEntry ->
    // SystemUiController::setMaximizedCardWindow, SystemUiController.cpp:1008-1054):
    // the orientation its app asked for holds the UI.
    readonly property string maximizedCardUid: (cards.maximized || cards.maximizing) && !cards.minimizing ? cards.currentUid : ""
    function maximizedCardOrientation() {
        return maximizedCardUid !== "" ? cards.orientationOf(maximizedCardUid) : "free";
    }
    property string _modeUid: ""
    property string _modeOrientation: "free"
    function _applyRotationMode() {
        var uid = maximizedCardUid, o = maximizedCardOrientation();
        if (uid === _modeUid && o === _modeOrientation)
            return;
        // A card being maximized cross-fades to its orientation; the app
        // asking for another one while maximized turns the UI
        // (CardWindow::onSetAppFixedOrientation, CardWindow.cpp:2569-2576).
        var maximizing = uid !== "" && uid !== _modeUid;
        _modeUid = uid;
        _modeOrientation = o;
        uiRotation.setRotationMode(uid === "" ? "free" : o, maximizing);
    }
    onMaximizedCardUidChanged: Qt.callLater(_applyRotationMode)
    Connections {
        target: shell.source ? shell.source.cards : null
        function onDataChanged() { Qt.callLater(shell._applyRotationMode); }
    }
    // Unlocked over a card that is held the other way: back to its
    // orientation (CardWindow::setMaximized, CardWindow.cpp:1756-1760).
    onLockedChanged: {
        if (locked)
            assistantView.open = false;
        // Unlocked: every light request seen and cleared
        // (CoreNaviManager::slotLockStateChange, CoreNaviManager.cpp:648-649).
        if (!locked)
            light.seen();
        // Sticky keys' latched modifiers do not outlive the lock.
        if (locked)
            keyboardAccess.clearModifiers();
        _lockFocus();
        Qt.callLater(_sheetFocus);
        _askAfterUnlock();
        var o = maximizedCardOrientation();
        if (!locked && o !== "free")
            uiRotation.setRotationMode(o, true);
        // The lock screen takes the input focus: the keyboard goes.
        Qt.callLater(_updateImeClient);
    }

    // The lock screen has the keyboard while it shows: LockWindow ate every
    // key then (LockWindow::handleFilteredSceneEvent, LockWindow.cpp:
    // 1713-1718). Phoenix left the focus where it was, so an app's page
    // under the lock screen got what was typed on it (a PIN typed with no
    // passcode set went into the app's field). Locked, the lock screen
    // takes the focus (its keys reach the shell's Keys handler: type to
    // unlock); unlocked, what had it gets it back, unless something else
    // took it meanwhile.
    property Item _focusBeforeLock: null
    function _lockFocus() {
        var f = Window.activeFocusItem;
        if (locked) {
            if (f && f !== shell && !_hasFocusInside(lockScreen))
                _focusBeforeLock = f;
            lockScreen.forceActiveFocus();
            return;
        }
        var back = _focusBeforeLock;
        _focusBeforeLock = null;
        if (back && back.visible && (!f || f === shell || _hasFocusInside(lockScreen)))
            back.forceActiveFocus();
    }

    // The approval sheet has the keyboard while it shows, as the lock
    // screen does (above): in fingerprint mode the app under it had kept
    // it, and typing or Enter reached the field the sheet hid (Codex on
    // #163). Hidden by the lock, the lock screen takes it, and the sheet
    // again once unlocked; answered, what had it before gets it back,
    // unless something else took it meanwhile. (Called later: the lock's
    // own focus moves first, _lockFocus.)
    property Item _focusBeforeSheet: null
    function _sheetFocus() {
        var f = Window.activeFocusItem;
        if (biometricSheet.shown) {
            if (biometricSheet.hasKeys())
                return;
            if (!_focusBeforeSheet && f && !_hasFocusInside(lockScreen))
                _focusBeforeSheet = f;
            biometricSheet.takeKeys();
            Qt.callLater(_updateImeClient);
            return;
        }
        if (locked)
            return;
        var back = _focusBeforeSheet;
        _focusBeforeSheet = null;
        // Gone with the sheet (or left on the lock screen it waited
        // behind): back where it was, else the shell's.
        var lost = !f || f === shell || f === Window.contentItem || biometricSheet.hasKeys()
            || (back !== null && _hasFocusInside(lockScreen));
        if (!lost)
            return;
        if (back && back.visible && back.enabled)
            back.forceActiveFocus();
        else if (f !== shell)
            shell.forceActiveFocus();
    }

    // Nothing is moving that a resize would upset (okToResizeUi:
    // CardWindowManager, OverlayWindowManager, DashboardWindowManager,
    // LockWindow; WindowServerLuna.cpp:243-280).
    readonly property bool okToResizeUi: !cards.animating
        && (launcher.hidden === 0 || launcher.hidden === 1)
        && (lockScreen.opacity === 0 || lockScreen.opacity === 1)
        && notes.negativeSpace === notes.negativeSpaceTarget

    Component.onCompleted: {
        // The boot animation from the first frame.
        if (bootAnimation)
            systemScreens.startBoot(bootUpdating);
        Qt.callLater(rebuildLauncherLayout);
        // WindowServer::bootupFinished: straight to how the device is held.
        Qt.callLater(function() {
            shell._followRotationLock();
            uiRotation.bootupFinished(shell.system && shell.system.deviceOrientation ? shell.system.deviceOrientation : "up");
            // WindowServer::bootupFinished: the boot sound; with the boot
            // animation, when it ends (systemScreens.finishBoot).
            if (!shell.bootAnimation)
                sounds.bootFinished();
        });
    }

    // ---- Layers, bottom to top ----------------------------------------------------
    // Behind everything: what shows around the turning snapshots.
    Rectangle {
        anchors.fill: parent
        color: Theme.black
    }

    // The screen, less the gesture bar. The Pre's gesture area was hardware
    // under the glass and stayed put; Phoenix's is on the screen, so it goes
    // to the bottom of the UI as the UI turns (0: the device's bottom edge;
    // 90, the UI turned clockwise: the left edge; ...).
    readonly property int _barAngle: ((uiRotation.uiAngle % 360) + 360) % 360
    Item {
        id: display
        anchors.fill: parent
        anchors.bottomMargin: shell._barAngle === 0 ? Theme.gestureAreaHeight : 0
        anchors.leftMargin: shell._barAngle === 90 ? Theme.gestureAreaHeight : 0
        anchors.topMargin: shell._barAngle === 180 ? Theme.gestureAreaHeight : 0
        anchors.rightMargin: shell._barAngle === 270 ? Theme.gestureAreaHeight : 0

        // The UI root (WindowServer's m_uiRootItem): turned with the
        // device, at the swapped size when on its side
        // (SystemUiController::resizeAndRotateUi). Everything below lays
        // itself out from its width and height.
        Item {
            id: ui
            objectName: "uiRoot"
            anchors.centerIn: parent
            width: uiRotation.uiWidth
            height: uiRotation.uiHeight
            rotation: uiRotation.uiAngle

            // The screen as it is outside dock mode: everything under the
            // status bar and the alerts. Dock mode zooms it out and hides it,
            // as WindowServerLuna::reorderWindowManagersForDockMode hid the
            // window managers under DockModeWindowManager, and back in after.
            Item {
                id: screenLayers
                objectName: "screenLayers"
                anchors.fill: parent

                // The scene behind the overlays (wallpaper, cards, launcher): what the
                // translucent surfaces above blur (BackdropBlur).
                Item {
                    id: sceneBackdrop
                    anchors.fill: parent

                    Wallpaper {
                        anchors.fill: parent
                        source: shell.wallpaper
                    }

                    CardView {
                        id: cards
                        anchors.fill: parent
                        source: shell.source
                        onCardClosing: (uid, byApp) => {
                            if (!byApp)
                                shell.sounds.feedback(uid === cards._angryUid ? "birdappclose" : "appclose");
                            if (uid === cards._angryUid)
                                cards._angryUid = "";
                        }
                        // The angry card's stretch, upside down.
                        onFeedbackSound: (name) => shell.sounds.feedback(name)
                        topInset: shell.fullScreen ? 0 : Theme.statusBarHeight
                        // The app's positive space ends where the notifications' negative space begins,
                        // resized when the original resized it (cardBottomInset).
                        bottomInset: shell.cardBottomInset
                        keyboardOverlap: notes.keyboardHeight > 0 ? Math.max(0, shell.cardBottomInset - notes.spaceWithoutKeyboard) : 0
                        // Where the positive space is going: a modal card moves
                        // there as the slide starts (CardView.modalCenterY).
                        positiveSpaceTarget: height - topInset - notes.negativeSpaceTarget
                        uiOrientation: uiRotation.uiOrientation
                        uiPortrait: uiRotation.uiPortrait
                        // First Use's card stays until the app closes it.
                        pinnedUid: shell._firstUseUid
                        // Settings > Advanced (docs/M6-PLAN.md F4).
                        infiniteCycling: shell.tweak("infiniteCardCycling")
                        maximizeEdges: shell.tweak("maximizeEdges")
                        // Hidden under the opaque launcher once it is fully up,
                        // and back as soon as it starts to close
                        // (OverlayWindowManager::launcherAnimationFinished and
                        // slotStartHideLauncherSequence, OverlayWindowManager.cpp:
                        // 1438-1448, 1659-1676: CardWindowManager::setVisible).
                        // Opacity, not visible: the original's QGraphicsItem
                        // visibility told the apps nothing, while an item made
                        // invisible here tells its web views they are hidden.
                        opacity: launcher.fullyOpen ? 0 : 1
                    }

                    Launcher {
                        id: launcher
                        objectName: "launcher"
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.topMargin: Theme.statusBarHeight
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: notes.negativeSpace
                        dockHeight: quickLaunch.height
                        apps: shell.source ? shell.source.apps : null
                        layout: shell.launcherLayout
                        draggedId: iconDrag.appId
                        onLaunchRequested: (appId) => shell.openApp(appId)
                        onCloseRequested: launcher.open = false
                        onDeleteRequested: (appId) => deleteDialog.ask(appId)
                        onPendingTapped: (appId) => shell.pendingAppTapped(appId)
                        // The page edge took the dragged icon to the page beside.
                        onDragPageChanged: (page) => {
                            if (iconDrag.appId !== "" && iconDrag.from === "page")
                                shell.setLauncherLayout(LauncherLayout.move(shell.launcherLayout, iconDrag.appId, page, -1));
                            iconDrag.lastIndex = -1;
                        }
                        onDragStarted: (appId, from, x, y) => iconDrag.start(appId, from, launcher.mapToItem(ui, x, y))
                        onDragMoved: (x, y) => iconDrag.move(launcher.mapToItem(ui, x, y))
                        onDragEnded: (x, y) => iconDrag.drop(launcher.mapToItem(ui, x, y))
                        onMenuRequested: (appId, from, rect) => shell.openIconMenu(appId, from, launcher, rect)
                        gridDensity: shell.tweak("gridDensity")
                        // Groups and tabs (LunaCE; docs/M6-PLAN.md F4).
                        onGroupRenamed: (groupId, title) => shell.setLauncherLayout(LauncherLayout.renameGroup(shell.launcherLayout, groupId, title))
                        onTabAdded: (title) => {
                            shell.setLauncherLayout(LauncherLayout.addTab(shell.launcherLayout, title));
                            launcher.showPage(shell.launcherLayout.pages.length - 1);
                        }
                        onTabRenamed: (index, title) => shell.setLauncherLayout(LauncherLayout.renameTab(shell.launcherLayout, index, title))
                        onTabRemoved: (index) => {
                            shell.setLauncherLayout(LauncherLayout.removeTab(shell.launcherLayout, index));
                            launcher.showPage(Math.min(index, shell.launcherLayout.pages.length - 1));
                        }
                        // Carried out of its group: onto the page shown, at its end.
                        onGroupDragOut: (appId) => shell.setLauncherLayout(LauncherLayout.removeFromGroup(shell.launcherLayout, appId,
                                                                                                         launcher.currentPage, -1))
                    }
                }

                SearchPill {
                    id: searchPill
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: Theme.statusBarHeight + Theme.searchPillTopOffset
                    shown: !locked && !firstUse && cards.maximizeProgress === 0 && !launcher.open && !justType.open
                    onTapped: shell.startJustType("")
                    backdrop: sceneBackdrop
                }

                QuickLaunch {
                    id: quickLaunch
                    objectName: "quickLaunch"
                    anchors.left: parent.left
                    anchors.right: parent.right
                    // Its own show / hide, not the maximize's: a 350 ms OutCubic
                    // slide and a 200 ms OutCubic fade (slotAnimateShowDock /
                    // HideDock, OverlayWindowManager.cpp:282-292, 1480-1540).
                    property real shownProgress: shell.dockShown ? 1 : 0
                    Behavior on shownProgress { NumberAnimation { duration: Theme.quickLaunchDuration; easing.type: Easing.OutCubic } }
                    opacity: shell.dockShown ? 1 : 0
                    Behavior on opacity { NumberAnimation { duration: Theme.searchPillFadeDuration; easing.type: Easing.OutCubic } }
                    y: parent.height - notes.negativeSpace - height * shownProgress
                    visible: shownProgress > 0 || opacity > 0
                    apps: shell.source ? shell.source.apps : null
                    launcherOpen: launcher.open
                    backdrop: sceneBackdrop
                    dock: shell.launcherLayout ? shell.launcherLayout.dock : []
                    draggedId: iconDrag.appId
                    onLaunchRequested: (appId) => shell.openApp(appId)
                    onLauncherToggled: launcher.open = !launcher.open
                    onAssistantRequested: {
                        // The view grows out of the held button.
                        assistantView.origin = quickLaunch.mapToItem(assistantView, quickLaunch.slotCentre(quickLaunch.pinned.length),
                                                                     Theme.quickLaunchIconY + quickLaunch.iconSize / 2);
                        shell.openAssistant(false);
                    }
                    onDragStarted: (appId, from, x, y) => iconDrag.start(appId, from, quickLaunch.mapToItem(ui, x, y))
                    onDragMoved: (x, y) => iconDrag.move(quickLaunch.mapToItem(ui, x, y))
                    onDragEnded: (x, y) => iconDrag.drop(quickLaunch.mapToItem(ui, x, y))
                    onMenuRequested: (appId, from, rect) => shell.openIconMenu(appId, from, quickLaunch, rect)
                }

                // The icon menu (press and hold, or a right click), over the
                // launcher and the dock, under the icon being dragged.
                IconMenu {
                    id: iconMenu
                    anchors.fill: parent
                    z: 999
                    onTriggered: (name) => shell.iconMenuAction(iconMenu.appId, iconMenu.from, name)
                    onCloseRequested: iconMenu.open = false
                }
                // The wave launcher (Settings > Advanced; docs/M6-PLAN.md F4):
                // the dock's apps and the launcher button on a wave the
                // gesture area raises (GestureArea waveStarted).
                WaveLauncher {
                    id: waveView
                    anchors.fill: parent
                    anchors.bottomMargin: notes.negativeSpace
                    z: 997
                    onLaunchRequested: (appId) => shell.openApp(appId)
                    onLauncherRequested: {
                        justType.open = false;
                        launcher.open = true;
                    }
                }
                // The launcher closing (Back, a launch, Home) closes its menu.
                Connections {
                    target: launcher
                    function onOpenChanged() {
                        // OverlayWindowManager's launcher states played
                        // these as the launcher showed and went
                        // (slotLauncherOpenState / slotLauncherClosedState ->
                        // SystemUiController::setLauncherShown,
                        // SystemUiController.cpp:760-768); not at start-up.
                        shell.sounds.feedback(launcher.open ? "LauncherOpenApp" : "LauncherCloseApp");
                        if (!launcher.open && iconMenu.from === "page")
                            iconMenu.open = false;
                        if (!launcher.open && iconDrag.held && iconDrag.from === "page")
                            iconDrag.cancel();
                    }
                }

                // Move from the icon menu: the icon is picked up without a
                // finger on it; the next touch takes it (a tap puts it there,
                // a drag carries it), as if it had been held.
                MouseArea {
                    id: moveCatcher
                    objectName: "iconMoveCatcher"
                    anchors.fill: parent
                    z: 998
                    enabled: iconDrag.held
                    visible: enabled
                    preventStealing: true
                    onPressed: (mouse) => iconDrag.move(Qt.point(mouse.x, mouse.y))
                    onPositionChanged: (mouse) => iconDrag.move(Qt.point(mouse.x, mouse.y))
                    onReleased: (mouse) => iconDrag.drop(Qt.point(mouse.x, mouse.y))
                }

                // ---- Dragging an icon (launcher pages and dock) ----------------------------------
                // Press and hold picks an icon up; it follows the finger above everything.
                // Over the current page the others make room; on a tab it moves to that
                // page; on the dock it joins it (swapping out the app in that slot when
                // the dock is full); a dock icon dropped anywhere else leaves the dock.

                Item {
                    id: iconDrag
                    property string appId: ""
                    property string from: ""
                    property int lastIndex: -1
                    // Picked up by the icon menu's Move, waiting for a touch.
                    property bool held: false
                    z: 1000
                    visible: appId !== ""
                    width: Theme.launcherIconSize
                    height: Theme.launcherIconSize

                    function entry(id) {
                        for (var i = 0; shell.source && i < shell.source.apps.count; ++i)
                            if (shell.source.apps.get(i).appId === id)
                                return shell.source.apps.get(i);
                        return null;
                    }
                    function place(p) {
                        x = p.x - width / 2;
                        y = p.y - height / 2;
                    }
                    // A group being hovered over (LunaCE: the centre of an
                    // icon, held there a moment, groups).
                    property string hoverTarget: ""
                    Timer {
                        id: groupHover
                        interval: Theme.launcherGroupHoverDelay
                        onTriggered: launcher.groupTarget = iconDrag.hoverTarget
                    }
                    function _clearGroupHover() {
                        groupHover.stop();
                        hoverTarget = "";
                        launcher.groupTarget = "";
                    }
                    function start(id, source, p) {
                        var e = entry(id);
                        var group = LauncherLayout.isGroup(id);
                        if (!e && !group)
                            return;
                        // Dragged out of the icon menu: the drag takes over.
                        iconMenu.open = false;
                        held = false;
                        _clearGroupHover();
                        if (group) {
                            var g = launcher._cellData(id);
                            proxy.title = g.title;
                            proxy.color = g.color;
                            proxy.glyph = "";
                            proxy.source = "";
                            proxy.largeSource = "";
                            proxy.groupIcons = JSON.parse(g.groupIcons);
                        } else {
                            proxy.groupIcons = [];
                            proxy.title = e.title;
                            proxy.color = e.color;
                            proxy.glyph = e.glyph;
                            proxy.source = e.icon || "";
                            proxy.largeSource = e.largeIcon || "";
                        }
                        from = source;
                        lastIndex = -1;
                        appId = id;
                        place(p);
                    }
                    function overDock(p) {
                        return quickLaunch.visible && p.y >= quickLaunch.y && p.y < quickLaunch.y + quickLaunch.height;
                    }
                    function move(p) {
                        if (appId === "")
                            return;
                        place(p);
                        if (!launcher.open || overDock(p)) {
                            _clearGroupHover();
                            return;
                        }
                        var lp = ui.mapToItem(launcher, p.x, p.y);
                        // At a page's edge: the launcher pans or scrolls.
                        if (from === "page" && launcher.dragOver(lp.x, lp.y)) {
                            _clearGroupHover();
                            return;
                        }
                        // Over another icon's centre: it waits to group,
                        // and the icons stay where they are meanwhile.
                        var gt = from === "page" ? launcher.groupTargetAt(lp.x, lp.y) : "";
                        if (gt !== "") {
                            reorderDelay.stop();
                            lastIndex = -1;
                            if (gt !== hoverTarget) {
                                launcher.groupTarget = "";
                                hoverTarget = gt;
                                groupHover.restart();
                            }
                            return;
                        }
                        _clearGroupHover();
                        var tab = launcher.tabAt(lp.x, lp.y);
                        if (tab >= 0 && tab !== launcher.currentPage) {
                            shell.setLauncherLayout(LauncherLayout.move(shell.launcherLayout, appId, tab, -1));
                            launcher.showPage(tab);
                            lastIndex = -1;
                            return;
                        }
                        if (from === "page" && launcher.inPages(lp.x, lp.y)) {
                            var page = LauncherLayout.pageOf(shell.launcherLayout, appId);
                            var idx = launcher.indexAt(lp.x, lp.y);
                            if (page !== launcher.currentPage) {
                                shell.setLauncherLayout(LauncherLayout.move(shell.launcherLayout, appId, launcher.currentPage, idx));
                            } else if (idx >= 0 && idx !== lastIndex) {
                                // The others make room once the icon rests
                                // over a place a moment, so that it can pass
                                // over them on its way to one's centre (a
                                // group; Phoenix: the original made room at
                                // once, having no groups).
                                reorderDelay.restart();
                            }
                            lastIndex = idx;
                        }
                    }
                    Timer {
                        id: reorderDelay
                        interval: Theme.launcherReorderDelay
                        onTriggered: {
                            var l = shell.launcherLayout, page = LauncherLayout.pageOf(l, iconDrag.appId);
                            if (iconDrag.appId !== "" && iconDrag.from === "page" && page === launcher.currentPage
                                    && iconDrag.lastIndex >= 0 && l.pages[page].indexOf(iconDrag.appId) !== iconDrag.lastIndex)
                                shell.setLauncherLayout(LauncherLayout.move(l, iconDrag.appId, page, iconDrag.lastIndex));
                        }
                    }
                    // Put back where it was (Back or Esc after Move).
                    function cancel() {
                        held = false;
                        _clearGroupHover();
                        reorderDelay.stop();
                        launcher.dragDone();
                        appId = "";
                    }
                    function drop(p) {
                        held = false;
                        if (appId === "")
                            return;
                        launcher.dragDone();
                        var l = shell.launcherLayout;
                        var target = launcher.groupTarget;
                        _clearGroupHover();
                        reorderDelay.stop();
                        if (target !== "" && launcher.open && from === "page") {
                            // Onto an icon's centre, held there: a group.
                            shell.setLauncherLayout(LauncherLayout.makeGroup(l, appId, target));
                            appId = "";
                            return;
                        }
                        // Let go before the others made room (or over an
                        // icon's centre before it grouped): in the place
                        // under the finger.
                        var lp = ui.mapToItem(launcher, p.x, p.y);
                        if (from === "page" && launcher.open && !overDock(p) && launcher.inPages(lp.x, lp.y)
                                && launcher.edgeAt(lp.x, lp.y) === "") {
                            var pg = LauncherLayout.pageOf(l, appId), idx = launcher.indexAt(lp.x, lp.y);
                            if (pg === launcher.currentPage && idx >= 0 && l.pages[pg].indexOf(appId) !== idx)
                                l = LauncherLayout.move(l, appId, pg, idx);
                        }
                        if (overDock(p) && LauncherLayout.isGroup(appId)) {
                            // A group stays on its page: the dock holds apps.
                        } else if (overDock(p)) {
                            var q = ui.mapToItem(quickLaunch, p.x, p.y);
                            l = LauncherLayout.addToDock(l, appId, quickLaunch.slotAt(q.x), Theme.quickLaunchMaxItems - 1);
                        } else if (from === "dock") {
                            l = LauncherLayout.removeFromDock(l, appId);
                        }
                        shell.setLauncherLayout(l);
                        appId = "";
                    }

                    AppIcon {
                        id: proxy
                        anchors.centerIn: parent
                        size: Theme.launcherIconSize
                        showLabel: false
                        interactive: false
                        scale: 1.15
                        opacity: 0.9
                    }
                }

                // Deleting an app asks first: the launcher's app info dialog
                // (uiComponents/AppInfoDialog; LauncherObject::appDeleteDecoratorActivated,
                // showAppInfoDialog): "Remove Application?", its title and
                // version, Cancel and Remove (both black: the launcher never set
                // their type), on popup-bg.png over the scrim, fading in over
                // 400 ms and out over 600 ms, linear (fade(), AppInfoDialog.qml:
                // 55-68, with DynamicsSettings' appInfoDialogFadeInTime /
                // FadeOutTime, dynamicssettings.cpp:106-107, dimensionslauncher.cpp:
                // 3223-3224, 3265-3266).
                Item {
                    id: deleteDialog
                    objectName: "deleteDialog"
                    property string appId: ""
                    // "app": Remove Application?; "shortcut": a launch point an
                    // app added, Remove Shortcut? (LauncherObject::
                    // appDeleteDecoratorActivated, dimensionslauncher.cpp:
                    // 3161-3198); "failed": an install that failed, with Try
                    // Again when it can be (Phoenix's stand-in for Software
                    // Manager's list).
                    property string mode: "app"
                    property string shownId: ""
                    anchors.fill: parent
                    visible: opacity > 0
                    opacity: appId !== "" ? 1 : 0
                    readonly property int fadeDuration: appId !== "" ? Theme.appInfoDialogFadeInDuration
                                                                     : Theme.appInfoDialogFadeOutDuration
                    Behavior on opacity { NumberAnimation { duration: deleteDialog.fadeDuration } }
                    z: 1001
                    // What the dialog says, set when it opens.
                    property string titleText: ""
                    property string messageText: ""
                    property bool canRetry: false
                    function ask(id) {
                        canUninstall = false;
                        var e = iconDrag.entry(id);
                        mode = e && e.installState === "failed" ? "failed" : e && e.dynamic ? "shortcut" : "app";
                        shownId = id;
                        titleText = title();
                        messageText = message();
                        var i = info();
                        canRetry = mode === "failed" && !!(i && i.retry);
                        appId = id;
                    }
                    // App Info (the icon menu): the app's title, then its
                    // version, id and size, with Uninstall when it can be
                    // (asking first, as the delete decorator does) and Done.
                    function showInfo(id) {
                        var e = iconDrag.entry(id);
                        if (!e)
                            return;
                        mode = "info";
                        shownId = id;
                        titleText = e.title;
                        var lines = [];
                        if (e.version)
                            lines.push(qsTr("Version %1").arg(e.version));
                        lines.push(qsTr("ID: %1").arg(e.dynamic && e.webAppId ? e.webAppId : id));
                        if (e.size > 0)
                            lines.push(qsTr("Size: %1").arg(shell.formatSize(e.size)));
                        messageText = lines.join("\n");
                        canRetry = false;
                        canUninstall = !!e.removable && !e.installState;
                        appId = id;
                    }
                    // A developer app while Developer Mode is off
                    // (shell.developerAppRefused): Open Developer Mode.
                    function askDeveloper(id, appTitle) {
                        mode = "developer";
                        shownId = id;
                        titleText = qsTr("Developer Mode Is Off");
                        messageText = qsTr("Turn on Developer Mode to use %1.").arg(appTitle || id);
                        canRetry = false;
                        canUninstall = false;
                        appId = id;
                    }
                    property bool canUninstall: false
                    function info() {
                        return shell.source && typeof shell.source.installInfo === "function" ? shell.source.installInfo(shownId) : null;
                    }
                    function title() {
                        return mode === "shortcut" ? qsTr("Remove Shortcut?")
                             : mode === "failed" ? qsTr("Installation Failed") : qsTr("Remove Application?");
                    }
                    // "Calculator - v.3.0.5" (the app's title and version);
                    // "Google (Web)" (the shortcut's title, its app's).
                    function message() {
                        var e = iconDrag.entry(shownId);
                        if (!e)
                            return shownId;
                        if (mode === "shortcut") {
                            var app = iconDrag.entry(e.webAppId);
                            return qsTr("%1 (%2)").arg(e.title).arg(app ? app.title : e.webAppId);
                        }
                        if (mode === "failed") {
                            var i = info();
                            return i && i.reason ? qsTr("%1: %2").arg(e.title).arg(i.reason) : e.title;
                        }
                        var text = e.version ? qsTr("%1 - v.%2").arg(e.title).arg(e.version) : e.title;
                        // An update of a built-in app: removing it brings the built-in one back.
                        return e.builtinVersion ? text + "\n" + qsTr("The built-in version %1 comes back.").arg(e.builtinVersion) : text;
                    }
                    function remove() {
                        var id = deleteDialog.appId;
                        deleteDialog.appId = "";
                        if (mode === "failed") {
                            if (shell.source && typeof shell.source.dismissInstall === "function")
                                shell.source.dismissInstall(id);
                            return;
                        }
                        // An update of a built-in app keeps its place: the built-in one comes back.
                        var e = iconDrag.entry(id);
                        if (!(e && e.builtinVersion))
                            shell.setLauncherLayout(mode === "shortcut" ? LauncherLayout.drop(shell.launcherLayout, id)
                                                                        : LauncherLayout.remove(shell.launcherLayout, id));
                        if (shell.source && typeof shell.source.removeApp === "function")
                            shell.source.removeApp(id);
                    }
                    function retry() {
                        var id = deleteDialog.appId;
                        deleteDialog.appId = "";
                        if (shell.source && typeof shell.source.retryInstall === "function")
                            shell.source.retryInstall(id);
                    }
                    Rectangle { anchors.fill: parent; color: "#80000000" }
                    MouseArea { anchors.fill: parent; enabled: deleteDialog.appId !== ""; onClicked: deleteDialog.appId = "" }
                    // AppInfoDialog.qml: 320 + 2 x 11 wide; 11 px edge, 6 px margins,
                    // 4 px top offset; title 18 px bold, message 14 px bold;
                    // buttons 52 px, the full width.
                    ArtBorderImage {
                        id: appInfoDialog
                        readonly property real edge: Theme.px(11)
                        readonly property real margin: Theme.px(6)
                        anchors.centerIn: parent
                        width: Math.min(parent.width, Theme.px(320) + 2 * edge)
                        height: dialogColumn.height + 2 * edge + 2 * margin + Theme.px(4)
                        source: Theme.asset("popup-bg.png")
                        border { left: Theme.artBorder(35, source); right: Theme.artBorder(35, source); top: Theme.artBorder(40, source); bottom: Theme.artBorder(40, source) }
                        MouseArea { anchors.fill: parent }
                        Column {
                            id: dialogColumn
                            x: appInfoDialog.edge + appInfoDialog.margin
                            y: appInfoDialog.edge + appInfoDialog.margin + Theme.px(4)
                            width: parent.width - 2 * x
                            spacing: appInfoDialog.margin
                            Text {
                                objectName: "deleteDialogTitle"
                                width: parent.width
                                wrapMode: Text.Wrap
                                text: deleteDialog.titleText
                                color: "#FFFFFF"
                                font.family: Theme.fontFamily
                                font.pixelSize: Theme.fontPx(18)
                                font.bold: true
                            }
                            Text {
                                objectName: "deleteDialogMessage"
                                width: parent.width
                                wrapMode: Text.Wrap
                                text: deleteDialog.messageText
                                color: "#FFFFFF"
                                font.family: Theme.fontFamily
                                font.pixelSize: Theme.fontPx(14)
                                font.bold: true
                            }
                            Column {
                                width: parent.width
                                ActionButton {
                                    objectName: "deleteDialogCancel"
                                    width: parent.width
                                    height: Theme.px(52)
                                    caption: deleteDialog.mode === "info" ? qsTr("Done") : qsTr("Cancel")
                                    onAction: deleteDialog.appId = ""
                                }
                                ActionButton {
                                    objectName: "deleteDialogUninstall"
                                    width: parent.width
                                    height: Theme.px(52)
                                    visible: deleteDialog.mode === "info" && deleteDialog.canUninstall
                                    caption: iconDrag.entry(deleteDialog.shownId) && iconDrag.entry(deleteDialog.shownId).dynamic ? qsTr("Remove") : qsTr("Uninstall")
                                    onAction: deleteDialog.ask(deleteDialog.shownId)
                                }
                                ActionButton {
                                    objectName: "deleteDialogRetry"
                                    width: parent.width
                                    height: Theme.px(52)
                                    visible: deleteDialog.canRetry
                                    caption: qsTr("Try Again")
                                    onAction: deleteDialog.retry()
                                }
                                ActionButton {
                                    objectName: "deleteDialogRemove"
                                    width: parent.width
                                    height: Theme.px(52)
                                    visible: deleteDialog.mode !== "info" && deleteDialog.mode !== "developer"
                                    caption: qsTr("Remove")
                                    onAction: deleteDialog.remove()
                                }
                                ActionButton {
                                    objectName: "deleteDialogDevMode"
                                    width: parent.width
                                    height: Theme.px(52)
                                    visible: deleteDialog.mode === "developer"
                                    affirmative: true
                                    caption: qsTr("Open Developer Mode")
                                    onAction: {
                                        deleteDialog.appId = "";
                                        shell.launch("org.webosphoenix.settings", { page: "devmode" });
                                    }
                                }
                            }
                        }
                    }
                }

                // The share sheet the icon menu's Share opens (shell.shareApp):
                // its page, see-through but for the sheet, over everything
                // here until it closes itself.
                Item {
                    id: shareHost
                    objectName: "shareHost"
                    property string windowKey: ""
                    anchors.fill: parent
                    z: 1002
                    visible: windowKey !== ""
                    MouseArea { anchors.fill: parent; enabled: shareHost.visible }
                    Item {
                        id: shareContent
                        anchors.fill: parent
                    }
                    onWindowKeyChanged: Qt.callLater(attach)
                    function attach() {
                        var w = windowKey !== "" && shell.source ? shell.source.windowFor(windowKey) : null;
                        if (!w)
                            return;
                        w.parent = shareContent;
                        w.x = 0;
                        w.y = 0;
                        w.width = Qt.binding(function() { return shareContent.width; });
                        w.height = Qt.binding(function() { return shareContent.height; });
                        w.visible = true;
                        if (typeof w.focusPage === "function")
                            w.focusPage();
                    }
                }

                JustType {
                    id: justType
                    anchors.fill: parent
                    bottomInset: notes.negativeSpace
                    apps: shell.source ? shell.source.apps : null
                    source: shell.source
                    appShown: (entry) => shell.developerShown(entry)
                    onLaunchRequested: (appId) => shell.openApp(appId)
                    onCloseRequested: { justType.open = false; shell.forceActiveFocus(); }
                    onCopied: (text) => clipboardClient.record(text, "com.palm.systemui")
                }

                // The Assistant over everything here (held launcher button).
                AssistantOverlay {
                    id: assistantView
                    anchors.fill: parent
                    z: 1003
                    source: shell.source
                    dictation: shell.dictation
                    speech: shell.speech
                    locked: shell.locked
                    // Settings > Assistant > Keep listening.
                    voiceWaitMs: (shell.assistantSettings && shell.assistantSettings.voiceWait > 0 ? shell.assistantSettings.voiceWait : 45) * 1000
                    // Over the lock screen it blurs nothing: the apps
                    // behind the lock stay hidden (the lock screen shows
                    // through the dim instead).
                    backdrop: shell.locked ? null : sceneBackdrop
                    bottomInset: notes.negativeSpace
                    appIcon: {
                        var a = quickLaunch.entry("org.webosphoenix.assistant");
                        return a && a.icon ? a.icon : "";
                    }
                    onCloseRequested: shell.closeAssistant()
                    onUnlockNeeded: (text) => { shell._afterUnlock = { text: text, time: Date.now() }; }
                    // The app button: the view goes, the app comes up on
                    // this conversation (the one in use without one yet).
                    onAppRequested: (threadId) => {
                        shell.closeAssistant();
                        shell.launch("org.webosphoenix.assistant", threadId !== "" ? { threadId: threadId } : null);
                    }
                }

                // Phones round the corners of a maximized app (MenuWindowManager.cpp:126-146).
                // The phone's screen corners: always at the positive space's
                // corners (card view, launcher, Just Type too), hidden only while
                // a full-screen card covers the screen (MenuWindowManager.cpp:
                // 126-146, 492-517; CardWindow::enableFullScreen /
                // disableFullScreen, CardWindow.cpp:1274-1312). Under the lock
                // screen (TopLevelWindowManager), over the overlays.
                Item {
                    id: screenCorners
                    objectName: "screenCorners"
                    anchors.fill: parent
                    anchors.topMargin: Theme.statusBarHeight
                    anchors.bottomMargin: notes.negativeSpace
                    visible: !Theme.tablet && !shell.fullScreen
                    Image { anchors.left: parent.left; anchors.top: parent.top; width: Theme.screenCornerSize; height: width; source: Theme.asset("wm-corner-top-left.png") }
                    Image { anchors.right: parent.right; anchors.top: parent.top; width: Theme.screenCornerSize; height: width; source: Theme.asset("wm-corner-top-right.png") }
                    Image { anchors.left: parent.left; anchors.bottom: parent.bottom; width: Theme.screenCornerSize; height: width; source: Theme.asset("wm-corner-bottom-left.png") }
                    Image { anchors.right: parent.right; anchors.bottom: parent.bottom; width: Theme.screenCornerSize; height: width; source: Theme.asset("wm-corner-bottom-right.png") }
                }

                LockScreen {
                    id: lockScreen
                    objectName: "lockScreen"
                    anchors.fill: parent
                    system: shell.system
                    source: shell.source
                    wallpaper: shell.wallpaper
                    incomingCall: notes.incomingCall
                    alertShown: notes.alertShown
                    alertHeight: notes.alertHeight
                    notifications: notes.model
                    bannerActive: notes.bannerActive
                    bannerText: notes.bannerText
                    bannerColor: notes.bannerColor
                    bannerGlyph: notes.bannerGlyph
                    bannerIcon: notes.bannerIcon
                    bannerOpacity: notes.bannerOpacity
                    bannerAppId: notes.bannerAppId
                    emergencyAvailable: shell.emergencyAvailable
                    biometric: shell.biometric
                    onUnlockRequested: shell.unlock()
                    onEmergencyRequested: shell.openEmergency()
                    // Typing opened the panel (type to unlock): the screen
                    // comes on to show it, off or dimmed.
                    onWakeRequested: backlight.turnOn()
                    // Each banner said as the lock screen shows it (its
                    // privacy settings); the notification bar says nothing
                    // while locked.
                    Connections {
                        target: notes
                        function onBannerStarted() { lockScreen.announceBanner(); }
                    }
                }

                // Over the lock screen, under the status bar and the alerts. The
                // TouchPad release put the emergency window manager under the
                // lock window, "temporarily demoted" for full-screen Flash
                // (WindowServerLuna.cpp:163-169); before that it stood above it,
                // which an emergency call from the lock screen needs.
                EmergencyWindow {
                    id: emergencyWindow
                    objectName: "emergencyWindow"
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.topMargin: Theme.statusBarHeight
                    anchors.bottom: parent.bottom
                    anchors.bottomMargin: shell.locked ? 0 : notes.negativeSpace
                    source: shell.source
                }
            }

            // Dock mode, over the screen it hides, under the status bar, the
            // alerts and the menus (DockModeWindowManager; the dashboard
            // window manager went on top of it, reorderWindowManagersForDockMode).
            // The exhibition fills the positive space.
            DockMode {
                id: dockLayer
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.topMargin: Theme.statusBarHeight
                anchors.bottom: parent.bottom
                anchors.bottomMargin: notes.negativeSpace
                visible: shell.dockMode || shell._dockTransition
                source: shell.source
                system: shell.system
                running: backlight.on
                wallpaper: shell.system && shell.system.dockWallpaper !== undefined ? shell.system.dockWallpaper : ""
                puckId: shell.system && shell.system.puckId ? shell.system.puckId : ""
                fixedTime: shell.system && shell.system.fixedTime ? shell.system.fixedTime : null
                twelveHourClock: !(shell.system && shell.system.twentyFourHour)
                formatLocale: LocaleFormat.formatTag(shell.system ? shell.system.localeInfo : null)
            }

            // The volume keys' indicator, centred in the positive space;
            // over the lock screen too (where the original left it to do,
            // LockWindow::slotTransientAlertActivated).
            VolumeIndicator {
                id: volumeIndicator
                anchors.horizontalCenter: parent.horizontalCenter
                y: Math.round((Theme.statusBarHeight + parent.height - (shell.locked ? 0 : notes.negativeSpace) - height) / 2)
            }

            StatusBar {
                id: statusBar
                objectName: "statusBar"
                visible: !shell.fullScreen
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                system: shell.system
                batteryPercent: shell.tweak("batteryPercent")
                // Whenever the microphone is open: recording, or (subtly)
                // listening for "Hey Phoenix".
                microphone: !shell.dictation ? "" : shell.dictation.listening ? "on" : shell.dictation.standingBy ? "standby" : ""
                // SystemUiController::updateStatusBarTitle: Just Type, then the
                // launcher ("Launcher", com.palm.launcher's title; not actionable),
                // then the maximized app; else the carrier. Just Type's title
                // opens its app menu (Preferences, Help) when it is the
                // original page (JustType.js); the built-in stand-in has none.
                // Dock mode (StatusBar::TypeDockMode): the exhibition's
                // title, "Choose an App" while its menu is open, which the
                // title opens (DockModeMenuManager::activateAppMenu).
                readonly property string _mode: shell.dockMode || shell._dockTransition ? "dock" : shell.locked || shell.firstUse ? "" : justType.open ? "justtype"
                    : launcher.open ? "launcher" : cards.maximized ? "app" : ""
                title: _mode === "dock" ? (dockLayer.menuOpen ? qsTr("Choose an App") : dockLayer.currentTitle)
                     : _mode === "justtype" ? qsTr("Just Type") : _mode === "launcher" ? qsTr("Launcher")
                     : _mode === "app" ? cards.currentTitle
                     // In airplane mode the carrier's name says so
                     // (StatusBarServicesConnector.cpp:947-952).
                     : !shell.system ? "" : shell.system.airplaneMode ? qsTr("Airplane Mode") : shell.system.carrier
                titleBorder: _mode !== ""
                titleActionable: _mode === "app" || _mode === "dock"
                                 || (_mode === "justtype" && justType.surface !== null
                                     && !!shell.source && typeof shell.source.justTypeAppMenu === "function")
                // A maximized app's own colour (setWindowProperties
                // statusBarColor; SystemUiController.cpp:820-827), faded to
                // over 300 ms (StatusBar::setBackgroundColor). Tablets only.
                fillColor: _mode === "justtype" || _mode === "launcher" ? Theme.statusBarLauncherFill
                         : _mode === "app" && cards.currentStatusBarColor !== "" ? cards.currentStatusBarColor
                         : Theme.statusBarFill
                systemMenuOpen: systemMenu.open
                cutouts: shell._barAngle === 0 ? shell.topCutouts : []
                cornerRadius: shell.displayCornerRadius
                lockScreen: shell.locked && !shell.dockMode && !shell._dockTransition
                filled: cards.maximized || launcher.open || justType.open || shell.dockMode || shell._dockTransition
                onSystemMenuRequested: {
                    if ((shell.locked && !shell.dockMode) || shell.firstUse)
                        return;
                    // One menu at a time (DockModeMenuManager::activateSystemMenu).
                    dockLayer.appMenu.open = false;
                    systemMenu.open = !systemMenu.open;
                }
                onAppMenuRequested: {
                    // Dock mode: its app menu (StatusBar::slotAppMenuMenuAction,
                    // signalDockModeMenuStateChanged); the system menu closes.
                    if (shell.dockMode) {
                        systemMenu.open = false;
                        dockLayer.appMenu.open = !dockLayer.appMenu.open;
                        return;
                    }
                    if (_mode === "justtype") {
                        shell.source.justTypeAppMenu();
                        return;
                    }
                    if (!cards.maximized || !shell.source || typeof shell.source.appMenu !== "function")
                        return;
                    if (siteMenu.open) {
                        siteMenu.open = false;
                        return;
                    }
                    if (shell.source.appMenu(cards.currentUid) === false && typeof shell.source.siteState === "function") {
                        // A site: the shell's menu (SiteMenu).
                        var st = shell.source.siteState(cards.currentUid);
                        if (st) {
                            siteMenu.canGoBack = st.canGoBack;
                            siteMenu.canGoForward = st.canGoForward;
                            siteMenu.url = st.url;
                            siteMenu.open = true;
                        }
                    }
                }
            }

            Notifications {
                fullScreen: shell.fullScreen
                // The phone's active-call banner (the window source's).
                activeCall: shell.source && shell.source.activeCallBanner !== undefined ? shell.source.activeCallBanner : null
                locked: shell.locked && !shell.dockMode
                lockAlertHost: lockScreen.alertHost
                id: notes
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: statusBar.bottom
                anchors.bottom: parent.bottom
                model: shell.source ? shell.source.notifications : null
                onDismissRequested: (index) => shell.source.dismissNotification(index)
                // A stack's top layer swiped away (a source without stacks:
                // the row).
                onLayerPopRequested: (index) => {
                    if (typeof shell.source.popNotificationLayer === "function")
                        shell.source.popNotificationLayer(index);
                    else
                        shell.source.dismissNotification(index);
                }
                onActivated: (appId, params) => {
                    var p = null;
                    try { p = params ? JSON.parse(params) : null; } catch (e) { p = null; }
                    shell.launch(appId, p);
                }
                source: shell.source
                backdrop: sceneBackdrop
                // Locked: only its lock-screen alert shows (Notifications.locked).
                screenHeight: ui.height
                statusBarRightInset: statusBar.systemGroupWidth
            }

            SiteMenu {
                id: siteMenu
                anchors.fill: parent
                onCloseRequested: siteMenu.open = false
                onAction: (name) => shell.source.siteAction(cards.currentUid, name)
                onCopied: (text) => clipboardClient.record(text, shell._appIdOf(cards.currentUid))
                onOpenChanged: shell._overlayFocus(open)
                Connections {
                    target: cards
                    function onMaximizedChanged() { if (!cards.maximized) siteMenu.open = false; }
                }
            }

            SystemMenu {
                id: systemMenu
                objectName: "systemMenu"
                backdrop: sceneBackdrop
                anchors.fill: parent
                system: shell.system
                source: shell.source
                killSwitchHeld: deviceKeys.held
                // Dock mode's menu is the restricted one (DockModeMenuManager.cpp:142).
                restricted: shell.dockMode
                // The positive space, plus 10 (SystemMenu.cpp:945-953).
                availableHeight: ui.height - Theme.statusBarHeight - notes.negativeSpace + Theme.px(10)
                onCloseRequested: systemMenu.open = false
                onLaunchRequested: (appId, params) => shell.launch(appId, params)
                // Keyboard navigation: the menu has the keyboard while open
                // (the app's page would take the keys), then hands it back.
                onOpenChanged: shell._overlayFocus(open)
            }

            // The virtual keyboard, above everything (InputWindowManager is the
            // top window manager, WindowServerLuna.cpp:133-136, 171-172). It
            // slides with the negative space (InputWindowManager::
            // slotNegativeSpaceChanged, InputWindowManager.cpp:131-139).
            // The keyboard's microphone (Text Assist, GAPS V2).
            Dictation {
                id: dictationEngine
                command: shell.dictationCommand
                inputFiles: shell.dictationInputFiles
                wakeCommand: shell.wakeWordCommand
            }
            // The Assistant's on-device model (llama.cpp's llama-server) and
            // speech (docs/M6-PLAN.md F3), lent to the runtime's
            // org.webosphoenix.assistant and org.webosphoenix.tts through
            // the window source ("assistant" host messages).
            LocalModels {
                id: localModelsEngine
                modelsDir: shell.localModelsDir
                serverCommand: shell.llamaServerCommand
            }
            // The index's (Search your phone): llama-server --embedding, one
            // thread (a background job; on a busy 4-core computer one thread
            // embedded a passage in 0.5 s and a query in 50 ms, two in 2-3.6 s
            // and 0.1-0.3 s: services/index/device.js),
            // and --mmproj with the vision and audio encoders when pictures
            // and recordings are embedded (SimWindowSource "index" ensure
            // sets mmproj). After these come LocalModels' own arguments.
            LocalModels {
                id: indexModelsEngine
                property string mmproj: ""
                modelsDir: shell.localModelsDir !== "" ? shell.localModelsDir + "/index" : ""
                builtInDirs: []
                serverCommand: (shell.llamaServerCommand.length ? [shell.llamaServerCommand[0]] : ["llama-server"])
                               .concat(["--embedding", "-t", "1"]).concat(mmproj !== "" ? ["--mmproj", mmproj] : [])
            }
            Speech {
                id: speechEngine
                command: shell.speechCommand
            }
            // The apps' approval (com.webosphoenix.biometric authenticate):
            // over everything in the UI but the virtual keyboard, which a
            // password is typed on, and the tablet's bezel and the
            // keyboard button (whose swipe and tap it answers itself: the
            // swipe waits, gestureUp). In the UI root, it turns with it.
            BiometricSheet {
                id: biometricSheet
                objectName: "biometricSheet"
                anchors.fill: parent
                biometric: shell.biometric
                source: shell.source
                locked: shell.locked || shell.firstUse
                keyboardHeight: shell._imeOwnsSpace ? notes.negativeSpace : 0
                onShownChanged: Qt.callLater(shell._sheetFocus)
            }
            Connections {
                target: biometricSheet.panel
                function onInputClientChanged() { Qt.callLater(shell._updateImeClient); }
            }

            VirtualKeyboard {
                id: ime
                objectName: "virtualKeyboard"
                dictation: shell.dictation
                tablet: shell.tablet
                // Settings > Text Assist > Number row: true, false, or null
                // (unset: the form factor's own, on for the tablet).
                numberRow: shell.tweak("numberRow")
                // The tablet's keyboard size (Settings > Text Assist >
                // Keyboard size, or the hide key's long press): kept by the
                // system (x_palm_virtualkeyboard_settings "keyboard size").
                keyboardSize: shell.system && typeof shell.system.keyboardSize === "number" ? shell.system.keyboardSize : 0
                onKeyboardSizeSelected: (size) => { if (shell.system && shell.system.keyboardSize !== undefined) shell.system.keyboardSize = size; }
                // Settings > Text Assist > Keyboard style: "auto", "black", "touchpad".
                keyboardStyle: shell.tweak("keyboardStyle")
                pixelScale: Theme.keyboardScale
                availableWidth: ui.width
                availableHeight: ui.height
                y: ui.height - notes.negativeSpace
                // Out of the way of a popup alert only where the alert has
                // the negative space: the phone's takes it (DWMStateAlertOpen::
                // onEntry, DashboardWindowManagerStates.cpp:103-107). The
                // tablet's is drawn at the top right (:97) and leaves the
                // space to the keyboard, which shows whenever it has some
                // (InputWindowManager::slotNegativeSpaceChanged,
                // InputWindowManager.cpp:107-114): hidden there, it left its
                // space empty under Just Type and the apps. (Over the lock
                // screen, whose alert is centred, it still gives way.)
                visible: shell.virtualKeyboard && shell._imeOwnsSpace && notes.negativeSpace > 0
                         && !(notes.alertShown && (!notes.overlay || notes.locked))
                acceptingInput: shell._imeOpened
                // The simulator's host (KeyboardHost; on a device the Maliit
                // input method is the keyboard's): the field is in this
                // process, and the keys reach it as key events and input
                // method commits.
                host: KeyboardHost {
                    function sendKey(key, modifiers) {
                        var t = shell._imeTarget();
                        if (t)
                            KeyInjector.sendImeKey(t, key, modifiers);
                    }
                    function commitText(text) {
                        // The meta key held: c, x, v and a are Edit commands.
                        var meta = { c: "copy", x: "cut", v: "paste", a: "selectAll" }[String(text).toLowerCase()];
                        if (gesture.metaHeld && meta) {
                            shell.metaEdit(meta);
                            return;
                        }
                        var t = shell._imeTarget();
                        if (t)
                            KeyInjector.commitText(t, text);
                    }
                    function setPreedit(text) {
                        var t = shell._imeTarget();
                        if (t)
                            KeyInjector.setPreedit(t, text);
                    }
                    function hideKeyboard() { shell.hideKeyboard(); }
                    function feedback(name) { shell.sounds.feedback(name); }
                    // slotKeyboardHeightChanged: at once.
                    function panelHeight(height) {
                        if (shell._imeOpened)
                            shell._setKeyboardSpace(height, true);
                    }
                    function surroundingText() { return shell._imeSurroundingText(); }
                }
                // VirtualKeyboardPreferences TapSounds: "Keyboard clicks".
                tapSounds: !shell.system || shell.system.tapSounds !== false
                // Settings > Text Assist.
                readonly property var _assistPrefs: shell.system && shell.system.textAssist ? shell.system.textAssist : ({})
                textSuggestions: _assistPrefs.suggestions !== false
                autoCorrect: _assistPrefs.autoCorrect !== false
                swipeTyping: _assistPrefs.swipe !== false
                userShortcuts: _assistPrefs.shortcuts || ({})
                shortcutsOn: _assistPrefs.shortcutsOn !== false
                spaces2period: _assistPrefs.spaces2period !== false
                emojiSuggestions: _assistPrefs.emojiSuggestions !== false
                forgetWordsAt: _assistPrefs.forgetWords || 0
                // Settings > Text Assist > Personal Dictionary; "Add" in the
                // candidate bar goes back to the system (x_palm_textinput.userWords).
                userWords: _assistPrefs.userWords || []
                removedWords: _assistPrefs.removedWords || ({})
                onDictionaryWordAdded: (word) => { if (shell.system && shell.system.addDictionaryWord) shell.system.addDictionaryWord(word); }
                // Settings > Text Assist > Keyboards, and the one in use: the
                // language key's choice goes back to the system (kept as
                // x_palm_virtualkeyboard_settings).
                keyboards: shell.system && shell.system.keyboards && shell.system.keyboards.length ? shell.system.keyboards
                                                                                                  : [{ layout: "qwerty", language: "en" }]
                keyboard: shell.system && shell.system.keyboard ? shell.system.keyboard : ({ layout: "qwerty", language: "en" })
                onKeyboardSelected: (k) => { if (shell.system && shell.system.keyboard !== undefined) shell.system.keyboard = k; }
                // Settings > Text Assist > Keyboards (GAPS V7): the keyboards
                // installed and the one in use; the globe key picks another.
                installedKeyboards: shell.system && shell.system.installedKeyboards && shell.system.installedKeyboards.length
                                    ? shell.system.installedKeyboards : ["classic"]
                keyboardId: shell.system && shell.system.keyboardId ? shell.system.keyboardId : "classic"
                onKeyboardChosen: (id) => { if (shell.system && shell.system.keyboardId !== undefined) shell.system.keyboardId = id; }
                // The clipboard key and the clip strip (M6 F2).
                clipboard: clipboardClient
                onImagePasteRequested: (clip) => shell._pasteImage(clip)
                onShownChanged: if (shown) clipboardClient.refreshSettings()
            }
            Connections {
                target: notes
                function onNegativeSpaceChanged() {
                    if (!shell._imeOpened && notes.negativeSpace === notes.negativeSpaceTarget)
                        shell._imeOwnsSpace = false;
                }
            }

            // Tablet: a flick up from the bottom edge does what the phone's gesture
            // area swipe-up does (SystemUiController::handleScreenEdgeFlickGesture,
            // SystemUiController.cpp:2041-2121); with the keyboard up it must travel
            // at least 60 px (kFlickMinimumYLengthWithKeyboardUp, :72). The TouchPad's
            // panel reported the flick from its bezel; here a thin strip along the
            // bottom edge starts it.
            MouseArea {
                id: bezel
                objectName: "bezelSwipe"
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                height: Theme.bezelEdgeHeight
                // With the gesture bar its swipe up does this.
                enabled: shell.tablet && (!shell.locked || shell.dockMode) && Theme.gestureAreaHeight === 0
                preventStealing: true
                property real sx
                property real sy
                onPressed: (m) => { sx = m.x; sy = m.y; }
                onReleased: (m) => {
                    var dy = sy - m.y;
                    var min = shell.keyboardOpen ? Theme.px(Theme.bezelFlickMinimumWithKeyboard) : Theme.px(Theme.bezelFlickMinimum);
                    if (dy >= min && dy > Math.abs(m.x - sx))
                        shell.gestureUp();
                }
            }

            // A hardware keyboard attached and a field with the focus: the
            // button that brings the virtual keyboard up (KeyboardButton),
            // in the UI as it is turned, clear of the notification area.
            KeyboardButton {
                id: keyboardButton
                anchors.fill: parent
                shown: shell.virtualKeyboard && shell.hardwareKeyboard && shell.imeClient !== null && !shell._imeOpened
                       && !shell.locked && shell.tweak("keyboardButton") !== false
                topInset: shell.fullScreen ? 0 : Theme.statusBarHeight
                side: shell.tweak("keyboardButtonSide")
                fraction: shell.tweak("keyboardButtonY")
                keepOut: notes.occupiedRects.map(function (r) { return Qt.rect(r.x + notes.x, r.y + notes.y, r.width, r.height); })
                onActivated: shell.showVirtualKeyboard()
                onPlaceChosen: (side, fraction) => shell.setTweaks({ keyboardButtonSide: side, keyboardButtonY: fraction })
                onHideRequested: shell.hideKeyboardButton()
            }
        }

        UiRotation {
            id: uiRotation
            objectName: "uiRotation"
            anchors.fill: parent
            ui: shell.uiRoot
            uiRotates: shell.uiRotates
            deviceOrientation: shell.system && shell.system.deviceOrientation !== undefined ? shell.system.deviceOrientation : "up"
            rotationLock: shell.rotationLock
            screenLocked: shell.locked
            fingerDown: fingers.active
            okToResize: shell.okToResizeUi
            // Cards off screen resize after the turn (rotatePendingWindows,
            // WindowServer.cpp:1990, 2084): only those on screen as it turns.
            onRotationStarting: cards.queueFlips()
            onRotationComplete: cards.rotatePendingWindows()
        }
    }

    // ---- Clipboard history (org.webosphoenix.clipboard, M6 F2) ----------------------
    ClipboardClient {
        id: clipboardClient
        source: shell.source
        locked: shell.locked
        titleOf: function (appId) { return shell._appTitle(appId); }
        onOpenAppRequested: {
            shell.hideKeyboard();
            shell.launch("org.webosphoenix.clipboard");
        }
    }
    readonly property alias clipboard: clipboardClient
    function _appIdOf(uid) {
        var w = uid && source && typeof source.windowFor === "function" ? source.windowFor(uid) : null;
        return w && w.appId ? String(w.appId) : "";
    }
    function _appTitle(appId) {
        var apps = source ? source.apps : null;
        if (!apps || !appId)
            return "";
        for (var i = 0; i < apps.count; ++i) {
            var a = apps.get(i);
            if (a.appId === appId)
                return a.title;
        }
        return appId === "com.palm.systemui" ? qsTr("System") : "";
    }
    // A picture from the clip strip: into the page's editable element (no
    // IME commit carries one); a plain text field takes none.
    function _pasteImage(clip) {
        var c = imeClient;
        if (!c || c.kind !== "web" || !source)
            return;
        var w = c.uid === "justtype" ? null : (typeof source.windowFor === "function" ? source.windowFor(c.uid) : null);
        if (w && w.runScript)
            w.runScript("window.__phoenixRuntime && __phoenixRuntime.clipboard && __phoenixRuntime.clipboard.insertImage("
                        + JSON.stringify(String(clip.image || "")) + ")");
    }

    // The text around the cursor in the keyboard's field, {text, cursor}
    // (GAPS V3), as an input method asks a field (ImSurroundingText,
    // ImCursorPosition): a text field of the shell's tells its text and
    // cursor; a web page's field answers Qt's input method query while its
    // view has the focus (Chromium reports the text around the selection;
    // KeyInjector asks: QML cannot call QInputMethod::queryFocusObject).
    function _imeSurroundingText() {
        var c = imeClient;
        if (!c)
            return null;
        if (c.kind === "item")
            return c.item.text !== undefined && c.item.cursorPosition !== undefined
                ? { text: String(c.item.text), cursor: c.item.cursorPosition } : null;
        var t = _imeTarget();
        var s = t ? KeyInjector.surroundingText(t) : null;
        return s && typeof s.text === "string" && typeof s.cursor === "number" ? s : null;
    }

    // What the keyboard's keys go to: the focused text field, or the web
    // view whose page has the field (the window source's inputTarget).
    function _imeTarget() {
        var c = imeClient;
        if (!c)
            return null;
        if (c.kind === "item")
            return c.item;
        return source && typeof source.inputTarget === "function" ? source.inputTarget(c.uid) : null;
    }

    // The gesture bar, along the bottom of a screen-sized frame turned as
    // the UI is, so its swipes read in the UI's directions.
    Item {
        id: gestureFrame
        anchors.centerIn: parent
        width: shell._barAngle % 180 === 0 ? parent.width : parent.height
        height: shell._barAngle % 180 === 0 ? parent.height : parent.width
        rotation: shell._barAngle

        GestureArea {
            id: gesture
            objectName: "gestureBar"
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            height: Theme.gestureAreaHeight
            visible: height > 0
            onUp: shell.gestureUp()
            onDown: shell.gestureDown()
            onBack: shell.gestureBack()
            onForward: shell.gestureForward()
            onPrevious: shell.gestureSwitchApp(true)
            onNext: shell.gestureSwitchApp(false)
            advancedGestures: !!shell.system && shell.system.advancedGestures !== false
            // The wave launcher (Settings > Advanced): not over the lock
            // screen, First Use, dock mode or the launcher.
            waveLauncher: shell.tweak("waveLauncher") && !shell.locked && !shell.firstUse && !shell.dockMode && !launcher.open
            onWaveStarted: (x, y) => {
                var p = gesture.mapToItem(waveView, x, y);
                shell.openWave(p.x, p.y);
            }
            onWaveMoved: (x, y) => {
                var p = gesture.mapToItem(waveView, x, y);
                waveView.track(p.x, p.y);
            }
            // Let go on the wave: that app; far above it: the swipe up it
            // also was; else nothing.
            onWaveEnded: (x, y) => {
                var p = gesture.mapToItem(waveView, x, y);
                if (!waveView.finish(p.x, p.y) && p.y < waveView.waveTop - waveView.iconSize)
                    shell.gestureUp();
            }
            onWaveCanceled: waveView.cancel()
            lit: cards.maximized && !shell.locked
            onTapped: shell.gestureTap()
            // With the keyboard up, hold and slide to move the cursor.
            cursorControl: ime.visible
            onCursorStep: (direction) => {
                var t = shell._imeTarget();
                if (t)
                    KeyInjector.sendImeKey(t, direction < 0 ? Qt.Key_Left : Qt.Key_Right, Qt.NoModifier);
            }
        }
    }

    // A finger on the screen holds a turn back (WindowServer::viewportEvent,
    // WindowServer.cpp:755-761). Above everything, it only watches: the
    // touch goes on to whatever is under it.
    Item {
        anchors.fill: parent
        z: 10000
        PointHandler {
            id: fingers
        }
    }

    // The shortcuts, listed while their modifier is held a second.
    Timer {
        id: sheetDelay
        interval: 1000
        onTriggered: shortcutSheet.shown = true
    }
    ShortcutSheet {
        id: shortcutSheet
        z: 99997
        scheme: shell.keyboardShortcuts
        shortcuts: systemKeys.shortcuts
        anchors.centerIn: parent
    }

    // Sticky keys: the modifiers waiting for the next key, and in bold
    // the ones locked down, in a chip above the gesture bar.
    Rectangle {
        id: stickyChip
        objectName: "stickyModifiers"
        readonly property int mods: shell.keyboardAccess.latchedModifiers | shell.keyboardAccess.lockedModifiers
        function names(m) {
            var out = [];
            if (m & Qt.ShiftModifier) out.push("Shift");
            if (m & Qt.ControlModifier) out.push(Qt.platform.os === "osx" ? "⌘" : "Ctrl");
            if (m & Qt.AltModifier) out.push(Qt.platform.os === "osx" ? "Option" : "Alt");
            if (m & Qt.MetaModifier) out.push(Qt.platform.os === "osx" ? "Control" : "Super");
            return out;
        }
        z: 99996
        visible: mods !== 0
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: Theme.gestureAreaHeight + Theme.px(12)
        width: chipText.implicitWidth + Theme.px(24)
        height: Theme.px(30)
        radius: height / 2
        color: "#d0202020"
        border.color: "#60ffffff"
        Text {
            id: chipText
            objectName: "stickyModifiersText"
            anchors.centerIn: parent
            textFormat: Text.StyledText
            color: Theme.text
            font.family: Theme.fontFamily
            font.weight: Theme.textWeight
            font.pixelSize: Theme.fontPx(15)
            text: {
                var locked = shell.keyboardAccess.lockedModifiers;
                return stickyChip.names(stickyChip.mods).map(function (n, i) {
                    var all = stickyChip.names(locked);
                    return all.indexOf(n) >= 0 ? "<b><u>" + n + "</u></b>" : n;
                }).join("  ");
            }
        }
    }

    // The reticle: penindicator-ripple.png where a tap lands, growing to
    // one and a half times as it fades over 200 ms (WindowServer::
    // gestureEvent, ReticleItem::startAt; lunaAnimations.conf Reticle).
    Image {
        id: reticle
        objectName: "reticle"
        z: 99998
        source: Theme.asset("penindicator-ripple.png")
        width: Theme.artWidth(source)
        height: Theme.artHeight(source)
        visible: false
        function startAt(x, y) {
            reticleAnim.stop();
            reticle.x = x - width / 2;
            reticle.y = y - height / 2;
            reticle.opacity = 1;
            reticle.scale = 1;
            reticle.visible = true;
            reticleAnim.start();
        }
        SequentialAnimation {
            id: reticleAnim
            ParallelAnimation {
                NumberAnimation { target: reticle; property: "opacity"; from: 1; to: 0; duration: Theme.reticleDuration }
                NumberAnimation { target: reticle; property: "scale"; from: 1; to: 1.5; duration: Theme.reticleDuration }
            }
            PropertyAction { target: reticle; property: "visible"; value: false }
        }
    }

    // Touch to Share (the window source's touchToShare*): the glow while a
    // phone is in range, and its tone as an app's data is sent (CardView
    // throws the card).
    TouchToShareGlow {
        anchors.fill: parent
        z: 99997
        angle: shell.homeButtonAngle
        active: !!(shell.source && shell.source.touchToShareInRange)
    }
    Connections {
        target: shell.source
        ignoreUnknownSignals: true
        function onTouchToShareTransferred(appId) { shell.sounds.feedback("taptoshare"); }
    }

    // The capture's thumbnail, in the corner above the gesture area; a tap
    // opens it in the preview.
    readonly property alias captureThumbnail: captureThumbnail
    ScreenCaptureThumbnail {
        id: captureThumbnail
        anchors.bottom: parent.bottom
        // Bottom left as on iOS, but clear of what is down there: above the
        // phone's notification area (its banner says "Screen captured")
        // and the gesture area, and above an app's bottom toolbar (Enyo's
        // command menus, the preview's Crop, Markup and Share), not over it.
        anchors.bottomMargin: Theme.gestureAreaHeight + notes.negativeSpaceTarget + captureThumbnail.toolbarClearance + Theme.px(12)
        z: 99999
        onActivated: (path, capture) => shell.openCapture(path, capture)
    }

    // Over everything, the gesture area too (WindowServer's UI elements group).
    ScreenCaptureFlash {
        id: captureFlash
        anchors.fill: parent
        z: 100000
    }

    // ---- The system's full-screen states (SystemScreens.qml) ---------------------
    // Boot animation, progress animation, USB drive mode, Full Erase's
    // countdown, the frame rate counter and touch plot; over everything.
    readonly property alias systemScreens: systemScreens
    // Start with the boot animation (phoenix-sim when someone is watching):
    // the boot sound then waits for it (WindowServer::bootupFinished).
    property bool bootAnimation: false
    // ... showing "Updating the system" first: the system was updated.
    property bool bootUpdating: false
    SystemScreens {
        id: systemScreens
        anchors.fill: parent
        z: 100001
        source: shell.source
        system: shell.system
        locked: shell.locked
        onCall: notes.incomingCall || !!(shell.source && shell.source.activeCallBanner)
        displayOn: backlight.on
        bootAngle: shell.homeButtonAngle
        bootStyle: shell.tweak("startupAnimation") === "classic" ? "classic" : "phoenix"
        onBootFinished: sounds.bootFinished()
        // storaged could not take the drive: "USB Drive connection failed".
        onBrickModeFailed: if (shell.source && shell.source.showMsmEntryFailedAlert) shell.source.showMsmEntryFailedAlert()
    }
    // A storage daemon /storaged signal (MSMAvail, MSMProgress, MSMEntry,
    // MSMFscking), as LunaSysMgr's SystemService heard them.
    function storagedSignal(method, payload) {
        systemScreens.storagedSignal(method, payload);
    }
}
