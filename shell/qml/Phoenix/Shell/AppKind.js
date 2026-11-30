// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// An app's kind, for the shell: the tint of an app icon's hover, press
// and keyboard-focus highlight (AppKindHighlight.qml) and the line that
// heads its icon menu ("Android app"). A Phoenix addition (the owner,
// 30 November 2026). The kinds are the Marketplace's (docs/APP-STORE.md
// 3.17, apps/marketplace/service/lib/availability.json: phoenix, legacy,
// web, native), whose rules kindOf follows (availability.js kindOf), plus
// Android apps, which Waydroid lists as "waydroid.<package>"
// (docs/ANDROID.md, LuneOS's patched Waydroid). "local" (sideloaded) is
// the catalog's to know; in the launcher such an app is placed by its
// files like any other.
//
// What places an app, first to last (kindOf):
//   1. Waydroid's id, or appinfo.json type "android": Android.
//   2. appKind: the Marketplace's own record of where an app it installed
//      came from (packagesservice.js listInstalled, availability.kindOf:
//      the App Museum's and Preware's apps are legacy whatever their id),
//      which both app lists carry (SimWindowSource, LsmWindowSource
//      refreshInstalledKinds).
//   3. An installed site (org.webosphoenix.pwa.*, an http(s) start page): web.
//   4. Phoenix's ids: Phoenix.
//   5. The original's: appinfo.json type "pdk" (the PDK's native games),
//      framework "mojo" or "enyo1" (its start page loads Palm's Mojo or
//      Enyo 1: shell/native/appframework.h), or Palm's and HP's ids.
//   6. appinfo.json types of native programs: Linux.
//   7. Anything else: web.
//
// The palette, one tint per kind (on the launcher's dark wallpaper and
// the dock's glass; drawn at 14% for hover, 19% for focus, 31% pressed,
// the focus ring at full strength):
//
//   phoenix  #F0702A  ember: Phoenix's own apps and the system's
//   legacy   #B48CE6  lavender: the original webOS apps (Mojo, Enyo, PDK)
//   web      #2C8CE0  the focus blue: web apps and installed sites
//   native   #E8C547  amber: Linux programs (native, Flatpak, AppImage)
//   android  #3DDC84  green: Android apps through Waydroid
//
// Anything else (a launcher folder, an entry the shell cannot place)
// keeps the plain focus colour (Theme.focusRing).

.pragma library

var KINDS = ["phoenix", "legacy", "web", "native", "android"];

var TINTS = {
    phoenix: "#F0702A",
    legacy: "#B48CE6",
    web: "#2C8CE0",
    native: "#E8C547",
    android: "#3DDC84"
};

// Phoenix's own ids (availability.js PHOENIX_ID); its installed sites are
// web apps (org.webosphoenix.pwa.<site>, the Marketplace's RESERVED_NAME).
var PHOENIX_ID = /^(org|com)\.webosphoenix\./;
var PWA_ID = /^org\.webosphoenix\.pwa\./;
// The original apps' ids (com.palm.app.*, com.palm.sysapp.*; HP's own).
var LEGACY_ID = /^com\.(palm|hp)\./;
// appinfo.json "type"s of programs that are not web pages: OSE's native
// app types (native, native_builtin, native_appshell) and packaged Linux
// apps a device may list (flatpak, appimage). "pdk" is the original's
// native SDK: a classic webOS app.
var NATIVE_TYPES = ["native", "native_builtin", "native_appshell", "flatpak", "appimage"];

// The Marketplace's kinds it takes from an entry's appKind ("local" says
// only that it was sideloaded).
var MARKETPLACE_KINDS = ["phoenix", "legacy", "web", "native"];
// Palm's frameworks (AppFramework.of).
var LEGACY_FRAMEWORKS = ["mojo", "enyo1"];

// e: a launcher entry {appId or id, type (appinfo.json "type"), main,
// appKind (the Marketplace's), framework (AppFramework.of)}.
function kindOf(e) {
    if (!e)
        return "";
    var id = String(e.appId || e.id || "");
    var type = String(e.type || "").toLowerCase();
    if (id === "")
        return "";
    if (/^waydroid\./.test(id) || type === "android")
        return "android";
    if (MARKETPLACE_KINDS.indexOf(String(e.appKind || "")) >= 0)
        return String(e.appKind);
    if (PWA_ID.test(id) || /^https?:\/\//i.test(String(e.main || "")))
        return "web";
    if (PHOENIX_ID.test(id))
        return "phoenix";
    if (type === "pdk" || LEGACY_FRAMEWORKS.indexOf(String(e.framework || "")) >= 0 || LEGACY_ID.test(id))
        return "legacy";
    if (NATIVE_TYPES.indexOf(type) >= 0)
        return "native";
    return "web";
}

// The kind's tint, or fallback for none.
function tint(kind, fallback) {
    return TINTS[kind] || fallback;
}

// What the icon menu says the app is.
function label(kind) {
    switch (kind) {
    case "phoenix": return qsTr("Phoenix app");
    case "legacy": return qsTr("Classic webOS app");
    case "web": return qsTr("Web app");
    case "native": return qsTr("Linux app");
    case "android": return qsTr("Android app");
    }
    return "";
}
