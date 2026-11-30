// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.reset on a device: resetting and erasing, at the
// levels the user chooses (the owner, 29 November 2026: "reset should have
// the same variations that ios has and follow the different levels of
// erasing and reset that ios offers. the user should be able to choose the
// level of erasing"). iOS's Settings > General > Transfer or Reset iPhone >
// Reset has five resets and an erase; webOS had a middle erase that iOS has
// not (Device Info's "Erase Apps & Data", which kept the USB drive's files:
// com.palm.storage/erase/EraseVar, luna-systemui
// app/SystemManagerAlerts/SystemManagerAlerts.js:404, 439, 542, 592; and its
// "Full Erase", erase/EraseAll, core-apps
// com.palm.app.accounts/source/palmID/DeviceEraseConfirmDialog.js:26-36).
// So, from the least to the most:
//
//   resetKeyboardDictionary  the words the keyboard learned and the words
//                            added to the personal dictionary (its shortcuts
//                            are kept)
//   resetHomeScreen          the launcher's pages, tabs and dock as they
//                            first were
//   resetLocationPrivacy     every app's answer to "may it have your
//                            location?": each asks again
//   resetNetworkSettings     Wi-Fi networks and their passwords, VPN
//                            profiles, cellular settings (data, roaming, the
//                            network type), the proxy
//   resetSettings            Reset All Settings: everything above, and every
//                            preference and system setting back to its
//                            default; data, media, accounts, apps and the
//                            keyboards the user added kept
//   eraseUserData            Erase Apps & Data (webOS): apps, their data,
//                            accounts and settings; the files on the USB
//                            drive (/media/internal) kept
//   fullErase                Erase All Content and Settings (iOS) = Full
//                            Erase (webOS): the USB drive's files too
//
// and levels {} -> {levels: [{id, method, title, summary, clears, keeps,
// erases, restarts}]}, what each clears and keeps (Settings' Reset page
// lists them from here; describe is its other name).
//
// Every level is two calls: without a token the service does nothing and
// answers {returnValue: false, errorCode: CONFIRM_REQUIRED, token,
// expiresIn}; the same method again with {token} (one use, for that caller
// and that level, within expiresIn) does it. And only a caller holding
// phoenix.reset.management may ask at all (the hub refuses the others: the
// api file; the service checks again, deps.groupsOf: what luna-service2's
// client-permission files give the caller).
//
// The resets change what they reset live, through the services that keep
// it (the settings service, the system service's preferences, connman's
// Wi-Fi profiles, the VPN service, com.palm.wan and the telephony service,
// the shell's layout through org.webosphoenix.shellhost, the location
// permissions). A service a device does not have yet is skipped and named
// in the answer ({skipped: [{store, error}]}), never a failure of the rest.
//
// The erases never delete anything live, under the running services: they
// write which erase is due (deps.flag: /var/lib/phoenix/reset/pending, which
// is /data/phoenix/reset/pending on the A/B layout) and restart; at the next
// boot phoenix-reset.service (erase-at-boot.sh, before /var, /home and
// /media are mounted) clears the data and starts the system clean, into
// First Use. The enrolled fingerprints go with both erases, as an iPhone's
// erase takes Touch ID's (and Reset All Settings keeps them, above):
// com.webosphoenix.biometric's names and ids in /var/lib/phoenix/biometric,
// fprintd's prints in /var/lib/fprint (erase-at-boot.sh). Nothing of the
// system is touched: the root slots, RAUC's state
// (/data/rauc) and com.palm.update's (/var/lib/phoenix/updates) stay. The
// OAuth service's sealed tokens and the search index go at once, before the
// restart (docs/PRE-IMAGE-CHECKLIST.md R1).
//
// createReset(deps) -> {methods: {name: (params, caller) -> Promise<reply>}}
// deps: {call(uri, params) -> Promise<payload>, groupsOf(caller) -> groups,
//        flag: {write(level)}, restart(), now(), token(), log?}
// STATUS: written against the tests (reset.test.ts); not yet run on a device.

"use strict";

var SERVICE = "org.webosphoenix.service.reset";
var GROUP = "phoenix.reset.management";
var TOKEN_MS = 60000;
// The errors' codes (errorCode is a number on the bus).
var CONFIRM_REQUIRED = 1, BAD_TOKEN = 2, DENIED = 3, FAILED = 4;

// What a level can clear, each one a store on the device (and its
// counterpart in the simulator, runtime/phoenix-runtime.js "reset").
var STORES = {
    preferences:   "Preferences (sounds and volumes, screen and lock timing, gestures, accessibility, Wi-Fi, Bluetooth and airplane mode on or off, the clipboard's and tracker detection's settings)",
    systemSettings: "System settings (brightness)",
    wifi:          "Wi-Fi networks and their passwords, and the system certificates' trust",
    vpn:           "VPN profiles",
    cellular:      "Cellular data, data roaming, the network type and Personal Hotspot",
    keyboard:      "Words the keyboard learned and words added to the dictionary",
    launcher:      "The launcher's pages, tabs and dock",
    location:      "Location Services and apps' location permissions",
    accounts:      "Accounts and their sign-ins",
    apps:          "Apps you installed",
    appData:       "Apps' data (contacts, messages, memos, calendars)",
    passcode:      "The device's PIN or password, and its fingerprints",
    files:         "Files on the USB drive (pictures, music, videos, documents)",
    language:      "Language, region and time zone",
    wallpaper:     "Wallpaper",
    system:        "webOS Phoenix itself and its updates"
};

