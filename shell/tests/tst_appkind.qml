// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// An app's kind (AppKind.js): the rules that place an app, the palette,
// the icon menu's words, and the highlight's look in each state
// (AppKindHighlight). The launcher's own use is in tst_launcher.qml.

import QtQuick
import QtTest
import Phoenix.Shell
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
