// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Request and reply types for the webOS OSE service methods Phoenix apps
// use, taken from the services' own sources (webosose GitHub, master):
//
//   com.webos.service.wifi / connectionmanager  webos-connman-adapter
//       src/wifi_service.c, src/connectionmanager_service.c (API doc blocks)
//   com.webos.service.bluetooth2                com.webos.service.bluetooth2
//       src/bluetoothmanagerservice.cpp, src/bluetoothmanageradapter.cpp
//   com.webos.settingsservice                   settingsservice inc/SettingsServiceApi.h
//   com.webos.service.systemservice             luna-sysservice Src/PrefsFactory.cpp,
//       TimePrefsHandler.cpp, DeviceInfoService.cpp, OsInfoService.cpp
//   com.webos.service.audio                     audiod-pro src/modules/masterVolumeManager,
//       audioPolicyManager, systemSoundsManager
//
// Add a method here to get typed call()/subscribe() for it.

/** Every Luna reply. */
export interface LunaReply {
    returnValue: boolean;
    errorCode?: number;
    errorText?: string;
    subscribed?: boolean;
    [key: string]: unknown;
}

type Sub = { subscribe?: boolean };
type Empty = Record<string, never>;

// ---- com.webos.service.wifi ------------------------------------------------------------

export type WifiSecurityType = "none" | "psk" | "wep" | "wpa-personal" | "ieee8021x" | string;

/** connectState values (connman_service_get_webos_state). */
export type WifiConnectState = "notAssociated" | "associating" | "associated" | "ipConfigured" | "ipFailed";

export interface WifiNetworkInfo {
    ssid: string;
    availableSecurityTypes: WifiSecurityType[];
    /** Coarse signal strength, 1..3. */
    signalBars: number;
    /** Fine signal strength, 0..100. */
    signalLevel: number;
    profileId?: number;
    connectState?: WifiConnectState;
    supported?: boolean;
    available?: boolean;
}

export interface WifiIpInfo {
    interface: string;
    ip: string;
    subnet: string;
    gateway: string;
    dns: string[];
}

export interface WifiStatus {
    /** serviceEnabled / serviceDisabled when not connected, connectionStateChanged otherwise. */
    status?: "serviceEnabled" | "serviceDisabled" | "connectionStateChanged";
    wakeOnWlan?: string;
    networkInfo?: {
        ssid: string;
        connectState: WifiConnectState;
        signalBars: number;
        signalLevel: number;
        profileId?: number;
        ipInfo?: WifiIpInfo;
    };
}

export interface WifiConnectParams {
    ssid?: string;
    profileId?: number;
    wasCreatedWithJoinOther?: boolean;
    security?: {
        securityType: WifiSecurityType;
        simpleSecurity: { passKey: string };
    };
}

export interface WifiProfile {
    wifiProfile: { profileId: number; ssid: string; security?: { securityType: WifiSecurityType } };
}

// ---- com.webos.service.connectionmanager -------------------------------------------

export interface ConnectionState {
    state: "connected" | "disconnected";
    interfaceName?: string;
    ipAddress?: string;
    netmask?: string;
    gateway?: string;
    method?: string;
    ssid?: string;
    onInternet?: "yes" | "no";
}

export interface ConnectionStatus {
    isInternetConnectionAvailable: boolean;
    /** "enabled" = airplane mode. */
    offlineMode: "enabled" | "disabled";
    wired: ConnectionState;
    wifi: ConnectionState;
    wifiDirect?: { state: "connected" | "disconnected" };
}

// ---- com.webos.service.bluetooth2 --------------------------------------------------

export interface BluetoothAdapter {
    adapterAddress: string;
    name: string;
    powered: boolean;
    discovering: boolean;
    interfaceName?: string;
    discoverable?: boolean;
    pairable?: boolean;
}

export interface BluetoothDevice {
    name: string;
    address: string;
    typeOfDevice: "bredr" | "ble" | "dual" | string;
    classOfDevice: number;
    paired: boolean;
    pairing?: boolean;
    trusted?: boolean;
    blocked?: boolean;
    rssi?: number;
    connectedProfiles?: string[];
    adapterAddress?: string;
}

// ---- com.webos.settingsservice ------------------------------------------------------

export interface LocaleInfo {
    locales: { UI?: string; FMT?: string; TV?: string; [k: string]: string | undefined };
    clock?: "locale" | "12" | "24";
    [key: string]: unknown;
}

