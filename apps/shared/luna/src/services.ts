// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Small, documented wrappers for the OSE service calls the Phoenix apps
// make. Each names the real service method it uses (see types.ts for the
// source files). Subscriptions return a Subscription; cancel it when done.

import { call, subscribe, type LunaError, type Subscription } from "./bridge";
import type {
    AudioStream, BluetoothAdapter, BluetoothDevice, ConnectionStatus, DeviceInfo, LockMode, OsInfo, Ringtone,
    SystemPreferences, SystemSettings, SystemStatus, SystemTime, TimeZone, VirtualKeyboardPrefs, VirtualKeyboardSettings, WifiNetworkInfo, WifiSecurityType, WifiStatus,
} from "./types";

type OnError = (e: LunaError) => void;

// ---- Wi-Fi: com.webos.service.wifi (webos-connman-adapter src/wifi_service.c) -------

export const wifi = {
    /** setstate {state: "enabled" | "disabled"} */
    setEnabled(on: boolean) {
        return call("luna://com.webos.service.wifi/setstate", { state: on ? "enabled" : "disabled" });
    },
    /** getstatus {subscribe}: serviceEnabled/Disabled, or the current connection. */
    watchStatus(cb: (s: WifiStatus) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.wifi/getstatus", {}, cb, onError);
    },
    /** findnetworks {subscribe}: access points in range; rescans while subscribed. */
    watchNetworks(cb: (networks: WifiNetworkInfo[]) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.wifi/findnetworks", {},
            (r) => cb(r.foundNetworks.map((n) => n.networkInfo)), onError);
    },
    /**
     * connect {ssid, security?}: replies when connman has connected or failed
     * (errorCode 10 = wrong password). Open networks need no security.
     */
    connect(ssid: string, securityType?: WifiSecurityType, passKey?: string, hidden = false) {
        return call("luna://com.webos.service.wifi/connect", {
            ssid,
            ...(hidden ? { wasCreatedWithJoinOther: true } : {}),
            ...(securityType && securityType !== "none"
                ? { security: { securityType, simpleSecurity: { passKey: passKey ?? "" } } } : {}),
        });
    },
    /** connect {profileId}: a network joined before. */
    connectProfile(profileId: number) {
        return call("luna://com.webos.service.wifi/connect", { profileId });
    },
    /** deleteprofile {profileId}: forget a network. */
    forget(profileId: number) {
        return call("luna://com.webos.service.wifi/deleteprofile", { profileId });
    },
};

/** Error code of a wrong Wi-Fi password (errors.h WCA_API_ERROR_INVALID_KEY). */
export const WIFI_ERROR_INVALID_KEY = 10;

// ---- Airplane mode: com.webos.service.connectionmanager -----------------------------

export const connection = {
    /** getstatus {subscribe}: connection summary; offlineMode is airplane mode. */
    watchStatus(cb: (s: ConnectionStatus) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.connectionmanager/getstatus", {}, cb, onError);
    },
    /** setstate {offlineMode: "enabled" | "disabled"} */
    setAirplaneMode(on: boolean) {
        return call("luna://com.webos.service.connectionmanager/setstate", { offlineMode: on ? "enabled" : "disabled" });
    },
};

// ---- Bluetooth: com.webos.service.bluetooth2 ---------------------------------------

export const bluetooth = {
    /** adapter/getStatus {subscribe}: the default adapter. */
    watchAdapter(cb: (a: BluetoothAdapter | null) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.bluetooth2/adapter/getStatus", {},
            (r) => cb(r.adapters[0] ?? null), onError);
    },
    /** adapter/setState {powered} */
    setPowered(powered: boolean) {
        return call("luna://com.webos.service.bluetooth2/adapter/setState", { powered });
    },
    /** device/getStatus {subscribe}: paired and discovered devices. */
    watchDevices(cb: (d: BluetoothDevice[]) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.bluetooth2/device/getStatus", {}, (r) => cb(r.devices), onError);
    },
    /** adapter/startDiscovery */
    startDiscovery() {
        return call("luna://com.webos.service.bluetooth2/adapter/startDiscovery", {});
    },
    /** adapter/cancelDiscovery */
    cancelDiscovery() {
        return call("luna://com.webos.service.bluetooth2/adapter/cancelDiscovery", {});
    },
    /** adapter/pair {address} */
    pair(address: string) {
        return call("luna://com.webos.service.bluetooth2/adapter/pair", { address });
    },
    /** adapter/unpair {address} */
    unpair(address: string) {
        return call("luna://com.webos.service.bluetooth2/adapter/unpair", { address });
    },
};

