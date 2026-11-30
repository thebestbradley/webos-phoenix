// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The device status's reading of OSE's services (Phoenix.Lsm LsmStatus.js),
// driven with replies in the shapes the services' sources send (cited in
// LsmStatus.js): Wi-Fi (webos-connman-adapter), Bluetooth (bluetooth2), VPN
// (luneos-vpn-adapter), a modem's telephony and WAN (webOS 2's API, as
// LunaSysMgr read it), audiod's volume, the system preferences (tones,
// rotation lock, Settings > Advanced, Settings > Accessibility) and the
// start-up preferences file.
// LsmSystemStatus itself needs luna-surfacemanager's QML modules, which only
// a device has.

import QtQuick
import QtTest
import "../qml/Phoenix/Lsm/LsmStatus.js" as LsmStatus

TestCase {
    name: "LsmStatus"

    // Settings > Accessibility on a device: the preference as Settings
    // saves it, read as the runtime gives it to the simulator's shell.
    function test_accessibility() {
        compare(LsmStatus.accessibility({ returnValue: true }), null);
        var d = LsmStatus.accessibility({ accessibility: {} });
        compare(d.reduceMotion, false);
        compare(d.textSize, 100);
        compare(d.boldText, false);
        compare(d.highContrast, false);
        var a = LsmStatus.accessibility({ accessibility: { reduceMotion: true, textSize: 150, boldText: true, highContrast: true, monoAudio: true } });
        compare(a.reduceMotion, true);
        compare(a.textSize, 150);
        compare(a.boldText, true);
        compare(a.highContrast, true);
        compare(a.monoAudio, undefined);
        compare(LsmStatus.accessibility({ accessibility: { textSize: 900 } }).textSize, 200);
        compare(LsmStatus.accessibility({ accessibility: { textSize: "big" } }).textSize, 100);
    }

    function test_tweaksAreTheRuntimes() {
        var d = LsmStatus.tweaks({});
        compare(d.startupAnimation, "phoenix");
        compare(d.animationSpeed, "normal");
        compare(d.waveLauncher, true);
        compare(d.keyboardButton, true);
        compare(d.keyboardButtonY, 1);
        var t = LsmStatus.tweaks({ startupAnimation: "classic", animationSpeed: "fast", sysUiEnableWaveLauncher: false,
                                   infiniteCardCyclingEnabled: true, launcherGridDensity: "dense", keyboardButtonY: 0.25,
                                   keyboardStyle: "nonsense" });
        compare(t.startupAnimation, "classic");
        compare(t.animationSpeed, "fast");
        compare(t.waveLauncher, false);
        compare(t.infiniteCardCycling, true);
        compare(t.gridDensity, "dense");
        compare(t.keyboardButtonY, 0.25);
        compare(t.keyboardStyle, "auto");
        // The number row: true, false, or unset (null, the form factor's own).
        compare(d.numberRow, null);
        compare(LsmStatus.tweaks({ keyboardNumberRow: true }).numberRow, true);
        compare(LsmStatus.tweaks({ keyboardNumberRow: false }).numberRow, false);
        compare(LsmStatus.tweaks({ keyboardNumberRow: "on" }).numberRow, null);
        // Every tweak the shell has a default for is read (Shell.tweakDefaults).
        compare(Object.keys(d).length, LsmStatus.tweakKeys.length);
    }

    function test_prefsArriveOneKeyAtATime() {
        // luna-sysservice posts each change as {key: value} (PrefsFactory.cpp:370).
        var p = LsmStatus.mergePrefs({}, { returnValue: true, subscribed: true, animationSpeed: "fast", unrelated: 1 });
        compare(p.animationSpeed, "fast");
        compare(p.unrelated, undefined);
        p = LsmStatus.mergePrefs(p, { startupAnimation: "classic" });
        compare(p.animationSpeed, "fast");
        compare(p.startupAnimation, "classic");
        var back = LsmStatus.prefsForTweaks({ infiniteCardCycling: true, keyboardButtonY: 0.5 });
        compare(back.infiniteCardCyclingEnabled, true);
        compare(back.keyboardButtonY, 0.5);
    }

    function test_startupFile() {
        var p = LsmStatus.startupPrefs(JSON.stringify({ prefs: { startupAnimation: "classic", rotationLock: "left", other: 1 } }));
        compare(p.startupAnimation, "classic");
        compare(p.rotationLock, "left");
        compare(p.other, undefined);
        compare(LsmStatus.tweaks(p).startupAnimation, "classic");
        compare(JSON.stringify(LsmStatus.startupPrefs("")), "{}");
        compare(JSON.stringify(LsmStatus.startupPrefs("{broken")), "{}");
    }

    function test_rotationLock() {
        compare(LsmStatus.rotationLock({ rotationLock: "right" }).orientation, "right");
        compare(LsmStatus.rotationLock({ rotationLock: "right" }).locked, true);
        compare(LsmStatus.rotationLock({ rotationLock: true }).locked, true);
        compare(LsmStatus.rotationLock({ rotationLock: true }).orientation, "");
        compare(LsmStatus.rotationLock({ rotationLock: false }).locked, false);
        compare(LsmStatus.rotationLock({ other: 1 }), null);
        compare(LsmStatus.rotationLockPref(true, "up"), "up");
        compare(LsmStatus.rotationLockPref(true, ""), true);
        compare(LsmStatus.rotationLockPref(false, "up"), false);
    }

    function test_soundsAndVolume() {
        var s = LsmStatus.soundPrefs({ ringtone: { name: "Pre", fullPath: "/media/internal/ringtones/Pre.mp3" },
                                       systemSounds: false, x_palm_virtualkeyboard_prefs: { TapSounds: false } });
        compare(s.ringtone, "/media/internal/ringtones/Pre.mp3");
        compare(s.systemSounds, false);
        compare(s.tapSounds, false);
        compare(LsmStatus.soundPrefs({ returnValue: true }), null);
        var v = LsmStatus.masterVolume({ returnValue: true, volumeStatus: { muted: false, volume: 42, soundOutput: "pcm_output" } });
        compare(v.volume, 42);
        compare(LsmStatus.masterVolume({ returnValue: false }), null);
        // The active output's: audiod refuses getVolume {soundOutput: "alsa"} (error 204).
        compare(LsmStatus.masterVolumeQuery().soundOutput, undefined);
        // A fresh object each time (the bus call adds subscribe to it).
        verify(LsmStatus.masterVolumeQuery() !== LsmStatus.masterVolumeQuery());
    }

    // localeInfo from the settings service (getSystemSettings {keys:
    // ["localeInfo"]}), as LunaSysMgr took it (LocalePreferences.cpp:550-651).
    function test_localeInfo() {
        var info = { locales: { UI: "de-DE", FMT: "de-DE" }, clock: "locale", timezone: "Europe/Berlin" };
        compare(LsmStatus.localeInfo({ returnValue: true, method: "getSystemSettings", settings: { localeInfo: info } }), info);
        compare(LsmStatus.localeInfo({ returnValue: true, settings: { localeInfo: { locales: { FMT: "en-GB" } } } }).locales.FMT, "en-GB");
        compare(LsmStatus.localeInfo({ returnValue: true, settings: {} }), null);
        compare(LsmStatus.localeInfo({ returnValue: true, settings: { localeInfo: { locales: {} } } }), null);
        compare(LsmStatus.localeInfo({ returnValue: true, settings: { localeInfo: "de-DE" } }), null);
        compare(LsmStatus.localeInfo({ returnValue: false, errorKey: ["localeInfo"] }), null);
        compare(LsmStatus.localeInfo(null), null);
    }

    function test_backlight() {
        compare(LsmStatus.backlight({ returnValue: true, category: "picture", settings: { backlight: 42 } }), 42);
        compare(LsmStatus.backlight({ returnValue: true, settings: { backlight: "80" } }), 80);
        compare(LsmStatus.backlight({ returnValue: true, settings: { backlight: 140 } }), 100);
        compare(LsmStatus.backlight({ returnValue: true, settings: { backlight: 0 } }), 1);
        compare(LsmStatus.backlight({ returnValue: true, settings: {} }), null);
        compare(LsmStatus.backlight(null), null);
        // Not set yet on a new device: OSE's settingsservice has no default for it.
        var unset = { returnValue: false, subscribed: false, category: "picture", errorKey: ["backlight"], method: "getSystemSettings" };
        compare(LsmStatus.backlight(unset), null);
        verify(LsmStatus.backlightUnset(unset));
        verify(!LsmStatus.backlightUnset({ returnValue: true, settings: { backlight: 50 } }));
        verify(!LsmStatus.backlightUnset({ returnValue: false, errorCode: -1, errorText: "Access denied" }));
    }

    function test_wifiStatus() {
        compare(LsmStatus.wifiStatus({ returnValue: true, status: "serviceDisabled" }).bars, -1);
        var on = LsmStatus.wifiStatus({ returnValue: true, status: "serviceEnabled" });
        compare(on.on, true);
        compare(on.bars, 0);
        var joining = LsmStatus.wifiStatus({ returnValue: true, status: "connectionStateChanged",
                                             networkInfo: { ssid: "Home", connectState: "associating", signalBars: 3 } });
        compare(joining.state, "connecting");
        compare(joining.bars, 0);
        var up = LsmStatus.wifiStatus({ returnValue: true, status: "connectionStateChanged",
                                        networkInfo: { ssid: "Home", connectState: "ipConfigured", signalBars: 2 } });
        compare(up.ssid, "Home");
        compare(up.state, "ipConfigured");
        compare(up.bars, 2);
        // Connected with no bars yet: at least one (wifiEventsCallback's clamp).
        compare(LsmStatus.wifiStatus({ status: "connectionStateChanged", networkInfo: { ssid: "X", connectState: "ipConfigured", signalBars: 0 } }).bars, 1);
        compare(LsmStatus.wifiStatus({ returnValue: false }), null);
    }

    function test_wifiNetworks() {
        var reply = { returnValue: true, foundNetworks: [
            { networkInfo: { ssid: "Home", availableSecurityTypes: ["psk"], signalBars: 3, profileId: 2, connectState: "ipConfigured" } },
            { networkInfo: { ssid: "Cafe", availableSecurityTypes: ["none"], signalBars: 1 } },
            { networkInfo: { ssid: "Office", availableSecurityTypes: ["ieee8021x"], signalBars: 2 } },
            { networkInfo: { ssid: "Cafe", availableSecurityTypes: ["none"], signalBars: 1 } },
            { networkInfo: { ssid: "", signalBars: 1 } }
        ] };
        var list = LsmStatus.wifiNetworks(reply, null);
        compare(list.length, 3);
        compare(list[0].ssid, "Home");
        compare(list[0].known, true);
        compare(list[0].state, "ipConfigured");
        compare(list[0].security, "psk");
        compare(list[1].security, "");
        compare(list[1].known, false);
        // The network being joined, from getstatus.
        list = LsmStatus.wifiNetworks(reply, { on: true, ssid: "Cafe", state: "connecting", bars: 0 });
        compare(list[1].state, "connecting");
        // Joining: a stored profile by its id, an open network by its ssid,
        // a secured unknown one not here (Settings asks for its key).
        compare(LsmStatus.wifiConnectParams(list[0]).profileId, 2);
        compare(LsmStatus.wifiConnectParams(list[1]).ssid, "Cafe");
        compare(LsmStatus.wifiConnectParams(list[2]), null);
    }

    function test_bluetooth() {
        compare(LsmStatus.bluetoothAdapter({ returnValue: true, adapters: [{ powered: true, name: "x" }] }).on, true);
        compare(LsmStatus.bluetoothAdapter({ returnValue: true, adapters: [{ powered: false }] }).on, false);
        var devs = LsmStatus.bluetoothDevices({ returnValue: true, devices: [
            { name: "Car Kit", address: "00:11", paired: true, connectedProfiles: ["a2dp"] },
            { name: "Headset", address: "00:22", paired: true, connectedProfiles: [] },
            { name: "Stranger", address: "00:33", paired: false, connectedProfiles: [] }
        ] }, { "00:22": "connecting" });
        compare(devs.length, 2);
        compare(devs[0].state, "connected");
        compare(devs[1].state, "connecting");
    }

    // org.webosphoenix.earbuds getStatus (services/accessories/earbuds.js).
    function test_earbuds() {
        var e = LsmStatus.earbudsStatus({ returnValue: true, subscribed: true, bluetooth: true,
                                          nearby: [{ id: "5e:aa", lidOpen: true }], devices: [{ address: "a0:b1", connected: true }] });
        compare(e.bluetooth, true);
        compare(e.nearby.length, 1);
        compare(e.devices[0].address, "a0:b1");
        compare(e.pairing, null);
        compare(LsmStatus.earbudsStatus({ returnValue: false, errorText: "Service does not exist" }), null);
        compare(LsmStatus.earbudsStatus(null), null);
    }

    function test_vpn() {
        var p = LsmStatus.vpnProfiles({ returnValue: true, vpnProfiles: [
            { vpnProfileName: "Office", vpnProfileConnectState: "connected" },
            { vpnProfileName: "Home", vpnProfileConnectState: "disconnecting" }
        ] });
        compare(p.length, 2);
        compare(p[0].state, "connected");
        compare(p[1].state, "disconnected");
    }

    function test_modem() {
        compare(LsmStatus.telephonyTty({ returnValue: true, extended: { mode: "full" } }).tty, true);
        compare(LsmStatus.telephonyTty({ returnValue: true, extended: { mode: "off" } }).tty, false);
        compare(LsmStatus.telephonyHac({ returnValue: true, extended: { enabled: true } }).hac, true);
        var n = LsmStatus.telephonyNetwork({ eventNetwork: { state: "service", registration: "roaming", networkName: "Carrier" } });
        compare(n.roaming, true);
        compare(n.carrier, "Carrier");
        compare(LsmStatus.telephonyNetwork({ returnValue: true, extended: { state: "service", registration: "home" } }).roaming, false);
        compare(LsmStatus.telephonyNetwork({ returnValue: true, extended: { state: "noservice" } }).roaming, false);
        compare(LsmStatus.callForward({ returnValue: true, extended: { condition: "unconditional",
                                         status: [{ bearer: "defaultbearer", activated: true }] } }).callForwarding, true);
        compare(LsmStatus.callForward({ returnValue: true, extended: { condition: "busy", status: [] } }), null);
        var wan = { returnValue: true, networkstatus: "attached", networktype: "hsdpa", dataaccess: "usable",
                    connectedservices: [{ service: ["internet"], connectstatus: "active" }] };
        compare(LsmStatus.wanStatus(wan).wanType, "hsdpa");
        wan.networktype = "evdo";
        wan.connectedservices[0].connectstatus = "dormant";
        compare(LsmStatus.wanStatus(wan).wanDormant, true);
        wan.networktype = "umts";
        compare(LsmStatus.wanStatus(wan).wanType, "");
        compare(LsmStatus.wanStatus({ returnValue: true, networkstatus: "notattached" }).wanType, "");
    }

    function test_orientation() {
        compare(LsmStatus.orientation({ orientation: "left" }), "left");
        compare(LsmStatus.orientation({ orientation: "faceup" }), "faceup");
        compare(LsmStatus.orientation({ orientation: "sideways" }), null);
    }

    // The notification light's preferences: the original's two keys and
    // Phoenix's object, each reply keeping what it does not carry.
    function test_notificationLightPrefs() {
        var a = LsmStatus.notificationLight({}, { LEDThrobberEnabled: true, BlinkNotifications: false });
        compare(a.enabled, true);
        compare(a.blink, false);
        var b = LsmStatus.notificationLight(a, { notificationLight: { followDnd: true } });
        compare(b.blink, false, "kept");
        compare(b.followDnd, true);
        // A device that saved only Settings' old key keeps its choice.
        compare(LsmStatus.notificationLight({}, { blinkNotifications: false }).blink, false);
        compare(LsmStatus.notificationLight({}, { BlinkNotifications: true, blinkNotifications: false }).blink, true);
    }
}