export interface SystemSettings {
    localeInfo?: LocaleInfo;
    /** Category "picture": display backlight, 0..100. */
    backlight?: number;
    [key: string]: unknown;
}

// ---- com.webos.service.systemservice ------------------------------------------------

export interface TimeZone {
    ZoneID: string;
    City?: string;
    Country?: string;
    CountryCode?: string;
    Description?: string;
    /** Minutes east of UTC. */
    offsetFromUTC?: number;
    supportsDST?: number;
}

/** Keys the Settings app reads and writes with get/setPreferences. */
/** The kinds the notification light tells apart (NotificationLight.js). */
export type NotificationLightKind = "missedCall" | "message" | "reminder" | "other" | "battery" | "charging";

export interface NotificationLightPrefs {
    /** Which kinds light it; charging is off unless true, the rest on unless false. */
    patterns?: Partial<Record<NotificationLightKind, boolean>>;
    /** appId -> "#rrggbb", in place of the colour taken from its icon. */
    appColors?: Record<string, string>;
    /** Dark from start to end ("HH:MM"; the end the next day when earlier). */
    quietHours?: { enabled?: boolean; start?: string; end?: string };
    /** Dark while Do Not Disturb (the ringer switch silent) is on. */
    followDnd?: boolean;
    /** Once charged: green, or off. */
    chargedColor?: "green" | "off";
}

/** The Clicks Key's shortcut (Settings > Screen & Lock > Keys and Switch; the shell's DeviceKeys.qml). */
export type ClicksKeyShortcut =
    | { kind: "flashlight" }
    | { kind: "none" }
    | { kind: "app"; appId: string; title?: string }
    /** A Just Type action (a Quick Action): its app, launched with its launch parameter empty. */
    | { kind: "action"; appId: string; params?: Record<string, unknown>; title?: string };

/** The kill switch's job while it is on. */
export type KillSwitchFunction = "dnd" | "airplane" | "light";

/** Phoenix: the Clicks Communicator's keys and switch (docs/CLICKS-COMMUNICATOR.md, 4). */
export interface DeviceKeysPrefs {
    clicksKey?: ClicksKeyShortcut;
    killSwitch?: KillSwitchFunction;
}

