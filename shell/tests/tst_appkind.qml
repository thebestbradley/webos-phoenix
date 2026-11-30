// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// An app's kind (AppKind.js): the rules that place an app, the palette,
// the icon menu's words, and the highlight's look in each state
// (AppKindHighlight). The launcher's own use is in tst_launcher.qml.

import QtQuick
import QtTest
import Phoenix.Shell
import Phoenix.Native
import "../qml/Phoenix/Shell/AppKind.js" as AppKind

Item {
    id: root
    width: 200
    height: 200

    AppKindHighlight {
        id: highlight
        width: 80
        height: 80
    }

    TestCase {
        name: "AppKind"

        function test_kindOf() {
            compare(AppKind.kindOf(null), "");
            compare(AppKind.kindOf({}), "");
            // Phoenix's own apps and the system's.
            compare(AppKind.kindOf({ appId: "org.webosphoenix.settings", type: "web" }), "phoenix");
            compare(AppKind.kindOf({ id: "com.webosphoenix.connector.example" }), "phoenix");
            // Its installed sites, and any app that starts at a web address, are web apps.
            compare(AppKind.kindOf({ appId: "org.webosphoenix.pwa.lichess", type: "web" }), "web");
            compare(AppKind.kindOf({ appId: "org.example.site", main: "https://example.org/" }), "web");
            compare(AppKind.kindOf({ appId: "org.example.packaged", type: "web" }), "web");
            compare(AppKind.kindOf({ appId: "org.example.untyped" }), "web");
            // The original apps (Mojo, Enyo) and PDK games.
            compare(AppKind.kindOf({ appId: "com.palm.app.calculator", type: "web" }), "legacy");
            compare(AppKind.kindOf({ appId: "com.hp.app.example" }), "legacy");
            compare(AppKind.kindOf({ appId: "com.example.game", type: "pdk" }), "legacy");
            // Linux programs.
            compare(AppKind.kindOf({ appId: "org.example.terminal", type: "native" }), "native");
            compare(AppKind.kindOf({ appId: "com.webos.app.x", type: "native_builtin" }), "native");
            compare(AppKind.kindOf({ appId: "org.gnome.Maps", type: "flatpak" }), "native");
            compare(AppKind.kindOf({ appId: "org.example.tool", type: "AppImage" }), "native");
            // Android apps: Waydroid's ids (docs/ANDROID.md).
            compare(AppKind.kindOf({ appId: "waydroid.org.fdroid.fdroid", type: "native" }), "android");
            compare(AppKind.kindOf({ appId: "org.example.droid", type: "android" }), "android");
        }

        // Every way an app reaches the launcher, with the fields its entry
        // has (SimWindowSource._webEntry, LsmWindowSource.rebuildApps):
        // appKind, the Marketplace's own record of where it came from
        // (packagesservice.js listInstalled, availability.kindOf); framework,
        // what its start page loads (AppFramework.of); type, appinfo.json's.
        function test_kindOfEveryWayIn_data() {
            return [
                { tag: "built-in Phoenix app", e: { appId: "org.webosphoenix.settings", type: "web" }, kind: "phoenix" },
                { tag: "built-in original (Enyo 1)", e: { appId: "com.palm.app.calculator", type: "web", framework: "enyo1" }, kind: "legacy" },
                { tag: "built-in original (Mojo)", e: { appId: "com.palm.app.calendar", type: "web", framework: "mojo" }, kind: "legacy" },
                { tag: "App Museum II, a third party's Enyo app", e: { appId: "com.example.classicnotes", type: "web", appKind: "legacy" }, kind: "legacy" },
                { tag: "App Museum II, before the shell has the record", e: { appId: "com.example.classicnotes", type: "web", framework: "enyo1" }, kind: "legacy" },
                { tag: "Preware feed", e: { appId: "org.webosinternals.tweaks", type: "web", appKind: "legacy" }, kind: "legacy" },
                { tag: "catalog web app (.ipk)", e: { appId: "com.example.notes", type: "web", appKind: "web" }, kind: "web" },
                { tag: "catalog Phoenix app", e: { appId: "org.webosphoenix.podcasts", type: "web", appKind: "phoenix" }, kind: "phoenix" },
                { tag: "catalog app with native code", e: { appId: "com.example.sync", type: "web", appKind: "native" }, kind: "native" },
                { tag: "installed site (PWA)", e: { appId: "org.webosphoenix.pwa.lichess", type: "web", main: "https://lichess.org/", appKind: "web" }, kind: "web" },
                { tag: "installed site, no record yet", e: { appId: "org.webosphoenix.pwa.lichess", type: "web", main: "https://lichess.org/" }, kind: "web" },
                { tag: "developer push (nova, palm-install): Enyo 1", e: { appId: "com.example.devapp", type: "web", framework: "enyo1" }, kind: "legacy" },
                { tag: "developer push: Mojo", e: { appId: "com.example.mojoapp", type: "web", framework: "mojo" }, kind: "legacy" },
                { tag: "developer push: today's web app", e: { appId: "com.example.devapp", type: "web" }, kind: "web" },
                { tag: "sideloaded to a development catalog", e: { appId: "com.example.local", type: "web", appKind: "local" }, kind: "web" },
                { tag: "sideloaded Enyo 1 app", e: { appId: "com.example.local", type: "web", appKind: "local", framework: "enyo1" }, kind: "legacy" },
                { tag: ".ipk with a native program", e: { appId: "org.example.terminal", type: "native" }, kind: "native" },
                { tag: "PDK game (.ipk)", e: { appId: "com.example.game", type: "pdk" }, kind: "legacy" },
                { tag: "Flatpak", e: { appId: "org.gnome.Maps", type: "flatpak" }, kind: "native" },
                { tag: "Waydroid", e: { appId: "waydroid.org.fdroid.fdroid", type: "native" }, kind: "android" }
            ];
        }
        function test_kindOfEveryWayIn(data) {
            compare(AppKind.kindOf(data.e), data.kind);
        }

        // What an app's start page loads (shell/native/appframework.h):
        // Palm's Mojo (mojo.js, or Mojo's sources.json file
        // list) and Enyo 1 (Palm's .../enyo/1.0/framework/enyo.js; the core
        // apps' 0.10) are the original's; Enyo 2 and anything else are not.
        function test_frameworkOfAStartPage() {
            var dir = Qt.resolvedUrl("appkind-apps/");
            compare(AppFramework.of(dir + "mojo/", "index.html"), "mojo");
            compare(AppFramework.of(dir + "mojo-sources/", ""), "mojo");
            compare(AppFramework.of(dir + "enyo1/", "start.html"), "enyo1");
            compare(AppFramework.of(dir + "enyo1/", "index.html"), "", "its start page is appinfo.json's main");
            compare(AppFramework.of(dir + "enyo2/", "index.html"), "");
            compare(AppFramework.of(dir + "react/", "index.html"), "");
            compare(AppFramework.of(dir + "missing/", "index.html"), "");
            compare(AppFramework.of(dir + "react/", "https://example.org/"), "", "a site's page is not read");
            // The original apps themselves (the submodules, as the simulator lists them).
            var core = Qt.resolvedUrl("../../third_party/core-apps/");
            compare(AppFramework.of(core + "com.palm.app.calculator/", "index.html"), "enyo1");
            compare(AppFramework.of(core + "com.palm.app.calendar/", "index.html"), "enyo1", "Enyo 1 beside Palm's mojoloader.js");
        }

        // One tint per kind, each its own; the web's is the focus blue.
        function test_palette() {
            var seen = {};
            for (var i = 0; i < AppKind.KINDS.length; ++i) {
                var t = AppKind.tint(AppKind.KINDS[i], "");
                verify(t !== "", AppKind.KINDS[i] + " has a tint");
                verify(!seen[t], AppKind.KINDS[i] + "'s tint is its own");
                seen[t] = true;
            }
            compare(AppKind.tint("", "#123456"), "#123456");
            compare(AppKind.tint("other", "#123456"), "#123456");
            verify(Qt.colorEqual(AppKind.tint("web", ""), Theme.focusRing));
        }

        function test_labels() {
            compare(AppKind.label("phoenix"), "Phoenix app");
            compare(AppKind.label("legacy"), "Classic webOS app");
            compare(AppKind.label("web"), "Web app");
            compare(AppKind.label("native"), "Linux app");
            compare(AppKind.label("android"), "Android app");
            compare(AppKind.label(""), "");
        }

        // Hidden at rest; a faint fill under the pointer, a stronger one
        // pressed, the focus fill and a ring for the keyboard; high
        // contrast lightens it as it does the focus ring.
        function test_highlightStates() {
            highlight.kind = "android";
            verify(!highlight.visible);
            highlight.hovered = true;
            verify(highlight.visible);
            compare(highlight.border.width, 0);
            fuzzyCompare(highlight.color.a, 0.14, 0.01);
            highlight.pressed = true;
            fuzzyCompare(highlight.color.a, 0.31, 0.01);
            highlight.pressed = false;
            highlight.hovered = false;
            highlight.focused = true;
            fuzzyCompare(highlight.color.a, 0.19, 0.01);
            compare(highlight.border.width, Theme.px(2));
            verify(Qt.colorEqual(highlight.border.color, "#3DDC84"));
            highlight.kind = "";
            verify(Qt.colorEqual(highlight.border.color, Theme.focusRing), "no kind: the focus blue");
            highlight.kind = "native";
            Theme.highContrast = true;
            verify(Qt.colorEqual(highlight.border.color, Qt.lighter("#E8C547", 1.3)));
            fuzzyCompare(highlight.color.a, 0.38, 0.01);
            Theme.highContrast = false;
            highlight.focused = false;
            verify(!highlight.visible);
        }
    }
}
