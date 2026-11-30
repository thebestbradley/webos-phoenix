// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The device shell's Phoenix.Lsm types over fake luna-surfacemanager modules
// (fakes/: the bus, LS, LaunchPointsModel, WebOS keys) and fake card
// surfaces with WebAppMgr's window properties:
//
//   QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import build/qml \
//       -import shell/tests-device/fakes -input shell/tests-device
//
// (Not under shell/tests: those run without the fakes.)

import QtQuick
import QtTest
import WebOSServices 1.0
import Phoenix.Lsm
import Phoenix.Shell

Item {
    id: root
    width: 400
    height: 600

    // A card surface as WebAppMgr makes it (WebOSSurfaceItem's appId, title,
    // windowProperties and windowPropertiesChanged).
    component FakeSurface: Item {
        property string appId: ""
        property string title: ""
        // Its change signal is windowPropertiesChanged, as WebOSSurfaceItem's NOTIFY.
        property var windowProperties: ({})
        property bool closed: false
        // What reached it, in order: "focus" (the seat's keyboard taken:
        // WebOSSurfaceItem's takeFocus, which gives the item Qt's focus too)
        // and the keys pressed, with the last one's scan code.
        property var heard: []
        property int lastScanCode: 0
        function takeFocus() { heard = heard.concat(["focus"]); forceActiveFocus(); }
        // The keys it was sent, as its Wayland client would get them.
        property var keys: []
        Keys.onPressed: (e) => {
            lastScanCode = e.nativeScanCode;
            heard = heard.concat([e.key]);
            keys.push({ type: "press", key: e.key, code: e.nativeScanCode, mods: e.modifiers });
            e.accepted = true;
        }
        Keys.onReleased: (e) => { keys.push({ type: "release", key: e.key, code: e.nativeScanCode, mods: e.modifiers }); e.accepted = true; }
        function close() { closed = true; }
        function isProxy() { return false; }
        function isPartOfGroup() { return false; }
        function setProperty(k, v) {
            var p = {};
            for (var x in windowProperties)
                p[x] = windowProperties[x];
            p[k] = v;
            windowProperties = p;
        }
    }
    Component {
        id: surface
        FakeSurface {}
    }
    function wam(appId, extra) {
        var p = { appId: appId, instanceId: "1", launchingAppId: "com.webos.surfacemanager", title: appId,
                  _WEBOS_ACCESS_POLICY_KEYS_BACK: "true" };
        for (var k in extra || {})
            p[k] = extra[k];
        return surface.createObject(root, { appId: appId, title: appId, windowProperties: p });
    }

    LsmWindowSource { id: windows }
    // luna-surfacemanager's input method for the display (WaylandInputMethod:
    // active while an app's text model is, targetSurfaceItem its surface).
    QtObject {
        id: inputMethod
        property bool active: false
        property Item targetSurfaceItem: null
    }
    SignalSpy { id: fieldSpy; target: windows; signalName: "inputFocusChanged" }
    LsmSystemStatus { id: status }

    SignalSpy { id: focusSpy; target: windows; signalName: "cardFocusRequested" }
    SignalSpy { id: returnSpy; target: windows; signalName: "cardReturnRequested" }
    SignalSpy { id: unhandledSpy; target: windows; signalName: "backUnhandled" }

    TestCase {
        name: "LsmWindowSource"
        when: windowShown

        function init() {
            focusSpy.clear();
            returnSpy.clear();
            unhandledSpy.clear();
        }

        function test_cardsFromSurfaces() {
            var email = wam("org.webosphoenix.email");
            var uid = windows._adopt(email);
            compare(windows.cards.count, 1);
            compare(focusSpy.count, 1);
            compare(windows.cards.get(0).orientation, "free");
            compare(windows.cards.get(0).statusBarColor, -1);
            compare(windows.windowFor(uid).surface, email);
            // Launched by the card in front (Email): into its stack.
            windows.focusedUid = uid;
            var browser = wam("com.palm.app.browser", { launchingAppId: "org.webosphoenix.email" });
            var b = windows._adopt(browser);
            compare(windows.cards.get(1).uid, b);
            compare(windows.cards.get(1).groupId, windows.cards.get(0).groupId);
            // The shell's own launch: a stack of its own.
            windows.focusedUid = "";
            var music = wam("org.webosphoenix.music");
            windows._adopt(music);
            verify(windows.cards.get(2).groupId !== windows.cards.get(0).groupId);
            // The page's requests.
            music.setProperty("phoenixFullScreen", "true");
            music.setProperty("phoenixStatusBarColor", String(0x224466));
            music.setProperty("phoenixOrientation", "landscape");
            compare(windows.cards.get(2).fullScreen, true);
            compare(windows.cards.get(2).statusBarColor, 0x224466);
            compare(windows.cards.get(2).orientation, "landscape");
            [email, browser, music].forEach(function(s) { windows.removeSurface(s); s.destroy(); });
            compare(windows.cards.count, 0);
        }

        // Codex on #163: a subscription's callback stayed in the bus's
        // tables for the shell's life. Cancelled through its handle: gone
        // from them, and cancelled on the bus (Service.cancel), so the
        // service hears it; its later replies reach no one.
        function test_subscriptionsCanBeCancelled() {
            var before = windows.lunaSubscriptionCount();
            var heard = [];
            var h = windows.lunaSubscribe("luna://com.webosphoenix.biometric/phoenix/verify", { session: "unlock", subscribe: true },
                                          function (r) { heard.push(r); });
            verify(h && typeof h.cancel === "function", "a handle");
            compare(windows.lunaSubscriptionCount(), before + 1);
            var c = FakeBus.last("com.webosphoenix.biometric", "/phoenix/verify");
            FakeBus.reply("com.webosphoenix.biometric", "/phoenix/verify", { returnValue: true, event: "started" });
            compare(heard.length, 1);
            h.cancel();
            compare(windows.lunaSubscriptionCount(), before);
            verify(FakeBus.cancelled.indexOf(c.token) >= 0, "cancelled on the bus");
            FakeBus.reply("com.webosphoenix.biometric", "/phoenix/verify", { returnValue: true, event: "match" });
            compare(heard.length, 1, "nothing after the cancel");
            h.cancel();
            compare(FakeBus.cancelled.filter(function (t) { return t === c.token; }).length, 1, "once");
        }

        function test_back() {
            var assistant = wam("org.webosphoenix.assistant");
            var a = windows._adopt(assistant);
            var photos = wam("org.webosphoenix.photos", { launchingAppId: "org.webosphoenix.assistant",
                                                          phoenixReturnTo: "org.webosphoenix.assistant" });
            var p = windows._adopt(photos);
            // The page takes Back: the key goes to it, the shell waits. Its
            // surface takes the seat's keyboard first: another surface may
            // have had it (N22).
            compare(windows.back(p), true);
            compare(returnSpy.count, 0);
            compare(photos.heard.length, 2);
            compare(photos.heard[0], "focus");
            // As Escape, evdev 1 (N22: the webOS Back key reached the page as nothing).
            compare(photos.heard[1], Qt.Key_Escape);
            compare(photos.lastScanCode, 9);
            // It did not take it: back to the caller.
            photos.setProperty("phoenixBack", "1-1");
            compare(returnSpy.count, 1);
            compare(returnSpy.signalArguments[0][0], a);
            compare(returnSpy.signalArguments[0][1], p);
            // The same answer again is not news.
            photos.setProperty("title", "Photos");
            compare(returnSpy.count, 1);
            // WebAppMgr: the page cannot take it; no caller: minimize now.
            assistant.setProperty("_WEBOS_ACCESS_POLICY_KEYS_BACK", "false");
            compare(windows.back(a), false);
            // A page without a caller that did not take it: backUnhandled.
            assistant.setProperty("phoenixBack", "2-1");
            compare(unhandledSpy.count, 1);
            compare(unhandledSpy.signalArguments[0][0], a);
            [assistant, photos].forEach(function(s) { windows.removeSurface(s); s.destroy(); });
        }

        // An app's text field, from the compositor's input method: the shell
        // hears of it as of a page's field in the simulator (inputFocusChanged),
        // and the key surface's arrows go to its surface with their keycodes,
        // a Shift held around them (GAPS V11).
        function test_appTextFieldAndCursorKeys() {
            var notes = wam("org.webosphoenix.notes");
            var n = windows._adopt(notes);
            var mail = wam("org.webosphoenix.email");
            var m = windows._adopt(mail);
            fieldSpy.clear();
            windows.inputMethod = inputMethod;
            // Notes' page focuses a field.
            inputMethod.targetSurfaceItem = notes;
            inputMethod.active = true;
            compare(fieldSpy.count, 1);
            compare(fieldSpy.signalArguments[0][0], n);
            compare(fieldSpy.signalArguments[0][1], true);
            // Email's does: Notes' is gone.
            inputMethod.targetSurfaceItem = mail;
            compare(fieldSpy.count, 3);
            compare(fieldSpy.signalArguments[1][0], n);
            compare(fieldSpy.signalArguments[1][1], false);
            compare(fieldSpy.signalArguments[2][0], m);
            compare(fieldSpy.signalArguments[2][1], true);
            // The field lets the focus go (the text model deactivated).
            inputMethod.active = false;
            compare(fieldSpy.count, 4);
            compare(fieldSpy.signalArguments[3][0], m);
            compare(fieldSpy.signalArguments[3][1], false);
            // The arrows, with evdev's codes + 8 (KEY_RIGHT 106, KEY_LEFT 105).
            compare(windows.sendInputKey(m, Qt.Key_Right, Qt.NoModifier), true);
            compare(mail.keys.length, 2);
            compare(mail.keys[0], { type: "press", key: Qt.Key_Right, code: 114, mods: Qt.NoModifier });
            compare(mail.keys[1], { type: "release", key: Qt.Key_Right, code: 114, mods: Qt.NoModifier });
            // Selecting: KEY_LEFTSHIFT (42) pressed around the arrow.
            mail.keys = [];
            compare(windows.sendInputKey(m, Qt.Key_Left, Qt.ShiftModifier), true);
            compare(mail.keys.map(function(k) { return k.type + " " + k.key + " " + k.code; }),
                    ["press " + Qt.Key_Shift + " 50", "press " + Qt.Key_Left + " 113",
                     "release " + Qt.Key_Left + " 113", "release " + Qt.Key_Shift + " 50"]);
            compare(mail.keys[1].mods, Qt.ShiftModifier);
            // A Shift held down on the keyboard reached the app already:
            // no Shift of ours, whose release would let go of it there.
            mail.keys = [];
            compare(windows.sendInputKey(m, Qt.Key_Left, Qt.ShiftModifier, Qt.ShiftModifier), true);
            compare(mail.keys.map(function(k) { return k.type + " " + k.key + " " + k.code; }),
                    ["press " + Qt.Key_Left + " 113", "release " + Qt.Key_Left + " 113"]);
            // No surface, or a key without a code: nothing sent.
            compare(windows.sendInputKey("nope", Qt.Key_Left, 0), false);
            compare(windows.sendInputKey(m, Qt.Key_A, 0), false);
            // A surface going away with its field focused.
            inputMethod.targetSurfaceItem = notes;
            inputMethod.active = true;
            compare(fieldSpy.count, 5);
            windows.removeSurface(notes);
            compare(fieldSpy.count, 6);
            compare(fieldSpy.signalArguments[5][0], n);
            compare(fieldSpy.signalArguments[5][1], false);
            windows.inputMethod = null;
            inputMethod.active = false;
            inputMethod.targetSurfaceItem = null;
            windows.removeSurface(mail);
            [notes, mail].forEach(function(s) { s.destroy(); });
        }

        function test_systemUiStartsHidden() {
            FakeBus.clear();
            windows.startBootApps();
            var boot = FakeBus.find("com.webos.applicationManager", "/launch").filter(function(c) { return c.params.id === "com.palm.systemui"; });
            compare(boot.length, 1);
            compare(boot[0].params.preload, "partial");
        }

        // The developer apps (appinfo.json "phoenix": {"developer": true}, from
        // SAM's listApps) carry developer "devmode", so the shell leaves them
        // out while Developer Mode is off; hidden and invisible apps are not
        // in the launcher (tab -1). docs/APP-RUNTIME.md "Developer apps".
        function test_developerAppsCarryTheirFlag() {
            var model = findChild(windows, "fakeLaunchPoints");
            verify(model !== null);
            windows.refreshAppMetadata();
            FakeBus.reply("com.webos.applicationManager", "/listApps", { returnValue: true, apps: [
                { id: "org.webosphoenix.notificationlab", title: "Notification Lab", phoenix: { developer: true } },
                { id: "com.webos.app.test.youtube", title: "YouTube", phoenix: { developer: true } },
                { id: "com.palm.app.teams", title: "Teams", visible: false },
                { id: "org.webosphoenix.drives", title: "Drives", phoenix: { hidden: true } },
                { id: "org.webosphoenix.notes", title: "Notes" }
            ] });
            ["org.webosphoenix.notificationlab", "com.webos.app.test.youtube", "com.palm.app.teams",
             "org.webosphoenix.drives", "org.webosphoenix.notes"].forEach(function(id) {
                model.append({ id: id, title: id, icon: "/usr/palm/applications/" + id + "/icon.png" });
            });
            tryCompare(windows.apps, "count", 5);
            var by = {};
            for (var i = 0; i < windows.apps.count; ++i)
                by[windows.apps.get(i).appId] = windows.apps.get(i);
            compare(by["org.webosphoenix.notificationlab"].developer, "devmode");
            compare(by["org.webosphoenix.notificationlab"].tab, 0);
            compare(by["com.webos.app.test.youtube"].developer, "devmode");
            compare(by["org.webosphoenix.notes"].developer, "");
            compare(by["org.webosphoenix.notes"].tab, 0);
            compare(by["com.palm.app.teams"].tab, -1);
            compare(by["org.webosphoenix.drives"].tab, -1);
            // A launch point added later (an install) asks listApps again.
            FakeBus.clear();
            model.append({ id: "org.example.new", title: "New", icon: "new.png" });
            tryVerify(function() { return FakeBus.find("com.webos.applicationManager", "/listApps").length > 0; });
            model.clear();
            tryCompare(windows.apps, "count", 0);
            windows._appMetadata = {};
        }

        // Developer Mode followed as it changes (getDevMode {subscribe}), in
        // either reply's form: Phoenix's {status} and OSE's {enabled}.
        function test_developerModeFollowed() {
            var sub = FakeBus.last("com.webos.service.devmode", "/getDevMode");
            verify(sub);
            compare(sub.params.subscribe, true);
            FakeBus.reply("com.webos.service.devmode", "/getDevMode", { returnValue: true, enabled: true });
            compare(status.devMode, true);
            FakeBus.reply("com.webos.service.devmode", "/getDevMode", { returnValue: true, status: "disabled", enabled: false });
            compare(status.devMode, false);
            FakeBus.reply("com.webos.service.devmode", "/getDevMode", { returnValue: true, subscribed: true, status: "enabled" });
            compare(status.devMode, true);
            FakeBus.reply("com.webos.service.devmode", "/getDevMode", { returnValue: true, status: "disabled" });
            compare(status.devMode, false);
        }

        // Closed under memory pressure (memorymanager, Revision 34): started
        // again, hidden, after a while, and not again at once.
        function test_systemUiStartedAgainWhenClosed() {
            windows._bootAppRestarted = {};
            windows.bootAppRestartMs = 10;
            FakeBus.clear();
            windows.bootAppEvent({ returnValue: true, appId: "org.webosphoenix.notes", event: "close" });
            windows.bootAppEvent({ returnValue: true, appId: "com.palm.systemui", event: "foreground" });
            wait(50);
            compare(FakeBus.find("com.webos.applicationManager", "/launch").length, 0, "only a boot app's stop or close");
            windows.bootAppEvent({ returnValue: true, appId: "com.palm.systemui", event: "close" });
            windows.bootAppEvent({ returnValue: true, appId: "com.palm.systemui", event: "stop" });
            tryCompare(windows, "_bootAppsDue", []);
            var again = FakeBus.find("com.webos.applicationManager", "/launch");
            compare(again.length, 1);
            compare(again[0].params.id, "com.palm.systemui");
            compare(again[0].params.preload, "partial");
            // Closed again at once (still short of memory): not again within
            // the gap, but again once it has passed.
            windows.bootAppRestartGapMs = 300;
            windows.bootAppEvent({ returnValue: true, appId: "com.palm.systemui", event: "stop" });
            wait(100);
            compare(FakeBus.find("com.webos.applicationManager", "/launch").length, 1, "not again within the gap");
            tryCompare(windows, "_bootAppsDue", [], 2000);
            compare(FakeBus.find("com.webos.applicationManager", "/launch").length, 2, "again after the gap");
            windows.bootAppRestartMs = 5000;
            windows.bootAppRestartGapMs = 60000;
        }

        function test_launchAndStatusGoToTheBus() {
            FakeBus.clear();
            windows.launch("org.webosphoenix.memos", "", null);
            var l = FakeBus.last("com.webos.applicationManager", "/launch");
            verify(l);
            compare(l.params.id, "org.webosphoenix.memos");
            windows.pushSystemStatus({ deviceLocked: false, firstUse: true });
            var r = FakeBus.last("com.palm.systemmanager", "/phoenix/report");
            compare(JSON.stringify(r.params), JSON.stringify({ deviceLocked: false }));
            // The shell's layout, for Settings (getSystemStatus formFactor).
            windows.pushSystemStatus({ formFactor: "tablet", screen: { width: 1280, height: 800 } });
            r = FakeBus.last("com.palm.systemmanager", "/phoenix/report");
            compare(JSON.stringify(r.params), JSON.stringify({ formFactor: "tablet" }));
        }

        function test_soundsPlayTheirPcmTwins() {
            FakeBus.clear();
            var h = windows.playSound("/usr/palm/sounds/ringtone.mp3", "ringtones", true, -1, 1, "/usr/palm/sounds/notification.wav");
            var c = FakeBus.last("com.webos.service.audio", "/playSound");
            compare(c.params.fileName, "/usr/palm/sounds/ringtone.mp3.pcm");
            compare(c.params.sink, "pringtones");
            compare(c.params.format, "PA_SAMPLE_S16LE");
            compare(c.params.sampleRate, 44100);
            compare(c.params.channels, 2);
            FakeBus.reply("com.webos.service.audio", "/playSound", { returnValue: true, playbackId: "p1" });
            // It loops: when audiod says it stopped, it plays again.
            var st = FakeBus.last("com.webos.service.audio", "/getPlaybackStatus");
            compare(st.params.playbackId, "p1");
            FakeBus.reply("com.webos.service.audio", "/getPlaybackStatus", { returnValue: true, playbackStatus: "stopped" });
            compare(FakeBus.find("com.webos.service.audio", "/playSound").length, 2);
            FakeBus.reply("com.webos.service.audio", "/playSound", { returnValue: true, playbackId: "p2" });
            windows.stopSound(h);
            var stop = FakeBus.last("com.webos.service.audio", "/controlPlayback");
            compare(stop.params.playbackId, "p2");
            compare(stop.params.requestType, "stop");
            // A sound without a twin: the fallback's.
            FakeBus.clear();
            windows.playSound("/media/internal/ringtones/Mine.mp3", "alerts", false, -1, 1, "/usr/palm/sounds/alert.wav");
            FakeBus.reply("com.webos.service.audio", "/playSound", { returnValue: false, errorCode: 19, errorText: "Invalid Params" });
            compare(FakeBus.last("com.webos.service.audio", "/playSound").params.fileName, "/usr/palm/sounds/alert.wav.pcm");
            // A duration: stopped after it.
            FakeBus.clear();
            windows.playSound("/usr/palm/sounds/notification.wav", "notifications", false, 50, 1, "");
            FakeBus.reply("com.webos.service.audio", "/playSound", { returnValue: true, playbackId: "p3" });
            tryVerify(function() { var s = FakeBus.last("com.webos.service.audio", "/controlPlayback"); return s && s.params.playbackId === "p3"; }, 1000);
        }

        // ---- The pages' messages (org.webosphoenix.shellhost) ------------------------

        // A page's message as the relay hands it to the shell.
        function post(appId, type, payload) {
            return FakeBus.reply("org.webosphoenix.shellhost", "/listen",
                                 { returnValue: true, subscribed: true, message: { appId: appId, type: type, payload: payload || {} } });
        }
        function sent(type) {
            return FakeBus.find("org.webosphoenix.shellhost", "/send").filter(function(c) { return !type || c.params.type === type; });
        }

        function test_pagesMessagesReachTheShell() {
            var l = FakeBus.last("org.webosphoenix.shellhost", "/listen");
            verify(l && l.params.subscribe === true, "the shell listens to the pages from its start");
            windows.apps.append({ appId: "com.palm.app.email", title: "Email", icon: "file:///usr/palm/applications/com.palm.app.email/icon.png",
                                  largeIcon: "", color: "#336699", glyph: "E", tab: 0, quickLaunch: 0 });
            // Banners: the page's, with its app id from the bus, never the payload's.
            bannerSpy.clear();
            verify(post("com.palm.app.email", "banner", { id: "b1", appId: "com.evil", message: "2 new messages", params: "{\"f\":1}",
                                                          icon: "/usr/palm/applications/com.palm.app.email/images/n.png",
                                                          soundClass: "notifications", soundFile: "", duration: 0 }));
            compare(bannerSpy.count, 1);
            compare(bannerSpy.signalArguments[0][0], "com.palm.app.email");
            compare(bannerSpy.signalArguments[0][1], "2 new messages");
            compare(String(bannerSpy.signalArguments[0][2]), "file:///usr/palm/applications/com.palm.app.email/images/n.png");
            compare(bannerSpy.signalArguments[0][3], "{\"f\":1}");
            compare(bannerSpy.signalArguments[0][7], "b1");
            post("com.palm.app.email", "removeBanner", { id: "b1" });
            compare(removedSpy.count, 1);
            compare(removedSpy.signalArguments[0][1], "b1");
            post("com.palm.app.email", "sound", { soundClass: "alerts", soundFile: "/usr/palm/sounds/alert.wav", duration: 5 });
            compare(soundSpy.signalArguments[0][2], "/usr/palm/sounds/alert.wav");

            // Notifications: tagged ones replace each other; ongoing ones stay on top.
            var before = windows.notifications.count;
            post("com.palm.app.email", "notification", { title: "Ada", body: "Lunch?", tag: "t1", params: { id: 7 } });
            post("com.palm.app.email", "notification", { title: "Ada", body: "Lunch today?", tag: "t1" });
            compare(windows.notifications.count, before + 1);
            compare(windows.notifications.get(windows.notifications.count - 1).body, "Lunch today?");
            compare(windows.notifications.get(windows.notifications.count - 1).color, "#336699");
            post("com.palm.app.email", "ongoing", { id: "sync", title: "Syncing", progress: 40 });
            compare(windows.notifications.get(0).id, "ongoing:com.palm.app.email:sync");
            compare(windows.notifications.get(0).progress, 40);
            post("com.palm.app.email", "ongoing", { id: "sync", clear: true });
            post("com.palm.app.email", "notification", { tag: "t1", remove: true });
            compare(windows.notifications.count, before);

            // Stacks (NotificationStacks.js, as the simulator's): one row
            // per app and group, the newest layer on top; a pop shows the
            // next; {group, remove} takes the stack.
            post("com.palm.app.email", "notification", { title: "Ada", body: "One", group: "ada", params: { m: 1 } });
            post("com.palm.app.email", "notification", { title: "Ben", body: "Hi", group: "ben" });
            post("com.palm.app.email", "notification", { title: "Ada", body: "Two", group: "ada", params: { m: 2 } });
            compare(windows.notifications.count, before + 2);
            var ada = windows.notifications.get(before);
            compare(ada.layerCount, 2);
            compare(ada.body, "Two");
            compare(JSON.parse(ada.params).m, 2);
            windows.popNotificationLayer(before);
            compare(windows.notifications.get(before).layerCount, 1);
            compare(windows.notifications.get(before).body, "One");
            post("com.palm.app.email", "notification", { group: "ada", remove: true });
            compare(windows.notifications.count, before + 1);
            compare(windows.notifications.get(before).title, "Ben");
            windows.dismissNotification(before);
            compare(windows.notifications.count, before);

            // The active-call banner is its app's alone.
            post("org.webosphoenix.phone", "activeCallBanner", { op: "add", message: "Ada", startTime: 5 });
            compare(windows.activeCallBanner.message, "Ada");
            post("com.palm.app.email", "activeCallBanner", { op: "remove" });
            verify(windows.activeCallBanner !== null);
            post("org.webosphoenix.phone", "activeCallBanner", { op: "remove" });
            compare(windows.activeCallBanner, null);

            // OSE's own toasts (notificationmgr) are banners too.
            bannerSpy.clear();
            FakeBus.reply("com.webos.notification", "/getToastNotification", { returnValue: true, sourceId: "com.webos.app.settings",
                          message: "Updated", title: "", iconUrl: "file:///usr/share/icon.png",
                          action: { launchParams: { id: "com.webos.app.settings", params: { page: "about" } } } });
            compare(bannerSpy.count, 1);
            compare(bannerSpy.signalArguments[0][0], "com.webos.app.settings");
            compare(bannerSpy.signalArguments[0][3], "{\"page\":\"about\"}");
        }

        // The Sign In card's bar (services/oauth/signincard.js): drawn by the
        // shell from the OAuth service's message only, over the card; the
        // page goes under it; Cancel closes the card.
        // The notification light's indicators: the page's, kept per app,
        // let go when its last window goes (DashboardWindowManager.cpp:948-952).
        function test_newContentIndicatorsGoWithTheWindow() {
            indicatorSpy.clear();
            var mail = wam("com.palm.app.email");
            windows._adopt(mail);
            post("com.palm.app.email", "newContent", { op: "add", id: "nci1" });
            compare(indicatorSpy.count, 1);
            compare(indicatorSpy.signalArguments[0][0], "com.palm.app.email");
            compare(indicatorSpy.signalArguments[0][2], true);
            post("com.palm.app.email", "newContent", { op: "add", id: "nci2" });
            post("com.palm.app.email", "newContent", { op: "remove", id: "nci1" });
            compare(indicatorSpy.count, 3);
            windows.removeSurface(mail);
            mail.destroy();
            compare(indicatorSpy.count, 4, "the one still held is let go");
            compare(indicatorSpy.signalArguments[3][1], "nci2");
            compare(indicatorSpy.signalArguments[3][2], false);
        }

        function test_signInCardBar() {
            var card = wam("org.webosphoenix.signin");
            card.width = 400;
            card.height = 600;
            var uid = windows._adopt(card);
            var host = windows.windowFor(uid);
            host.width = 400;
            host.height = 600;
            compare(host.signIn, null);
            // A page cannot raise it, not even the card's own (the provider's page is in it).
            post("org.webosphoenix.signin", "signInCard", { appId: "org.webosphoenix.signin", host: "accounts.example.com", secure: true });
            post("com.example.app", "signInCard", { appId: "org.webosphoenix.signin", host: "accounts.example.com", secure: true });
            compare(host.signIn, null);
            post("org.webosphoenix.service.oauth", "signInCard", { appId: "org.webosphoenix.signin", session: "s1",
                                                                   host: "mastodon.example", secure: true });
            verify(host.signIn !== null);
            var bar = findChild(host, "surfaceSignInBar");
            verify(bar.height > 0);
            compare(findChild(bar, "signInHost").text, "mastodon.example");
            verify(findChild(bar, "signInLock").secure);
            // The page under the bar, scaled to the room left, centred.
            verify(card.scale < 1);
            fuzzyCompare(card.height * card.scale, 600 - bar.height, 0.5);
            verify(card.x > 0);
            // Another app's card has no bar.
            var other = wam("com.palm.app.email");
            var otherHost = windows.windowFor(windows._adopt(other));
            compare(otherHost.signIn, null);
            // Cancel closes the card.
            verify(findChild(bar, "signInCancel") !== null);
            bar.cancel();
            verify(card.closed);
            // The sign-in over: the bar goes.
            post("org.webosphoenix.service.oauth", "signInCard", { closed: true });
            compare(host.signIn, null);
            compare(bar.height, 0);
            fuzzyCompare(card.scale, 1, 0.001);
            windows.removeSurface(card);
            windows.removeSurface(other);
        }

        function test_editPopupAndEventsGoToThePage() {
            FakeBus.clear();
            var memos = wam("com.palm.app.memos");
            memos.width = 320;
            memos.height = 480;
            var uid = windows._adopt(memos);
            var host = windows.windowFor(uid);
            // In a card, as the shell shows it.
            host.parent = root;
            host.width = 160;
            host.height = 240;
            // The page's selection, in its CSS pixels (a 320-wide viewport).
            post("com.palm.app.memos", "editMenu", { x: 100, y: 200, width: 40, height: 20, viewportWidth: 320,
                                                     canSelectAll: true, canCut: true, canCopy: true, canPaste: true });
            var popup = host.editPopupItem;
            verify(popup.visible);
            compare(popup.target.x, 50);
            compare(popup.target.y, 100);
            compare(popup.actions.length, 4);
            popup.triggered("copy");
            var s = sent("editAction");
            compare(s.length, 1);
            compare(s[0].params.appId, "com.palm.app.memos");
            compare(s[0].params.payload.action, "copy");
            // The card in front: its page hears it.
            windows.focusedUid = uid;
            compare(sent("cardActivation")[0].params.payload.active, true);
            windows.focusedUid = "";
            compare(sent("cardActivation")[1].params.payload.active, false);
            // The app menu, and a scene's snapshot.
            verify(windows.appMenu(uid));
            compare(sent("openAppMenu")[0].params.appId, "com.palm.app.memos");
            sceneSpy.clear();
            post("com.palm.app.memos", "sceneTransition", { op: "prepare", isPop: false });
            compare(sceneSpy.count, 1);
            compare(sceneSpy.signalArguments[0][0], uid);
            windows.sceneTransitionPrepared(uid);
            compare(sent("sceneTransitionPrepared").length, 1);
            // The Assistant's on-device model: no engine here, said so.
            post("org.webosphoenix.assistant", "assistant", { op: "speechStatus", requestId: "r1" });
            var a = sent("assistantHostEvent")[0];
            compare(a.params.appId, "org.webosphoenix.assistant");
            compare(a.params.payload.requestId, "r1");
            compare(a.params.payload.available, false);
            windows.removeSurface(memos);
            memos.destroy();
        }

        function test_mediaKeyIsPressedByPhoenixDevices() {
            FakeBus.clear();
            post("org.webosphoenix.assistant", "mediaKey", { key: "pause" });
            compare(FakeBus.last("com.palm.display", "/phoenix/report").params.mediaKey, "pause");
        }

        function test_shutdownFromPowerd() {
            shutdownSpy.clear();
            FakeBus.replyAll("com.palm.display", "/phoenix/requests", { returnValue: true, shutdown: { reason: "power menu" } });
            compare(shutdownSpy.count, 1);
            compare(shutdownSpy.signalArguments[0][0], "power menu");
        }

        function test_usageTicksGoToTheBatteryService() {
            FakeBus.clear();
            windows.pushSystemStatus({ usageTick: { appId: "com.palm.app.email", ms: 60000, at: 5 } });
            var c = FakeBus.last("org.webosphoenix.battery", "/phoenix/usageTick");
            compare(c.params.appId, "com.palm.app.email");
            compare(c.params.ms, 60000);
        }

        function test_justTypeIsThePagesSurface() {
            FakeBus.clear();
            jtSpy.clear();
            var host = windows.justTypeWindow();
            verify(host);
            compare(FakeBus.last("com.webos.applicationManager", "/launch").params.preload, "partial");
            compare(windows.justTypeWindow(), host);
            var page = wam("com.palm.launcher");
            var cards = windows.cards.count;
            windows.addSurface(page);
            compare(host.surface, page);
            compare(windows.cards.count, cards);
            var done = false;
            windows.justTypeStart("p", function() { done = true; });
            verify(done);
            var start = sent("justType");
            compare(start[start.length - 1].params.appId, "com.palm.launcher");
            compare(start[start.length - 1].params.payload.text, "p");
            windows.justTypeType("hoe");
            compare(sent("justType").pop().params.payload, { op: "type", text: "hoe" });
            // An app it launches: its card comes, Just Type goes.
            var app = wam("org.webosphoenix.phone");
            var uid = windows._adopt(app);
            compare(jtSpy.count, 1);
            windows.justTypeStop();
            compare(sent("justType").pop().params.payload.op, "stop");
            post("com.palm.launcher", "justTypeDismiss", {});
            compare(jtSpy.count, 2);
            post("com.evil", "justTypeDismiss", {});
            compare(jtSpy.count, 2);
            windows.removeSurface(page);
            compare(host.surface, null);
            windows.removeSurface(app);
            [page, app].forEach(function(x) { x.destroy(); });
        }

        // Reset Home Screen Layout: only the reset service's message has the
        // shell build its layout afresh ("null", Shell.restoreLauncherLayout).
        function test_resetLauncherLayout() {
            layoutSpy.clear();
            post("com.evil", "resetLauncherLayout", {});
            compare(layoutSpy.count, 0);
            post("org.webosphoenix.service.reset", "resetLauncherLayout", {});
            compare(layoutSpy.count, 1);
            compare(layoutSpy.signalArguments[0][0], "null");
        }

        function test_screenCapturesAreFiled() {
            FakeBus.clear();
            var before = windows.notifications.count;
            windows.saveScreenshot("iVBORw0KGgo=", "Memos", "capture-1");
            var mk = FakeBus.last("org.webosphoenix.filemanager", "/mkdir");
            compare(mk.params.path, "/media/internal/screencaptures");
            FakeBus.reply("org.webosphoenix.filemanager", "/mkdir", { returnValue: false, errorCode: 2 });
            var w = FakeBus.last("org.webosphoenix.filemanager", "/write");
            verify(/^\/media\/internal\/screencaptures\/Memos \d{4}-\d\d-\d\d at \d\d\.\d\d\.\d\d\.png$/.test(w.params.path), w.params.path);
            compare(w.params.encoding, "base64");
            compare(w.params.data, "iVBORw0KGgo=");
            FakeBus.reply("org.webosphoenix.filemanager", "/write", { returnValue: true, path: w.params.path, size: 8 });
            compare(windows.notifications.count, before + 1);
            var n = windows.notifications.get(windows.notifications.count - 1);
            compare(n.appId, "org.webosphoenix.screenshot");
            compare(JSON.parse(n.params).capture, "capture-1");
            windows.notifications.remove(windows.notifications.count - 1);
        }
    }
    SignalSpy { id: bannerSpy; target: windows; signalName: "bannerRequested" }
    SignalSpy { id: indicatorSpy; target: windows; signalName: "newContentIndicator" }
    SignalSpy { id: removedSpy; target: windows; signalName: "bannerRemoved" }
    SignalSpy { id: soundSpy; target: windows; signalName: "soundRequested" }
    SignalSpy { id: sceneSpy; target: windows; signalName: "sceneTransitionRequested" }
    SignalSpy { id: shutdownSpy; target: windows; signalName: "shutdownRequested" }
    SignalSpy { id: jtSpy; target: windows; signalName: "justTypeDismissed" }
    SignalSpy { id: layoutSpy; target: windows; signalName: "launcherLayoutRestored" }

    // The shell's kill switch over the device's status (Shell.qml makes it so).
    Component {
        id: deviceKeysComponent
        DeviceKeys { system: status; hasKillSwitch: true }
    }

    TestCase {
        name: "LsmSystemStatus"
        when: windowShown

        // Reset All Settings while the kill switch holds Do Not Disturb: the
        // reset service writes Do Not Disturb's default and, the switch
        // holding it, the prior to match (services/reset/reset.js); the
        // preferences' subscription brings both. Held while the switch is
        // on; off, the reset's state (Do Not Disturb off), not the one
        // from before the reset.
        function test_killSwitchAndResetAllSettings() {
            FakeBus.replyAll("com.webos.service.systemservice", "/getPreferences",
                             { returnValue: true, muteSound: true, deviceKeys: { killSwitch: "dnd" } });
            tryVerify(function () { return status.deviceKeysReady; });
            createTemporaryObject(deviceKeysComponent, root);
            status.killSwitch = "off";
            wait(0);
            status.killSwitch = "on";
            compare(status.killSwitchApplied, "dnd");
            compare(status.killSwitchPrior, "on", "Do Not Disturb was on before the switch");
            FakeBus.replyAll("com.webos.service.systemservice", "/getPreferences",
                             { returnValue: true, muteSound: false, killSwitchPrior: "off" });
            tryCompare(status, "muted", true, 1000, "held while the switch is on");
            compare(status.killSwitchPrior, "off", "the reset's default");
            compare(status.killSwitchApplied, "dnd");
            status.killSwitch = "off";
            compare(status.muted, false, "off: the reset's state");
            // An echo, the switch off: not taken.
            FakeBus.replyAll("com.webos.service.systemservice", "/getPreferences", { returnValue: true, killSwitchPrior: "on" });
            compare(status.killSwitchPrior, "");
            status.killSwitch = "";
        }

        function test_wifi() {
            FakeBus.replyAll("com.webos.service.wifi", "/getstatus", { returnValue: true, status: "serviceEnabled" });
            compare(status.wifiBars, 0);
            status.scanWifi();
            verify(status.wifiScanning);
            FakeBus.reply("com.webos.service.wifi", "/findnetworks", { returnValue: true, foundNetworks: [
                { networkInfo: { ssid: "Home", availableSecurityTypes: ["psk"], signalBars: 3, profileId: 4 } },
                { networkInfo: { ssid: "Cafe", availableSecurityTypes: ["none"], signalBars: 1 } } ] });
            verify(!status.wifiScanning);
            compare(status.wifiNetworks.length, 2);
            status.connectWifi("Home");
            compare(FakeBus.last("com.webos.service.wifi", "/connect").params.profileId, 4);
            compare(status.wifiNetworks[0].state, "connecting");
            FakeBus.replyAll("com.webos.service.wifi", "/getstatus", { returnValue: true, status: "connectionStateChanged",
                                                                        networkInfo: { ssid: "Home", connectState: "ipConfigured", signalBars: 2 } });
            compare(status.wifiBars, 2);
            compare(status.wifiSsid, "Home");
            status.setWifiOn(false);
            compare(FakeBus.last("com.webos.service.wifi", "/setstate").params.state, "disabled");
            FakeBus.replyAll("com.webos.service.wifi", "/getstatus", { returnValue: true, status: "serviceDisabled" });
            compare(status.wifiBars, -1);
            compare(status.wifiNetworks.length, 0);
        }

        function test_bluetoothAndVpn() {
            status.setBluetoothOn(true);
            verify(status.bluetoothTurningOn);
            compare(FakeBus.last("com.webos.service.bluetooth2", "/adapter/setState").params.powered, true);
            FakeBus.replyAll("com.webos.service.bluetooth2", "/adapter/getStatus", { returnValue: true, adapters: [{ powered: true }] });
            verify(status.bluetoothOn && !status.bluetoothTurningOn);
            FakeBus.replyAll("com.webos.service.bluetooth2", "/device/getStatus", { returnValue: true, devices: [
                { name: "Car Kit", address: "00:11", paired: true, connectedProfiles: [] } ] });
            compare(status.bluetoothPairedCount, 1);
            status.connectBluetooth("00:11");
            compare(status.bluetoothDevices[0].state, "connecting");
            compare(FakeBus.last("com.webos.service.bluetooth2", "/a2dp/connect").params.address, "00:11");
            FakeBus.replyAll("com.webos.service.bluetooth2", "/device/getStatus", { returnValue: true, devices: [
                { name: "Car Kit", address: "00:11", paired: true, connectedProfiles: ["a2dp"] } ] });
            compare(status.bluetoothDevice, "Car Kit");
            FakeBus.replyAll("com.webos.service.vpn", "/getProfileList", { returnValue: true, vpnProfiles: [
                { vpnProfileName: "Office", vpnProfileConnectState: "disconnected" } ] });
            status.connectVpn("Office");
            compare(FakeBus.last("com.webos.service.vpn", "/connect").params.vpnProfileName, "Office");
            compare(status.vpnProfiles[0].state, "connecting");
        }

        function test_batteryFromPowerd() {
            var q = FakeBus.last("com.palm.power", "/com/palm/power/batteryStatusQuery");
            verify(q, "the battery is asked of powerd");
            verify(FakeBus.find("com.webos.service.bus", "/signal/addmatch").some(function(c) {
                return c.params.category === "/com/palm/power" && c.params.method === "batteryStatus"; }), "and its signal followed");
            FakeBus.reply("com.palm.power", "/com/palm/power/batteryStatusQuery", { returnValue: true, percent: 42, percent_ui: 41, temperature_C: 30 });
            compare(status.batteryPercent, 41);
            FakeBus.reply("com.palm.power", "/com/palm/power/chargerStatusQuery", { returnValue: true, Charging: false, Connected: false, type: "none" });
            verify(!status.charging);
            compare(status.charger, "none");
            // The signal: a wall charger in.
            FakeBus.replyAll("com.webos.service.bus", "/signal/addmatch", { Charging: true, Connected: true, USBConnected: true, type: "wall",
                                                                           DockConnected: false });
            verify(status.charging);
            compare(status.charger, "wall");
        }

        function test_preferencesAndModem() {
            FakeBus.replyAll("com.webos.service.systemservice", "/getPreferences", {
                returnValue: true, subscribed: true, startupAnimation: "classic", animationSpeed: "fast", rotationLock: "left",
                ringtone: { name: "Pre", fullPath: "/media/internal/ringtones/Pre.mp3" }, timeFormat: "HH24" });
            compare(status.tweaks.startupAnimation, "classic");
            compare(status.tweaks.animationSpeed, "fast");
            verify(status.rotationLocked);
            compare(status.rotationLockOrientation, "left");
            compare(status.ringtone, "/media/internal/ringtones/Pre.mp3");
            verify(status.twentyFourHour);
            // The shell unlocks the rotation: saved as the preference.
            FakeBus.clear();
            status.rotationLocked = false;
            compare(FakeBus.last("com.webos.service.systemservice", "/setPreferences").params.rotationLock, false);
            // The volume: audiod's, and the slider's back to it.
            FakeBus.replyAll("com.webos.service.audio", "/master/getVolume", { returnValue: true, volumeStatus: { volume: 35, muted: false } });
            compare(status.volume, 35);
            status.volume = 50;
            compare(FakeBus.last("com.webos.service.audio", "/master/setVolume").params.volume, 50);
            // A modem's indicators, where there is one.
            FakeBus.replyAll("com.palm.telephony", "/ttyQuery", { returnValue: true, extended: { mode: "full" } });
            FakeBus.replyAll("com.palm.wan", "/getstatus", { returnValue: true, networkstatus: "attached", networktype: "umts",
                                                              dataaccess: "usable", connectedservices: [{ service: ["internet"], connectstatus: "active" }] });
            verify(status.tty);
            compare(status.wanType, "umts");
            FakeBus.replyAll("com.palm.display", "/phoenix/orientation", { returnValue: true, orientation: "right" });
            compare(status.deviceOrientation, "right");
        }
    }
}