export interface SystemPreferences {
    timeFormat?: "HH12" | "HH24";
    useNetworkTime?: boolean;
    timeZone?: TimeZone;
    wallpaper?: { wallpaperName: string; wallpaperFile: string };
    ringtone?: { name: string; fullPath: string };
    /** The tones popup alerts and notifications fall back on (LunaSysMgr Preferences). */
    alerttone?: { name: string; fullPath: string };
    notificationtone?: { name: string; fullPath: string };
    /** "System Sounds": the feedback sounds (keyboard clicks, closing a card). */
    systemSounds?: boolean;
    /** The virtual keyboard's preferences, a JSON string (see keyboardPrefs). */
    x_palm_virtualkeyboard_prefs?: string;
    /** The keyboard in use and the tablet keyboard's size, a JSON string (see keyboardSettings). */
    x_palm_virtualkeyboard_settings?: string;
    /** Rotation lock: off (false), or the orientation the UI is locked in (true: on, the shell picks how the UI is turned now), as LunaSysMgr kept it. */
    rotationLock?: boolean | "up" | "down" | "left" | "right";
    showAlertsWhenLocked?: boolean;
    /** Phoenix: the lock screen shows who sent what (off: "New Message"). */
    lockScreenPreviews?: boolean;
    /** Phoenix: the project's system notices (docs/NOTICES.md) are shown;
     *  off, only critical ones (com.palm.update notices.js). On unless false. */
    phoenixAnnouncements?: boolean;
    /** The notification light at all (LunaSysMgr's conf/defaultPreferences.txt; on unless false). */
    LEDThrobberEnabled?: boolean;
    /** Notifications light it while the screen is off (LunaSysMgr's Preferences.cpp:577-582; on unless false). */
    BlinkNotifications?: boolean;
    /** What Screen & Lock wrote for BlinkNotifications before it took the original's name. */
    blinkNotifications?: boolean;
    /** Phoenix: the notification light (Settings > Screen & Lock > Notification light; the shell's NotificationLight.js). */
    notificationLight?: NotificationLightPrefs;
    /** Phoenix: the Clicks Key's shortcut and the kill switch's job (DeviceKeysPrefs). */
    deviceKeys?: DeviceKeysPrefs;
    /** Phoenix: a notification's sound again every `minutes` until it is seen; apps set false are left out. */
    notificationRepeat?: { enabled?: boolean; minutes?: number; apps?: Record<string, boolean> };
    /** Phoenix: seconds until the screen turns off. */
    screenTimeout?: number;
    /** Phoenix: seconds locked before the PIN or password is asked for (0: always). */
    lockTimeout?: number;
    /** Screen & Lock > Advanced gestures: a long swipe across the gesture area switches apps. */
    sysUiEnableNextPrevGestures?: boolean;
    /** Settings > Apps > Opening a running app (Phoenix): its card in front
     *  as it is ("front", the default), relaunched to reload its data
     *  ("refresh"), or another card of it ("new"). */
    appRelaunch?: "front" | "refresh" | "new";
    /** Settings' Developer Mode was revealed (Just Type's Konami code; Phoenix). */
    devModeUnlocked?: boolean;
    /** Phoenix: the shell's hardware keyboard shortcuts, iPad-style or desktop-style. */
    keyboardShortcuts?: "ipad" | "desktop";
    /** Text Assist's checks and the user's shortcuts (see TextInputPrefs). */
    x_palm_textinput?: TextInputPrefs;
    /** Dock mode's own wallpaper (luna-sysmgr Preferences "dockwallpaper"). */
    dockwallpaper?: { wallpaperName: string; wallpaperFile: string };
    /** Sounds in dock mode: "systemsettings" (as Sounds & Ringtones) or, Phoenix, "mute". */
    dockModeSoundPref?: "systemsettings" | "mute";
    /** Phoenix: Settings > Exhibition. */
    exhibition?: ExhibitionPrefs;
    // Settings > Advanced (the community's Tweaks; docs/M6-PLAN.md F4).
    // LunaCE's own keys where it had the option:
    /** Card view wraps from the last card to the first (LunaCE abh_features.json). */
    infiniteCardCyclingEnabled?: boolean;
    /** A tap on a side card in card view maximizes it (LunaCE maximize-edges.json). */
    sysUiEnableMaximizeEdges?: boolean;
    /** An upward slide from the side of the gesture area opens the wave launcher (LunaCE wave-launcher.json). */
    sysUiEnableWaveLauncher?: boolean;
    /** The tap ripple (LunaCE tap-ripple.json; on by default). */
    showReticleAnimation?: boolean;
    /** Phoenix: the shell's animations. */
    animationSpeed?: "normal" | "fast";
    /** Phoenix: how far a swipe goes before it counts. */
    gestureSensitivity?: "low" | "normal" | "high";
    /** Phoenix: a vibration on every tap. */
    hapticFeedback?: boolean;
    /** Phoenix: the launcher's icon grid. */
    launcherGridDensity?: "normal" | "dense";
    /** Phoenix: the battery's percentage beside its icon in the status bar. */
    showBatteryPercent?: boolean;
    /** Phoenix: a row of numbers above the keyboard's letters; unset (null): the form factor's own, on for a tablet, off for a phone. */
    keyboardNumberRow?: boolean | null;
    /** Phoenix: the keyboard's look: "auto" (phone: black, tablet: TouchPad), "black" or "touchpad". */
    keyboardStyle?: "auto" | "black" | "touchpad";
    /** Phoenix: the start-up animation: "phoenix" (the bird's story) or "classic" (the logo's glow). */
    startupAnimation?: "phoenix" | "classic";
    /** Phoenix: with a hardware keyboard, the button that brings up the on-screen keyboard (default on). */
    keyboardButton?: boolean;
    /** Phoenix: the edge the keyboard button was dragged to. */
    keyboardButtonSide?: "left" | "right";
    /** Phoenix: the keyboard button's height along its edge, 0 (top) to 1 (bottom). */
    keyboardButtonY?: number;
    /** Phoenix: the banner saying where to turn the keyboard button back on was shown. */
    keyboardButtonHintShown?: boolean;
    /** Phoenix: Email's new-mail dashboard cycles through the new emails, with a delete button. */
    emailDashboardCycling?: boolean;
    /** Phoenix: the browser's page views block the content blocker's hosts. */
    browserContentBlocker?: boolean;
    /** Phoenix: the user agent the browser's page views send. */
    browserUserAgent?: "mobile" | "desktop";
    /** Phoenix: Settings > Wi-Fi > Proxy, the system's proxy. */
    networkProxy?: NetworkProxy;
    /** Phoenix: DropShare may send and receive files (Settings > DropShare). */
    dropShareEnabled?: boolean;
    [key: string]: unknown;
}