var ALL_RESETS = ["preferences", "systemSettings", "wifi", "vpn", "cellular", "keyboard", "launcher", "location"];
var LEVELS = [
    { id: "keyboard", method: "resetKeyboardDictionary", title: "Reset Keyboard Dictionary",
      summary: "Forgets the words the keyboard learned and the ones you added. Your text shortcuts are kept.",
      clears: ["keyboard"] },
    { id: "homeScreen", method: "resetHomeScreen", title: "Reset Home Screen Layout",
      summary: "Puts the launcher's pages, tabs and dock back as they first were. No app is removed.",
      clears: ["launcher"] },
    { id: "locationPrivacy", method: "resetLocationPrivacy", title: "Reset Location & Privacy",
      summary: "Forgets which apps may use your location; each one asks again.",
      clears: ["location"] },
    { id: "network", method: "resetNetworkSettings", title: "Reset Network Settings",
      summary: "Forgets Wi-Fi networks and passwords, VPN profiles and cellular settings.",
      clears: ["wifi", "vpn", "cellular"] },
    { id: "settings", method: "resetSettings", title: "Reset All Settings",
      summary: "Puts every setting back to its default, network and keyboard settings included. Your data, files, apps, accounts and added keyboards are kept.",
      clears: ALL_RESETS },
    { id: "eraseUserData", method: "eraseUserData", title: "Erase Apps & Data",
      summary: "Erases your apps, accounts, data and settings, then restarts. The files on the USB drive are kept.",
      clears: ALL_RESETS.concat(["accounts", "apps", "appData", "passcode", "language", "wallpaper"]), erases: true },
    { id: "fullErase", method: "fullErase", title: "Erase All Content and Settings",
      summary: "Erases everything, the files on the USB drive too, then restarts as new (webOS's Full Erase).",
      clears: ALL_RESETS.concat(["accounts", "apps", "appData", "passcode", "language", "wallpaper", "files"]), erases: true }
];
LEVELS.forEach(function (l) {
    l.erases = !!l.erases;
    l.restarts = l.erases;
    l.keeps = Object.keys(STORES).filter(function (s) { return l.clears.indexOf(s) < 0; });
});
var METHODS = ["levels", "describe"].concat(LEVELS.map(function (l) { return l.method; }));

// Every saved preference's default: generated from the one table, the
// simulator's runtime's (tools/gen-reset-defaults.cjs; runtime
// defaultPrefs). luna-sysservice has no reset of its own, so Reset All
// Settings sets each back. Kept by it, as iOS keeps them: the language,
// region and time zone (and taking the zone from the network), the
// wallpapers; and what is data, not a setting: First Use's, Emergency Info.
// apps/shared/luna/src/preferences-reset.test.ts fails when a writer (an
// app, the shell, a service) sets a key that is in neither list.
var DEFAULT_PREFERENCES = require("./default-preferences.json");
// The kill switch's record (killSwitchApplied, killSwitchPrior: what the
// shell did for the switch's position and the setting as it was before) is
// the hardware's state, not a setting: the shell reads it at start
// (LsmSystemStatus.qml), so a reset under it would leave the next boot out
// of step with the switch. Its job (deviceKeys) is a setting and is reset.
// One exception: with the switch holding Do Not Disturb or airplane mode,
// the prior becomes the reset's default for that setting (KILL_SWITCH_JOBS;
// resetPreferences), so the switch off gives the reset's state; the shell
// takes it from the preference while the switch holds
// (killSwitchPriorReported). killSwitchApplied stays as it is.
var KEPT_PREFERENCES = ["locale", "region", "timeZone", "useNetworkTimeZone", "wallpaper", "dockwallpaper",
                        "firstUse", "firstUseComplete", "emergencyInfo", "killSwitchApplied", "killSwitchPrior"];
// The keyboards the user added, in their order, are kept too, as iOS's
// Reset All Settings keeps Settings > General > Keyboard > Keyboards; only
// an erase clears them (the owner, 30 November 2026: "Reset does not clear
// keyboards; the full reset option does. Like iOS."). They are these keys of
// x_palm_virtualkeyboard_prefs: the layouts and languages (keyboards,
// VirtualKeyboardPreferences.cpp) and the whole keyboards (installed, GAPS
// V7); its other keys (clicks, suggestions, auto-correction, ...) and
// x_palm_virtualkeyboard_settings (the one in use, the size) go back to their
// defaults, the first keyboard of the list then in use.
var KEPT_KEYBOARD_PREFS = ["keyboards", "installed"];
// The kill switch's jobs that hold a setting, and its preference
// (DeviceKeys.qml: Do Not Disturb is the ringer silent, muteSound).
var KILL_SWITCH_JOBS = { dnd: "muteSound", airplane: "airplaneMode" };
// The settings service's keys Phoenix writes: brightness is reset (its
// description is Phoenix's, meta-phoenix phoenix-settingsservice-conf); the
// language (localeInfo) and the units (Language & Region) are kept.
var SYSTEM_SETTINGS = { reset: { picture: ["backlight"] }, kept: { "": ["localeInfo", "measurementUnits"] } };