// ---- com.webos.settingsservice -------------------------------------------------------

export const settings = {
    /** getSystemSettings {category, keys, subscribe} */
    watch(category: string, keys: string[], cb: (s: SystemSettings) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.settingsservice/getSystemSettings",
            { ...(category ? { category } : {}), keys }, (r) => cb(r.settings), onError);
    },
    /** setSystemSettings {category, settings} */
    set(category: string, values: SystemSettings) {
        return call("luna://com.webos.settingsservice/setSystemSettings",
            { ...(category ? { category } : {}), settings: values });
    },
    /** resetSystemSettings {category?}: back to the defaults. */
    reset(category?: string) {
        return call("luna://com.webos.settingsservice/resetSystemSettings", category ? { category } : {});
    },
};

// ---- com.webos.service.systemservice (luna-sysservice) --------------------------------

export const system = {
    /**
     * getPreferences {keys, subscribe}. Later replies carry only the keys
     * that changed; cb always gets all of them, the changes merged in.
     */
    watchPreferences(keys: (keyof SystemPreferences)[], cb: (p: SystemPreferences) => void, onError?: OnError): Subscription {
        let all: SystemPreferences = {};
        return subscribe("luna://com.webos.service.systemservice/getPreferences", { keys }, (r) => {
            all = { ...all, ...r };
            cb(all);
        }, onError);
    },
    /** setPreferences {key: value, ...} */
    setPreferences(p: SystemPreferences) {
        return call("luna://com.webos.service.systemservice/setPreferences", p);
    },
    /** getPreferenceValues {key: "timeZone"}: every selectable zone. */
    async timeZones(): Promise<TimeZone[]> {
        return (await call("luna://com.webos.service.systemservice/getPreferenceValues", { key: "timeZone" })).timeZone;
    },
    /** time/getSystemTime */
    async systemTime(): Promise<SystemTime> {
        return call("luna://com.webos.service.systemservice/time/getSystemTime", {});
    },
    /** time/setSystemTime {utc}: seconds since the epoch (TimePrefsHandler.cpp example). */
    setSystemTime(date: Date) {
        return call("luna://com.webos.service.systemservice/time/setSystemTime", { utc: Math.floor(date.getTime() / 1000) });
    },
    /** deviceInfo/query {parameters?} */
    deviceInfo(parameters?: string[]): Promise<DeviceInfo> {
        return call("luna://com.webos.service.systemservice/deviceInfo/query", parameters ? { parameters } : {});
    },
    /** osInfo/query {parameters?} */
    osInfo(parameters?: string[]): Promise<OsInfo> {
        return call("luna://com.webos.service.systemservice/osInfo/query", parameters ? { parameters } : {});
    },
    /** ringtone/listRingtones: the system's ringtones, then the user's (/media/internal/ringtones). */
    async ringtones(): Promise<Ringtone[]> {
        return (await call("luna://com.webos.service.systemservice/ringtone/listRingtones", {})).ringtones;
    },
};

/**
 * The virtual keyboard's preferences (x_palm_virtualkeyboard_prefs, a JSON
 * string: LunaSysMgr VirtualKeyboardPreferences.cpp). TapSounds is
 * "Keyboard clicks"; missing means on.
 */
export function keyboardPrefs(value: unknown): VirtualKeyboardPrefs {
    if (typeof value === "string") {
        try { value = JSON.parse(value); } catch { value = null; }
    }
    return value && typeof value === "object" ? value as VirtualKeyboardPrefs : {};
}

/** The same preference with TapSounds set, other keys kept, as the string it is stored as. */
export function withTapSounds(value: unknown, on: boolean): string {
    return withKeyboardPrefs(value, { TapSounds: on });
}