/** The system's proxy (Settings > Wi-Fi > Proxy): every page and service goes through it. */
export interface NetworkProxy {
    type: "none" | "http" | "socks";
    host: string;
    port: number;
}

/** One of the user's Text Assist shortcuts: typed `shortcut`, the space bar puts in `text`. */
export interface TextAssistShortcut {
    shortcut: string;
    text: string;
}

/**
 * x_palm_textinput (LunaSysMgr conf/defaultPreferences.txt): "autoCorrect" or
 * "off" for each check. Phoenix keeps the user's shortcuts in it too.
 */
export interface TextInputPrefs {
    spellChecking?: "autoCorrect" | "off";
    grammarChecking?: "autoCorrect" | "off";
    shortcutChecking?: "autoCorrect" | "off";
    shortcuts?: TextAssistShortcut[];
    /** Phoenix: the personal dictionary, words the user added (never corrected, suggested). */
    userWords?: string[];
    /** Phoenix: learned words deleted from the personal dictionary, lower case -> when (ms). */
    removedWords?: Record<string, number>;
}

/** Settings > Exhibition (Phoenix): when dock mode starts and its night mode. */
export interface ExhibitionPrefs {
    /** Exhibitions on the Touchstone at all. */
    enabled: boolean;
    /** Seconds on the Touchstone with the screen on before one starts; 0: when the screen would turn off. */
    startAfter: number;
    /** The night brightness from nightStart to nightEnd ("HH:MM"). */
    nightMode: boolean;
    nightStart: string;
    nightEnd: string;
}

/** listDockModeLaunchPoints: an app that can be an exhibition (appinfo.json exhibitionMode). */
export interface DockModeLaunchPoint {
    id: string;
    appId: string;
    launchPointId: string;
    title: string;
    icon: string;
    /** Its row in dock mode's menu (exhibitionModeOptions.title). */
    exhibitionModeTitle: string;
    /** Turned on: in dock mode's menu. */
    enabled: boolean;
}

/** ringtone/listRingtones: one ringtone; system ones cannot be deleted. */
export interface Ringtone {
    name: string;
    fullPath: string;
    system?: boolean;
}

/** x_palm_virtualkeyboard_prefs, parsed (LunaSysMgr VirtualKeyboardPreferences.cpp). */
export interface VirtualKeyboardPrefs {
    keyboards?: { layout: string; language: string }[];
    TapSounds?: boolean;
    spaces2period?: boolean;
    /** Phoenix, Settings > Text Assist (missing means on). */
    WordSuggestions?: boolean;
    AutoCorrect?: boolean;
    SwipeTyping?: boolean;
    /** Phoenix: an emoji in the candidate bar for a word ("pizza"). */
    EmojiSuggestions?: boolean;
    /** When the user asked for the learned words to be forgotten (ms). */
    ForgetWords?: number;
    /** Phoenix (GAPS V7): the whole keyboards installed, in order ("classic", "phoenix", "ose"). */
    installed?: string[];
}

/** x_palm_virtualkeyboard_settings, parsed (LunaSysMgr VirtualKeyboardPreferences.cpp:189-197). */
export interface VirtualKeyboardSettings {
    /** The keyboard in use: its layout and language (the language key's choice). */
    layout?: string;
    language?: string;
    /** Phoenix (GAPS V7): the whole keyboard in use. */
    keyboardId?: string;
    /** The tablet keyboard's size, -2 to 1: XS, S, M (0, the default), L. */
    "keyboard size"?: number;
}

export interface SystemTime {
    utc: number;
    localtime: { year: number; month: number; day: number; hour: number; minute: number; second: number };
    offset?: number;
    timezone?: string;
    TZ?: string;
}

/** deviceInfo/query keys (DeviceInfoService.cpp). Values are strings. */
export interface DeviceInfo {
    device_name?: string;
    board_type?: string;
    hardware_id?: string;
    hardware_revision?: string;
    product_id?: string;
    serial_number?: string;
    ram_size?: string;
    storage_size?: string;
    storage_free?: string;
    wifi_addr?: string;
    bt_addr?: string;
    modem_present?: string;
    /** Legacy PalmSystem.deviceInfo fields (simulator). */
    modelName?: string;
    [key: string]: unknown;
}