// Every setting Settings' pages, First Use and the shell's system menu
// write to a service other than the preferences, and what the reset does
// with it (apps/shared/luna/src/service-writes.test.ts fails when a page
// writes one that is not here). "reset": the level's calls below put it back
// as on a new device, through that service (Reset All Settings does every
// level's); "kept": on purpose, as iOS keeps it; "action": not a setting.
var R = function (level, why) { return { how: "reset", level: level, why: why }; };
var K = function (why) { return { how: "kept", why: why }; };
var A = function (why) { return { how: "action", why: why }; };
var SERVICE_WRITES = {
    "com.webos.service.systemservice/setPreferences": R("settings", "the preferences: default-preferences.json, but what is kept (KEPT_PREFERENCES)"),
    "com.webos.service.systemservice/time/setSystemTime": A("sets the clock once; Set Automatically is a preference"),
    "com.webos.settingsservice/setSystemSettings": R("settings", "brightness reset; the language and units kept (SYSTEM_SETTINGS)"),
    "com.webos.settingsservice/resetSystemSettings": A("a reset itself"),
    "com.webos.service.audio/master/setVolume": R("settings", "Sounds & Ringtones: the system volume"),
    "com.webos.service.audio/master/muteVolume": R("settings", "Sounds & Ringtones: Mute all sounds"),
    "com.webos.service.audio/setInputVolume": R("settings", "Sounds & Ringtones: the ringer, alert, media and feedback volumes"),
    "com.webos.service.audio/playSound": A("plays a tone to try it"),
    "com.webos.service.audio/playFeedback": A("plays a feedback sound"),
    "com.webos.service.audio/controlPlayback": A("stops a tone being tried"),
    "com.webos.service.wifi/setstate": R("settings", "Wi-Fi on, as on a new device"),
    "com.webos.service.wifi/connect": R("network", "the network joined and its password, kept as a profile: Reset Network Settings forgets them"),
    "com.webos.service.wifi/deleteprofile": R("network", "a profile forgotten (Reset Network Settings forgets them all)"),
    "com.webos.service.connectionmanager/setstate": R("settings", "airplane mode off"),
    "com.webos.service.bluetooth2/adapter/setState": R("settings", "Bluetooth off, Phoenix's default; turning it off keeps the pairings"),
    "com.webos.service.bluetooth2/adapter/pair": K("the devices paired: iOS's Reset All Settings keeps Bluetooth pairings too"),
    "com.webos.service.bluetooth2/adapter/unpair": K("a pairing removed by the user; the pairings are kept"),
    "com.webos.service.bluetooth2/adapter/startDiscovery": A("looks for devices"),
    "com.webos.service.bluetooth2/adapter/cancelDiscovery": A("stops looking for devices"),
    "com.webos.service.vpn/addProfile": R("network", "a VPN profile: Reset Network Settings deletes them"),
    "com.webos.service.vpn/updateProfile": R("network", "a VPN profile: Reset Network Settings deletes them"),
    "com.webos.service.vpn/deleteProfile": R("network", "a VPN profile deleted (Reset Network Settings deletes them all)"),
    "com.webos.service.vpn/connect": A("connects"),
    "com.webos.service.vpn/disconnect": A("disconnects"),
    "com.webos.service.vpn/uiPromptResponse": A("answers a sign-in prompt"),
    "com.palm.wan/set": R("network", "Data Usage and Data Roaming"),
    "com.palm.telephony/roamModeSet": R("network", "voice roaming"),
    "com.palm.telephony/ratSet": R("network", "the network type"),
    "com.palm.telephony/callWaitingSet": K("call waiting is the carrier's setting, kept by the network"),
    "com.palm.telephony/clirSet": K("showing the caller ID is the carrier's setting, kept by the network"),
    "com.palm.telephony/forwardRegister": K("call forwarding is the carrier's setting, kept by the network"),
    "com.palm.telephony/voicemailNumberSet": K("the voicemail number is the carrier's, kept as the SIM has it"),
    "com.palm.telephony/answer": A("a call"), "com.palm.telephony/dial": A("a call"), "com.palm.telephony/hangup": A("a call"),
    "com.palm.telephony/hold": A("a call"), "com.palm.telephony/unhold": A("a call"), "com.palm.telephony/ignore": A("a call"),
    "com.palm.telephony/muteSet": A("a call's microphone"), "com.palm.telephony/speakerSet": A("a call's speaker"),
    "com.palm.telephony/sendDtmf": A("a call's tones"),
    "org.webosphoenix.tethering/setWifi": R("network", "Personal Hotspot over Wi-Fi off (iOS's Reset Network Settings); its name and password are kept"),
    "org.webosphoenix.tethering/setUsb": R("network", "Personal Hotspot over USB off"),
    "com.palm.certificatemanager/setcertificatetrust": R("network", "the system certificates' trust as shipped (iOS: trusted certificates untrusted)"),
    "com.palm.certificatemanager/restorecertificates": R("network", "the system certificates' trust as shipped; the certificates the user added stay, trusted as they were"),
    "com.palm.certificatemanager/addcertificate": K("certificates the user added are data, as a profile on iOS"),
    "com.palm.certificatemanager/removecertificate": K("a certificate removed by the user"),
    "com.webos.service.location/setState": R("locationPrivacy", "Location Services on (GPS and network)"),
    "org.webosphoenix.service.location/setPermission": R("locationPrivacy", "an app's location answer"),
    "org.webosphoenix.service.location/removePermission": R("locationPrivacy", "an app's location answer forgotten"),
    "org.webosphoenix.clipboard/setSettings": R("settings", "the clipboard's settings, with prune: false so no clip goes (the limits apply to the clips copied from now on)"),
    "org.webosphoenix.clipboard/add": K("a clip: data"), "org.webosphoenix.clipboard/update": K("a clip: data"),
    "org.webosphoenix.clipboard/delete": K("a clip: data"), "org.webosphoenix.clipboard/clear": K("the history: data"),
    "org.webosphoenix.clipboard/pin": K("a clip: data"), "org.webosphoenix.clipboard/unpin": K("a clip: data"),
    "org.webosphoenix.clipboard/setCategory": K("a clip's category: data"), "org.webosphoenix.clipboard/addCategory": K("a category: data"),
    "org.webosphoenix.clipboard/renameCategory": K("a category: data"), "org.webosphoenix.clipboard/deleteCategory": K("a category: data"),
    "org.webosphoenix.clipboard/reorderCategories": K("the categories: data"),
    "org.webosphoenix.clipboard/paste": A("pastes"), "org.webosphoenix.clipboard/reveal": A("shows a masked clip"),
    "org.webosphoenix.trackers/setEnabled": R("settings", "tracker detection on; the trackers seen and ignored are kept"),
    "org.webosphoenix.trackers/setSensitivity": R("settings", "tracker detection's sensitivity, medium"),
    "org.webosphoenix.trackers/setScanMode": R("settings", "tracker detection's scan, balanced"),
    "org.webosphoenix.trackers/ignore": K("a tracker the user ignored: data"),
    "org.webosphoenix.trackers/clear": K("the trackers seen: data"),
    "org.webosphoenix.trackers/playSound": A("rings a tracker"), "org.webosphoenix.trackers/stopSound": A("stops it"),
    "com.palm.update/setPreferences": R("settings", "Download updates automatically on; the channel (stable or beta) kept, as an enrolment"),
    "com.palm.update/check": A("an update"), "com.palm.update/download": A("an update"), "com.palm.update/installNow": A("an update"),
    "com.palm.update/InstallLater": A("an update"), "com.palm.update/cancel": A("an update"),
    "org.webosphoenix.hardware/setPreferences": R("settings", "sending the hardware report off"),
    "org.webosphoenix.hardware/install": K("drivers and firmware installed: the system's"),
    "org.webosphoenix.hardware/remove": K("drivers and firmware removed: the system's"),
    "org.webosphoenix.hardware/addSource": K("a driver source the user added, with its trust: kept, as installed software"),
    "org.webosphoenix.hardware/removeSource": K("a driver source removed"),
    "org.webosphoenix.hardware/trustSource": K("a driver source's trust, kept with it"),
    "org.webosphoenix.hardware/refresh": A("reads the catalog"), "org.webosphoenix.hardware/sendReport": A("sends the report"),
    "com.palm.universalsearch/setSearchPreference": K("Just Type's engines: its service (LuneOS's luna-universalsearchmgr) has no reset, and its defaults are its own file; to do"),
    "com.palm.universalsearch/updateSearchItem": K("Just Type's engines (as above)"),
    "com.palm.universalsearch/updateAllSearchItems": K("Just Type's engines (as above)"),
    "com.palm.universalsearch/reorderSearchItem": K("Just Type's engines (as above)"),
    "com.palm.universalsearch/setCustomSearchEngine": K("a search engine the user added: data"),
    "com.palm.applicationManager/setDockModeLaunchPoints": K("the apps chosen for Exhibition: what the user put there, as the launcher's apps"),
    "com.palm.applicationManager/addDockModeLaunchPoint": K("an app added to Exhibition"),
    "com.palm.applicationManager/removeDockModeLaunchPoint": K("an app taken out of Exhibition"),
    "com.palm.systemmanager/setDevicePasscode": K("the passcode: iOS keeps it"),
    "com.palm.systemmanager/matchDevicePasscode": A("checks the passcode"),
    // The fingerprints (services/biometric), as the passcode: iOS's Reset
    // All Settings keeps Touch ID's fingerprints and its unlock setting.
    "com.webosphoenix.biometric/enroll": K("a fingerprint added, kept with the passcode, as iOS keeps Touch ID's"),
    "com.webosphoenix.biometric/rename": K("a fingerprint's name, kept with it"),
    "com.webosphoenix.biometric/remove": K("a fingerprint removed by the user"),
    "com.webosphoenix.biometric/setUnlockEnabled": K("fingerprint unlock, kept with the fingerprints and the passcode"),
    "com.webosphoenix.biometric/authorize": A("the passcode asked before the fingerprints change"),
    "com.webosphoenix.biometric/cancelEnroll": A("stops adding a fingerprint"),
    "com.webosphoenix.biometric/authenticate": A("a finger read"),
    "com.webosphoenix.biometric/cancelAuthenticate": A("stops a finger read"),
    "com.palm.systemmanager/enableFpsCounter": K("a Developer Mode tool, as Developer Mode is kept"),
    "com.palm.systemmanager/enableTouchPlot": K("a Developer Mode tool, as Developer Mode is kept"),
    "com.webos.service.devmode/setDevMode": K("Developer Mode: turning it off restarts the device; kept, as a security choice"),
    "org.webosphoenix.nova/setOptions": K("dev push's options, Developer Mode's"),
    "org.webosphoenix.nova/pairStart": K("a computer paired for dev push, as a pairing"),
    "org.webosphoenix.nova/pairCancel": A("stops pairing"), "org.webosphoenix.nova/removeKey": K("a computer unpaired"),
    "org.webosphoenix.nova/apply": A("dev push"), "org.webosphoenix.nova/decline": A("dev push"),
    "org.webosphoenix.nova/restartNow": A("dev push"), "org.webosphoenix.nova/revert": A("dev push"),
    "org.webosphoenix.earbuds/connect": K("earbuds paired, as a Bluetooth pairing"),
    "org.webosphoenix.earbuds/forget": K("earbuds forgotten by the user"),
    "org.webosphoenix.earbuds/cancelConnect": A("stops connecting"),
    "org.webosphoenix.earbuds/rename": K("the earbuds' own name, kept with their pairing"),
    "org.webosphoenix.earbuds/setNoiseMode": K("the earbuds' own setting, kept in them with their pairing"),
    "org.webosphoenix.earbuds/setEarDetection": K("the earbuds' own setting, kept with their pairing"),
    "org.webosphoenix.earbuds/setConversationAwareness": K("the earbuds' own setting, kept with their pairing"),
    "org.webosphoenix.service.account/signIn": K("the Phoenix Account: an account, kept"),
    "org.webosphoenix.service.account/signOut": K("the Phoenix Account"),
    "org.webosphoenix.service.account/cancelSignIn": A("stops signing in"),
    "org.webosphoenix.service.account/refresh": A("reads the account"),
    "org.webosphoenix.service.account/setServers": K("Developer Mode's platform servers, kept as Developer Mode is"),
    "org.webosphoenix.service.backup/configure": K("where backups go and their passphrase, with the account, as iOS keeps iCloud Backup"),
    "org.webosphoenix.service.backup/backupNow": A("a backup"), "org.webosphoenix.service.backup/restore": A("a restore"),
    "org.webosphoenix.service.backup/deleteBackup": A("a backup deleted"),
    "org.webosphoenix.filemanager/write": A("a file"), "org.webosphoenix.filemanager/mkdir": A("a folder"),
    "org.webosphoenix.filemanager/copy": A("a file"), "org.webosphoenix.filemanager/move": A("a file"),
    "org.webosphoenix.filemanager/remove": A("a file"), "org.webosphoenix.filemanager/open": A("a file"),
    "org.webosphoenix.filemanager/cancel": A("a transfer"),
    "org.webosphoenix.usb/mount": A("a drive"), "org.webosphoenix.usb/unmount": A("a drive"),
    "org.webosphoenix.tts/speak": A("speaks"), "org.webosphoenix.tts/stop": A("stops speaking"),
    "com.palm.appinstaller/installNoVerify": A("installs an app"),
    "com.palm.power/shutdown/machineReboot": A("restarts"),
    "com.webos.applicationManager/launch": A("opens an app"), "com.webos.applicationManager/open": A("opens an app")
};
// The calls that put those back, by level: the values of a new device
// (the simulator's runtime/phoenix-runtime.js defaults, which it resets with
// the same calls). Reset All Settings makes every level's.
var SERVICE_RESETS = [
    { level: "network", uri: "luna://org.webosphoenix.tethering/setWifi", params: { enabled: false } },
    { level: "network", uri: "luna://org.webosphoenix.tethering/setUsb", params: { enabled: false } },
    { level: "network", uri: "luna://com.palm.certificatemanager/restorecertificates", params: {} },
    { level: "locationPrivacy", uri: "luna://com.webos.service.location/setState", params: { Handler: "gps", state: true } },
    { level: "locationPrivacy", uri: "luna://com.webos.service.location/setState", params: { Handler: "network", state: true } },
    { level: "settings", uri: "luna://com.webos.service.audio/master/setVolume", params: { soundOutput: "alsa", volume: 60 } },
    { level: "settings", uri: "luna://com.webos.service.audio/master/muteVolume", params: { soundOutput: "alsa", mute: false } },
    { level: "settings", uri: "luna://com.webos.service.audio/setInputVolume", params: { streamType: "pringtones", volume: 80 } },
    { level: "settings", uri: "luna://com.webos.service.audio/setInputVolume", params: { streamType: "palerts", volume: 70 } },
    { level: "settings", uri: "luna://com.webos.service.audio/setInputVolume", params: { streamType: "pmedia", volume: 60 } },
    { level: "settings", uri: "luna://com.webos.service.audio/setInputVolume", params: { streamType: "pfeedback", volume: 50 } },
    // Airplane mode off first: it holds the radios.
    { level: "settings", uri: "luna://com.webos.service.connectionmanager/setstate", params: { offlineMode: "disabled" } },
    { level: "settings", uri: "luna://com.webos.service.wifi/setstate", params: { state: "enabled" } },
    { level: "settings", uri: "luna://com.webos.service.bluetooth2/adapter/setState", params: { powered: false } },
    // prune: false: the clips stay (setSettings would drop those over the
    // limits at once); the limits apply to the clips copied from now on.
    { level: "settings", uri: "luna://org.webosphoenix.clipboard/setSettings",
      params: { enabled: true, keyboardKey: true, maxItems: 100, keepFor: "week", clearOnLock: false, sensitive: "mask",
                detectSecrets: true, excludedApps: [], prune: false } },
    { level: "settings", uri: "luna://org.webosphoenix.trackers/setEnabled", params: { enabled: true } },
    { level: "settings", uri: "luna://org.webosphoenix.trackers/setSensitivity", params: { sensitivity: "medium" } },
    { level: "settings", uri: "luna://org.webosphoenix.trackers/setScanMode", params: { mode: "balanced" } },
    { level: "settings", uri: "luna://com.palm.update/setPreferences", params: { autoDownload: true } },
    { level: "settings", uri: "luna://org.webosphoenix.hardware/setPreferences", params: { reportEnabled: false } }
];
// The services the levels' own code (below) calls to reset what they reset.
var LIVE_URIS = {
    settings: ["com.webos.service.systemservice/setPreferences", "com.webos.settingsservice/setSystemSettings"],
    network: ["com.webos.service.wifi/connect", "com.webos.service.wifi/deleteprofile", "com.webos.service.vpn/addProfile",
              "com.webos.service.vpn/updateProfile", "com.webos.service.vpn/deleteProfile", "com.palm.wan/set",
              "com.palm.telephony/roamModeSet", "com.palm.telephony/ratSet", "com.palm.certificatemanager/setcertificatetrust"],
    locationPrivacy: ["org.webosphoenix.service.location/setPermission", "org.webosphoenix.service.location/removePermission"]
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }
// x_palm_virtualkeyboard_prefs' default (a JSON string) with the user's
// keyboards (KEPT_KEYBOARD_PREFS) from what it is now.
function withKeptKeyboards(now, d) {
    var cur = now, out;
    if (typeof cur === "string") { try { cur = JSON.parse(cur); } catch (e) { cur = null; } }
    try { out = JSON.parse(d); } catch (e) { out = {}; }
    if (!cur || typeof cur !== "object" || !out || typeof out !== "object") return d;
    KEPT_KEYBOARD_PREFS.forEach(function (k) { if (Array.isArray(cur[k]) && cur[k].length) out[k] = cur[k]; });
    return JSON.stringify(out);
}
function describe(l) {
    return { id: l.id, method: l.method, title: l.title, summary: l.summary, clears: l.clears.slice(),
             keeps: l.keeps.slice(), erases: l.erases, restarts: l.restarts };
}