/** The same preference with these keys changed, the others kept, as the string it is stored as. */
export function withKeyboardPrefs(value: unknown, changes: Partial<VirtualKeyboardPrefs>): string {
    return JSON.stringify({ ...keyboardPrefs(value), ...changes });
}

/**
 * The keyboard's settings (x_palm_virtualkeyboard_settings, a JSON string:
 * LunaSysMgr VirtualKeyboardPreferences.cpp:189-197): the keyboard in use,
 * which its language key picks, and the tablet keyboard's size.
 */
export function keyboardSettings(value: unknown): VirtualKeyboardSettings {
    if (typeof value === "string") {
        try { value = JSON.parse(value); } catch { value = null; }
    }
    return value && typeof value === "object" ? value as VirtualKeyboardSettings : {};
}

/** The same settings with these keys changed, the others kept (the keyboard writes them too), as the string they are stored as. */
export function withKeyboardSettings(value: unknown, changes: Partial<VirtualKeyboardSettings>): string {
    return JSON.stringify({ ...keyboardSettings(value), ...changes });
}

/** The tablet keyboard's sizes, as its hide key's long press offers them (TabletKeyboard.cpp:245-248, 1215-1218). */
export const KEYBOARD_SIZES = [
    { value: -2, label: "Extra Small" },
    { value: -1, label: "Small" },
    { value: 0, label: "Medium" },
    { value: 1, label: "Large" },
] as const;
export type KeyboardSize = -2 | -1 | 0 | 1;

/** The tablet keyboard's size in the settings, -2 to 1; Medium (0) when unset or not one. */
export function keyboardSize(value: unknown): KeyboardSize {
    const v = keyboardSettings(value)["keyboard size"];
    return typeof v === "number" && Number.isFinite(v) ? Math.max(-2, Math.min(1, Math.round(v))) as KeyboardSize : 0;
}

/**
 * The keyboard's number row in effect: the setting (keyboardNumberRow), or
 * unset, the form factor's own: on for a tablet (the TouchPad's keyboard
 * had one), off for a phone (the owner, 12 October 2026).
 */
export function numberRowShown(setting: unknown, tablet: boolean): boolean {
    return typeof setting === "boolean" ? setting : tablet;
}

// ---- com.webos.service.audio (audiod-pro) --------------------------------------------

export const audio = {
    /** master/getVolume {subscribe} */
    watchMaster(cb: (v: { volume: number; muted: boolean }) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.audio/master/getVolume", {},
            (r) => cb({ volume: r.volumeStatus.volume, muted: r.volumeStatus.muted }), onError);
    },
    /** master/setVolume {soundOutput, volume} */
    setMasterVolume(volume: number) {
        return call("luna://com.webos.service.audio/master/setVolume", { soundOutput: "alsa", volume: Math.round(volume) });
    },
    /** master/muteVolume {soundOutput, mute} */
    setMuted(mute: boolean) {
        return call("luna://com.webos.service.audio/master/muteVolume", { soundOutput: "alsa", mute });
    },
    /** getInputVolume {streamType, subscribe} */
    watchStream(streamType: AudioStream, cb: (volume: number) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.audio/getInputVolume", { streamType }, (r) => cb(r.volume), onError);
    },
    /** setInputVolume {streamType, volume} */
    setStreamVolume(streamType: AudioStream, volume: number) {
        return call("luna://com.webos.service.audio/setInputVolume", { streamType, volume: Math.round(volume) });
    },
    /** playFeedback {name}: a short system sound. */
    playFeedback(name: string) {
        return call("luna://com.webos.service.audio/playFeedback", { name });
    },
    /** playSound {fileName, sink}: play a sound file on a stream; resolves to its playbackId. */
    async playSound(fileName: string, sink: AudioStream, options: { duration?: number } = {}): Promise<string> {
        return (await call("luna://com.webos.service.audio/playSound", { fileName, sink, ...options })).playbackId;
    },
    /** controlPlayback {playbackId, requestType: "stop"} */
    stopSound(playbackId: string) {
        return call("luna://com.webos.service.audio/controlPlayback", { playbackId, requestType: "stop" });
    },
};