/** osInfo/query keys (OsInfoService.cpp). */
export interface OsInfo {
    webos_name?: string;
    webos_release?: string;
    webos_build_id?: string;
    webos_imagename?: string;
    core_os_name?: string;
    core_os_release?: string;
    core_os_kernel_version?: string;
    /** Phoenix's: the web engine the pages run in (phoenix-sim's Qt WebEngine): "Chromium". */
    phoenix_web_engine?: string;
    /** Its version ("140.0.7339.225"), the engine's own, not the user agent's. */
    phoenix_web_engine_version?: string;
    /** The Chromium release whose security fixes it carries ("153.0.8010.52"). */
    phoenix_web_engine_security_patches?: string;
    [key: string]: unknown;
}

// ---- com.webos.service.audio ------------------------------------------------------

/** Input streams (audiod-pro files/config/audiod_sink_volume_policy_config.json). */
export type AudioStream = "pringtones" | "palerts" | "pmedia" | "pfeedback" | "pdefaultapp" | string;

export interface VolumeStatus {
    volumeStatus: { muted: boolean; volume: number; soundOutput: string; sessionId: number };
}

// ---- com.palm.systemmanager (legacy webOS 2.x; no OSE equivalent yet) ---------------

export type LockMode = "none" | "pin" | "password";

/** getSystemStatus (SystemService.cpp:3860-3970); gestureArea is Phoenix's. */
export interface SystemStatus {
    ime?: { visible: boolean };
    orientation?: { ui: string; device: string };
    /** The device has a gesture area (the strip below the screen). */
    gestureArea?: boolean;
    /** Phoenix: the words the keyboard learned that its word list lacks. */
    learnedWords?: string[];
    /** Phoenix: the shell's layout, "phone" or "tablet" ("" until the shell says; "desktop": the docked desktop mode to come). */
    formFactor?: "phone" | "tablet" | "desktop" | "";
    /** Phoenix: the device's Clicks Communicator keys and switch, as the shell says (its device.json). */
    /** held: what the kill switch holds on now ("dnd": muted, "airplane"; "" nothing); while set it wins, and its controls show it held. */
    keysAndSwitch?: { promptKey?: boolean; clicksKey?: boolean; killSwitch?: boolean; held?: "dnd" | "airplane" | "" };
}

// ---- The map -----------------------------------------------------------------------

const WIFI = "luna://com.webos.service.wifi";
const CM = "luna://com.webos.service.connectionmanager";
const BT = "luna://com.webos.service.bluetooth2";
const SETTINGS = "luna://com.webos.settingsservice";
const SYS = "luna://com.webos.service.systemservice";
const AUDIO = "luna://com.webos.service.audio";
const SYSMGR = "luna://com.palm.systemmanager";
export const Services = { WIFI, CM, BT, SETTINGS, SYS, AUDIO, SYSMGR } as const;