function createReset(deps) {
    var log = deps.log || function () {};
    var now = deps.now || function () { return Date.now(); };
    var tokens = {};   // token -> {caller, level, until}

    function fail(code, text, extra) {
        var r = { returnValue: false, errorCode: code, errorText: text };
        for (var k in extra || {}) r[k] = extra[k];
        return r;
    }
    function ok(extra) {
        var r = { returnValue: true };
        for (var k in extra || {}) r[k] = extra[k];
        return r;
    }
    // A call's answer, failed or not: the payload, or {returnValue: false}.
    function ask(uri, params) {
        return Promise.resolve().then(function () { return deps.call(uri, params || {}); })
            .then(function (r) { return r || fail(-1, "no answer"); },
                  function (e) { return fail(-1, String(e && e.message || e)); });
    }

    // ---- The live resets: each pushes {store, error} into skipped for what it could not do.
    function needed(r, store, skipped) {
        if (r.returnValue === false) skipped.push({ store: store, error: r.errorText || "failed" });
        return r.returnValue !== false;
    }
    function resetKeyboard(skipped) {
        var keys = ["x_palm_textinput", "x_palm_virtualkeyboard_prefs"];
        return ask("luna://com.webos.service.systemservice/getPreferences", { keys: keys }).then(function (r) {
            if (!needed(r, "keyboard", skipped)) return;
            // The words added to the dictionary go (Text Assist's shortcuts stay).
            var ti = r.x_palm_textinput && typeof r.x_palm_textinput === "object" ? clone(r.x_palm_textinput) : {};
            ti.userWords = [];
            ti.removedWords = {};
            // The keyboard drops what it learned before ForgetWords, in its
            // own preferences (a JSON string; Settings' Forget Learned Words:
            // DeviceKeyboard.js textAssist forgetWords, VirtualKeyboard.qml
            // _forgetIfAsked).
            var kb = r.x_palm_virtualkeyboard_prefs;
            if (typeof kb === "string") { try { kb = JSON.parse(kb); } catch (e) { kb = null; } }
            kb = kb && typeof kb === "object" ? kb : {};
            kb.ForgetWords = now();
            return ask("luna://com.webos.service.systemservice/setPreferences", { x_palm_textinput: ti, x_palm_virtualkeyboard_prefs: JSON.stringify(kb) })
                .then(function (s) { needed(s, "keyboard", skipped); });
        });
    }
    function resetLauncher(skipped) {
        // The shell keeps the layout; it builds it again from the apps
        // (Shell.restoreLauncherLayout, null).
        return ask("luna://org.webosphoenix.shellhost/post", { type: "resetLauncherLayout", payload: {} })
            .then(function (r) { needed(r, "launcher", skipped); });
    }
    function resetLocation(skipped) {
        var P = "luna://org.webosphoenix.service.location/";
        return ask(P + "getPermissions", {}).then(function (r) {
            if (!needed(r, "location", skipped)) return;
            return (r.permissions || []).reduce(function (p, perm) {
                return p.then(function () {
                    return ask(P + "removePermission", { appId: perm.appId }).then(function (x) { needed(x, "location", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetWifi(skipped) {
        var W = "luna://com.webos.service.wifi/";
        return ask(W + "getprofilelist", {}).then(function (r) {
            // webos-connman-adapter answers "Profile not found" with none.
            var list = r.returnValue === false ? [] : r.profileList || [];
            if (r.returnValue === false && !/not found/i.test(r.errorText || "")) needed(r, "wifi", skipped);
            return list.reduce(function (p, e) {
                var id = e.wifiProfile ? e.wifiProfile.profileId : e.profileId;
                return p.then(function () {
                    return ask(W + "deleteprofile", { profileId: id }).then(function (x) { needed(x, "wifi", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetVpn(skipped) {
        var V = "luna://com.webos.service.vpn/";
        return ask(V + "getProfileList", {}).then(function (r) {
            if (!needed(r, "vpn", skipped)) return;
            return (r.vpnProfiles || []).reduce(function (p, e) {
                return p.then(function () {
                    return ask(V + "deleteProfile", { vpnProfileName: e.vpnProfileName }).then(function (x) { needed(x, "vpn", skipped); });
                });
            }, Promise.resolve());
        });
    }
    function resetCellular(skipped) {
        // The defaults: data on, data roaming off, voice roaming and the
        // network type automatic (NetworkPref.js; the runtime's telephony).
        return ask("luna://com.palm.wan/set", { disablewan: "off", roamguard: "enable" })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.palm.telephony/roamModeSet", { mode: "automatic" }); })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.palm.telephony/ratSet", { mode: "automatic" }); })
            .then(function (r) { needed(r, "cellular", skipped); })
            .then(function () { return ask("luna://com.webos.service.systemservice/setPreferences", { networkProxy: clone(DEFAULT_PREFERENCES.networkProxy) }); })
            .then(function (r) { needed(r, "cellular", skipped); });
    }
    function resetNetwork(skipped) {
        return resetWifi(skipped).then(function () { return resetVpn(skipped); })
            .then(function () { return resetCellular(skipped); })
            .then(function () { return serviceResets("network", skipped); });
    }
    // SERVICE_RESETS' calls for a level, each through its service.
    function serviceResets(level, skipped) {
        return SERVICE_RESETS.filter(function (c) { return c.level === level; }).reduce(function (p, c) {
            var store = level === "locationPrivacy" ? "location" : level === "settings" ? "preferences"
                : /certificate/.test(c.uri) ? "wifi" : "cellular";
            return p.then(function () { return ask(c.uri, clone(c.params)); }).then(function (r) { needed(r, store, skipped); });
        }, Promise.resolve());
    }
    function resetPreferences(skipped) {
        var keys = Object.keys(DEFAULT_PREFERENCES).filter(function (k) { return KEPT_PREFERENCES.indexOf(k) < 0; });
        return ask("luna://com.webos.service.systemservice/getPreferences", { keys: keys.concat(["killSwitchApplied"]) }).then(function (r) {
            if (!needed(r, "preferences", skipped)) return;
            var set = {};
            // The switch on, holding its job's setting: what it puts back
            // when it goes off is the reset's default for that setting (the
            // owner's decision, 30 November 2026), not the state from
            // before the reset. Its held effect stays while it is on (the
            // shell's DeviceKeys holds it); killSwitchApplied is kept.
            if (Object.prototype.hasOwnProperty.call(KILL_SWITCH_JOBS, r.killSwitchApplied))
                set.killSwitchPrior = DEFAULT_PREFERENCES[KILL_SWITCH_JOBS[r.killSwitchApplied]] ? "on" : "off";
            keys.forEach(function (k) {
                var d = clone(DEFAULT_PREFERENCES[k]);
                // Text Assist's options go back; its shortcuts are kept.
                if (k === "x_palm_textinput" && r[k] && Array.isArray(r[k].shortcuts)) d.shortcuts = r[k].shortcuts;
                // The keyboards the user added are kept; their settings go back.
                if (k === "x_palm_virtualkeyboard_prefs") d = withKeptKeyboards(r[k], d);
                if (JSON.stringify(r[k]) !== JSON.stringify(d)) set[k] = d;
            });
            if (!Object.keys(set).length) return;
            return ask("luna://com.webos.service.systemservice/setPreferences", set).then(function (s) { needed(s, "preferences", skipped); });
        }).then(function () {
            return Object.keys(SYSTEM_SETTINGS.reset).reduce(function (p, category) {
                return p.then(function () {
                    return ask("luna://com.webos.settingsservice/resetSystemSettings", { category: category, keys: SYSTEM_SETTINGS.reset[category] })
                        .then(function (x) { needed(x, "systemSettings", skipped); });
                });
            }, Promise.resolve());
        });
    }
    // The order: the preferences first (they put x_palm_textinput back),
    // then the keyboard's words over them.
    var LIVE = {
        keyboard: resetKeyboard,
        homeScreen: resetLauncher,
        locationPrivacy: function (skipped) {
            return resetLocation(skipped).then(function () { return serviceResets("locationPrivacy", skipped); });
        },
        network: resetNetwork,
        settings: function (skipped) {
            return resetPreferences(skipped).then(function () { return resetNetwork(skipped); })
                .then(function () { return resetKeyboard(skipped); })
                .then(function () { return resetLauncher(skipped); })
                .then(function () { return LIVE.locationPrivacy(skipped); })
                .then(function () { return serviceResets("settings", skipped); });
        }
    };

    function erase(level) {
        // Phoenix's own secrets at once (docs/PRE-IMAGE-CHECKLIST.md R1),
        // then the rest at the next boot.
        return ask("luna://org.webosphoenix.service.oauth/wipe", {}).then(function () {
            return ask("luna://org.webosphoenix.service.index/wipe", {});
        }).then(function () {
            deps.flag.write(level === "fullErase" ? "full" : "erase");
            log(level + ": scheduled for the next boot; restarting");
            return ok({ level: level, restarting: true });
        });
    }

    function run(l, p, caller) {
        var groups = (deps.groupsOf && deps.groupsOf(caller)) || [];
        if (groups.indexOf(GROUP) < 0)
            return Promise.resolve(fail(DENIED, "Not permitted: " + (caller || "this caller") + " does not hold " + GROUP));
        var t = now();
        Object.keys(tokens).forEach(function (k) { if (tokens[k].until < t) delete tokens[k]; });
        if (p.token === undefined || p.token === null || p.token === "") {
            var token = deps.token();
            tokens[token] = { caller: String(caller || ""), level: l.id, until: t + TOKEN_MS };
            return Promise.resolve(fail(CONFIRM_REQUIRED, "Confirm " + l.title + ": call " + l.method + " again with this token",
                                        { token: token, expiresIn: TOKEN_MS, level: describe(l) }));
        }
        var held = tokens[String(p.token)];
        if (!held || held.caller !== String(caller || "") || held.level !== l.id)
            return Promise.resolve(fail(BAD_TOKEN, "That confirmation is not for " + l.title + ", or it expired"));
        delete tokens[String(p.token)];
        if (l.erases) {
            return erase(l.id).then(function (r) {
                if (deps.restart) setTimeout(deps.restart, 1000);   // a moment for the answer to reach the caller
                return r;
            }, function (e) { return fail(FAILED, "Could not schedule the erase: " + (e && e.message || e)); });
        }
        var skipped = [];
        return LIVE[l.id](skipped).then(function () {
            log(l.id + " done" + (skipped.length ? "; skipped " + JSON.stringify(skipped) : ""));
            return ok({ level: l.id, restarting: false, skipped: skipped });
        });
    }

    var methods = {
        levels: function () { return Promise.resolve(ok({ levels: LEVELS.map(describe), stores: clone(STORES) })); },
        describe: function () { return methods.levels(); }
    };
    LEVELS.forEach(function (l) {
        methods[l.method] = function (p, caller) { return run(l, p || {}, caller); };
    });
    return { methods: methods };
}

module.exports = {
    SERVICE: SERVICE, GROUP: GROUP, METHODS: METHODS, LEVELS: LEVELS, STORES: STORES, TOKEN_MS: TOKEN_MS,
    SERVICE_WRITES: SERVICE_WRITES, SERVICE_RESETS: SERVICE_RESETS, LIVE_URIS: LIVE_URIS,
    DEFAULT_PREFERENCES: DEFAULT_PREFERENCES, KEPT_PREFERENCES: KEPT_PREFERENCES, KEPT_KEYBOARD_PREFS: KEPT_KEYBOARD_PREFS,
    SYSTEM_SETTINGS: SYSTEM_SETTINGS,
    CONFIRM_REQUIRED: CONFIRM_REQUIRED, BAD_TOKEN: BAD_TOKEN, DENIED: DENIED, FAILED: FAILED,
    createReset: createReset
};