// ---- Device lock: com.palm.systemmanager (legacy webOS; Phoenix to provide on OSE) ----

/**
 * The device lock, read only: its mode, whether a passcode is the device's,
 * whether the lock screen is up (api groups systemmanager.query and
 * systemmanager.passcode.check). For an app that keeps its data behind the
 * device passcode, Authenticator: it may check the passcode but never set
 * it (the lead's decision, 30 November 2026; setting it is Settings' and
 * First Use's, which hold systemmanager.passcode). An app importing this and
 * not deviceLock has no setDevicePasscode in its build, so the device
 * checker charges it none (tools/devicecheck/luna.py shared_luna_calls).
 */
export const deviceLockCheck = {
    async mode(): Promise<LockMode> {
        return (await call("luna://com.palm.systemmanager/getDeviceLockMode", {})).lockMode;
    },
    async matches(passCode: string): Promise<boolean> {
        return (await call("luna://com.palm.systemmanager/matchDevicePasscode", { passCode })).succeeded;
    },
    /** getLockStatus {subscribe}: the lock screen is up (the shell says so when the screen locks and unlocks). */
    watchLocked(cb: (locked: boolean) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.palm.systemmanager/getLockStatus", {}, (r) => cb(!!r.locked), onError);
    },
};

/**
 * The device lock with setting the passcode (systemmanager.passcode): Settings' Screen & Lock,
 * First Use. Its calls are written out again, not borrowed from deviceLockCheck, so an app
 * importing this is charged every one of them (tools/devicecheck/luna.py shared_luna_calls).
 */
export const deviceLock = {
    async mode(): Promise<LockMode> {
        return (await call("luna://com.palm.systemmanager/getDeviceLockMode", {})).lockMode;
    },
    set(lockMode: LockMode, passCode?: string, oldPasscode?: string) {
        return call("luna://com.palm.systemmanager/setDevicePasscode", {
            lockMode, ...(passCode ? { passCode } : {}), ...(oldPasscode ? { oldPasscode } : {}),
        });
    },
    async matches(passCode: string): Promise<boolean> {
        return (await call("luna://com.palm.systemmanager/matchDevicePasscode", { passCode })).succeeded;
    },
    /** getLockStatus {subscribe}: the lock screen is up (the shell says so when the screen locks and unlocks). */
    watchLocked(cb: (locked: boolean) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.palm.systemmanager/getLockStatus", {}, (r) => cb(!!r.locked), onError);
    },
};

// ---- System status: com.palm.systemmanager getSystemStatus ----------------------------

export const systemStatus = {
    /** getSystemStatus {subscribe}: the keyboard, the orientation, the gesture area. */
    watch(cb: (s: SystemStatus) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.palm.systemmanager/getSystemStatus", {}, cb, onError);
    },
};

// ---- Developer Mode: com.webos.service.devmode (OSE) ---------------------------------

export const devMode = {
    /** getDevMode {subscribe}: whether Developer Mode is on. */
    watch(cb: (on: boolean) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.devmode/getDevMode", {}, (r) => cb(r.status === "enabled" || r.enabled === true), onError);
    },
    /** setDevMode {status}: Settings asks for the device passcode before turning it on. */
    set(on: boolean) {
        return call("luna://com.webos.service.devmode/setDevMode", { status: on ? "enabled" : "disabled" });
    },
    /**
     * The devModeUnlocked system preference {subscribe} (Phoenix): Settings'
     * Developer Mode shows once Just Type's Konami code revealed it.
     */
    watchUnlocked(cb: (unlocked: boolean) => void, onError?: OnError): Subscription {
        return subscribe("luna://com.webos.service.systemservice/getPreferences", { keys: ["devModeUnlocked"] },
            (r) => { if ("devModeUnlocked" in r) cb(r.devModeUnlocked === true); else cb(false); }, onError);
    },
    /** setPreferences {devModeUnlocked}: false hides Settings' Developer Mode again. */
    setUnlocked(unlocked: boolean) {
        return call("luna://com.webos.service.systemservice/setPreferences", { devModeUnlocked: unlocked });
    },
};