export interface LunaApi {
    // wifi
    "luna://com.webos.service.wifi/setstate": { params: { state: "enabled" | "disabled" }; result: Empty };
    "luna://com.webos.service.wifi/getstatus": { params: Sub; result: WifiStatus };
    "luna://com.webos.service.wifi/findnetworks": { params: Sub & { interval?: number }; result: { foundNetworks: { networkInfo: WifiNetworkInfo }[] } };
    "luna://com.webos.service.wifi/connect": { params: WifiConnectParams; result: Empty };
    "luna://com.webos.service.wifi/getprofilelist": { params: Empty; result: { profileList: WifiProfile[] } };
    "luna://com.webos.service.wifi/deleteprofile": { params: { profileId: number }; result: Empty };
    // connection manager
    "luna://com.webos.service.connectionmanager/getstatus": { params: Sub; result: ConnectionStatus };
    "luna://com.webos.service.connectionmanager/setstate": {
        params: { wifi?: "enabled" | "disabled"; wired?: "enabled" | "disabled"; offlineMode?: "enabled" | "disabled" };
        result: Empty;
    };
    // bluetooth
    "luna://com.webos.service.bluetooth2/adapter/getStatus": { params: Sub; result: { adapters: BluetoothAdapter[] } };
    "luna://com.webos.service.bluetooth2/adapter/setState": { params: { powered?: boolean; name?: string; discoverable?: boolean; adapterAddress?: string }; result: { adapterAddress: string } };
    "luna://com.webos.service.bluetooth2/adapter/startDiscovery": { params: { adapterAddress?: string }; result: { adapterAddress: string } };
    "luna://com.webos.service.bluetooth2/adapter/cancelDiscovery": { params: { adapterAddress?: string }; result: { adapterAddress: string } };
    "luna://com.webos.service.bluetooth2/adapter/pair": { params: Sub & { address: string; adapterAddress?: string }; result: { adapterAddress: string } };
    "luna://com.webos.service.bluetooth2/adapter/unpair": { params: { address: string; adapterAddress?: string }; result: { adapterAddress: string } };
    "luna://com.webos.service.bluetooth2/device/getStatus": { params: Sub & { adapterAddress?: string }; result: { adapterAddress: string; devices: BluetoothDevice[] } };
    // settings service
    "luna://com.webos.settingsservice/getSystemSettings": { params: Sub & { category?: string; keys?: string[] }; result: { settings: SystemSettings; category?: string } };
    "luna://com.webos.settingsservice/setSystemSettings": { params: { category?: string; settings: SystemSettings }; result: Empty };
    "luna://com.webos.settingsservice/resetSystemSettings": { params: { category?: string; keys?: string[] }; result: Empty };
    // system service
    "luna://com.webos.service.systemservice/getPreferences": { params: Sub & { keys: (keyof SystemPreferences)[] }; result: SystemPreferences };
    "luna://com.webos.service.systemservice/setPreferences": { params: SystemPreferences; result: Empty };
    "luna://com.webos.service.systemservice/getPreferenceValues": { params: { key: "timeZone" }; result: { timeZone: TimeZone[] } };
    "luna://com.webos.service.systemservice/time/getSystemTime": { params: Sub; result: SystemTime };
    "luna://com.webos.service.systemservice/time/setSystemTime": { params: { utc: number }; result: Empty };
    "luna://com.webos.service.systemservice/deviceInfo/query": { params: { parameters?: string[] }; result: DeviceInfo };
    "luna://com.webos.service.systemservice/osInfo/query": { params: { parameters?: string[] }; result: OsInfo };
    "luna://com.webos.service.systemservice/ringtone/listRingtones": { params: Empty; result: { ringtones: Ringtone[] } };
    // audio
    "luna://com.webos.service.audio/master/getVolume": { params: Sub & { soundOutput?: string }; result: VolumeStatus };
    "luna://com.webos.service.audio/master/setVolume": { params: { soundOutput: string; volume: number; sessionId?: number }; result: Empty };
    "luna://com.webos.service.audio/master/muteVolume": { params: { soundOutput: string; mute: boolean; sessionId?: number }; result: Empty };
    "luna://com.webos.service.audio/getInputVolume": { params: Sub & { streamType: AudioStream }; result: { streamType: string; volume: number } };
    "luna://com.webos.service.audio/setInputVolume": { params: { streamType: AudioStream; volume: number; ramp?: boolean }; result: { streamType: string; volume: number } };
    "luna://com.webos.service.audio/playFeedback": { params: { name: string; sink?: string; play?: boolean }; result: Empty };
    "luna://com.webos.service.audio/playSound": {
        params: { fileName: string; sink: AudioStream; loop?: boolean; duration?: number; volume?: number; fallback?: string };
        result: { playbackId: string };
    };
    "luna://com.webos.service.audio/controlPlayback": { params: { playbackId: string; requestType: "stop" | "pause" | "play" }; result: { playbackId: string } };
    // device lock (legacy)
    "luna://com.palm.systemmanager/getDeviceLockMode": { params: Empty; result: { lockMode: LockMode } };
    "luna://com.palm.systemmanager/getLockStatus": { params: Sub; result: { locked: boolean } };
    "luna://com.palm.systemmanager/getSystemStatus": { params: Sub; result: SystemStatus };
    "luna://com.palm.systemmanager/setDevicePasscode": { params: { lockMode: LockMode; passCode?: string; oldPasscode?: string }; result: Empty };
    "luna://com.palm.systemmanager/matchDevicePasscode": { params: { passCode: string }; result: { succeeded: boolean } };
    // Developer Mode (OSE)
    "luna://com.webos.service.devmode/getDevMode": { params: Sub; result: { status: "enabled" | "disabled" } };
    "luna://com.webos.service.devmode/setDevMode": { params: { status: "enabled" | "disabled" }; result: { status: "enabled" | "disabled" } };
}