// ---- Applications: com.webos.applicationManager (SAM) ---------------------------------

/**
 * An app as listApps gives it: on a device SAM's (its appinfo.json: "visible",
 * "phoenix": {hidden, developer}), in the simulator the runtime's launch point
 * record (hidden, developer "devmode" | "unlock" | "").
 */
export interface AppRecord {
    id?: string;
    title?: string;
    visible?: boolean;
    hidden?: boolean;
    developer?: string | boolean;
    phoenix?: { hidden?: boolean; developer?: string | boolean };
}

/**
 * The apps of a listApps reply the launcher shows: not hidden ("visible":
 * false, "phoenix": {"hidden": true}), and a developer app ("phoenix":
 * {"developer": true}: Notification Lab, the framework demos, Terminal, the
 * image's test apps) only while Developer Mode is on.
 */
export function shownApps(list: AppRecord[], developerOn: boolean): { id: string; title: string }[] {
    return list.filter((a) => {
        if (typeof a.id !== "string" || a.visible === false || a.hidden === true || a.phoenix?.hidden === true) return false;
        const developer = a.phoenix?.developer ?? a.developer;
        return developerOn || !(developer === true || developer === "devmode");
    }).map((a) => ({ id: a.id!, title: a.title || a.id! }));
}

export const apps = {
    /** launch {id, params}: start or relaunch an app. {newCard: true}
     *  (Phoenix): another card of it, in a stack of its own, even while
     *  one runs (one-card apps such as the phone keep theirs). */
    launch(id: string, params: object = {}, opts: { newCard?: boolean } = {}) {
        return call("luna://com.webos.applicationManager/launch", opts.newCard ? { id, params, newCard: true } : { id, params });
    },
    /**
     * open {target}: the app that handles a URL (web pages to the browser,
     * mailto: to Email, tel: to Phone, ...: command-resource-handlers.json).
     */
    open(target: string) {
        return call("luna://com.webos.applicationManager/open", { target });
    },
    /** listApps: the installed apps, by id and title. */
    async list(): Promise<{ id: string; title: string }[]> {
        const r = await call("luna://com.webos.applicationManager/listApps", {});
        const list = (r as { apps?: { id?: string; title?: string }[] }).apps || [];
        return list.filter((a) => typeof a.id === "string").map((a) => ({ id: a.id!, title: a.title || a.id! }));
    },
    /** getAppInfo {id}: whether an app is installed (false when it is not). */
    async installed(id: string): Promise<boolean> {
        try {
            const r = await call("luna://com.webos.applicationManager/getAppInfo", { id });
            return !!(r as { appInfo?: unknown }).appInfo;
        } catch {
            return false;
        }
    },
};

/**
 * A list to pick an app from (Settings > Clipboard's apps): the apps the
 * launcher shows. Kept apart from `apps` and `devMode` so only an app that
 * imports it bundles the Developer Mode read (getDevMode, the devmode
 * groups): nearly every app imports `apps` to launch one, and `apps.shown()`
 * there put `devMode` (its setDevMode, and systemservice's devModeUnlocked
 * preference) in all their bundles (phoenix-default-apps' device checker
 * counted it in each, 28 November 2026).
 */
export const appPicker = {
    /**
     * getDevMode: whether Developer Mode is on now (false when it cannot be
     * told). Phoenix's provider answers {status, enabled}; OSE's {enabled}.
     */
    async developerMode(): Promise<boolean> {
        try {
            const r = await call("luna://com.webos.service.devmode/getDevMode", {});
            return r.status === "enabled" || r.enabled === true;
        } catch {
            return false;
        }
    },
    /**
     * The apps the launcher shows, by id and title: listApps less the hidden
     * ones and, while Developer Mode is off, the developer apps (shownApps;
     * docs/APP-RUNTIME.md "Developer apps"). apps.list() still names them all.
     */
    async list(): Promise<{ id: string; title: string }[]> {
        const [r, developerOn] = await Promise.all([call("luna://com.webos.applicationManager/listApps", {}),
            appPicker.developerMode()]);
        return shownApps(((r as { apps?: AppRecord[] }).apps) || [], developerOn);
    },
};
