// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock: brightness, screen timeout, rotation lock, wallpaper,
// notifications on the lock screen, the notification light
// (NotificationLight.tsx: LEDThrobberEnabled, BlinkNotifications and
// Phoenix's notificationLight), Phoenix announcements, secure unlock
// (PIN / password) and its fingerprints (Fingerprints.tsx: Phoenix's own,
// on a device with a reader; com.webosphoenix.biometric), and the Clicks
// Communicator's keys and switch (KeysAndSwitch.tsx, where the device has
// them: getSystemStatus keysAndSwitch).
// Services:
//   com.webos.settingsservice get/setSystemSettings {category:"picture", backlight}
//   com.webos.service.systemservice get/setPreferences
//       screenTimeout, lockTimeout (Phoenix keys), rotationLock, wallpaper, showAlertsWhenLocked,
//       sysUiEnableNextPrevGestures (Advanced gestures),
//       phoenixAnnouncements (Phoenix: the system notices com.palm.update shows,
//       docs/NOTICES.md; on unless false, and critical ones show regardless)
//   com.palm.systemmanager getSystemStatus {gestureArea}: whether to offer them
//   com.palm.systemmanager getDeviceLockMode / setDevicePasscode (legacy webOS;
//       Phoenix will provide it on OSE)
//   com.webosphoenix.biometric getStatus {subscribe}: whether there is a reader

import { useEffect, useRef, useState } from "react";
import { biometric, deviceLock, LunaError, settings, system, systemStatus, type BiometricStatus, type LockMode, type SystemPreferences, type SystemStatus } from "@phoenix/luna";
import { useLaunchParams, useLuna } from "@phoenix/luna/react";
import {
    Button, Dialog, ErrorText, Group, ListSelector, Page, PageHeader, Row, Slider, TextField, ToggleButton,
} from "@phoenix/ui";
import { useBack } from "../nav";
import { WALLPAPERS, WallpaperPicker } from "../WallpaperPicker";
import { FingerprintsPage } from "./Fingerprints";
import { KILL_SWITCH, KeysAndSwitchPage } from "./KeysAndSwitch";
import { NotificationLightPage } from "./NotificationLight";

const APP_DIR = "/usr/palm/applications/org.webosphoenix.settings/";

const TIMEOUTS = [
    { label: "30 seconds", value: 30 },
    { label: "1 minute", value: 60 },
    { label: "2 minutes", value: 120 },
    { label: "3 minutes", value: 180 },
    { label: "5 minutes", value: 300 },
];

// "Lock after": how long the device stays locked before the PIN or
// password is asked for, in the steps LunaSysMgr rounds to
// (Preferences::roundLockTimeout).
const LOCK_AFTER = [
    { label: "Screen turns off", value: 0 },
    { label: "30 seconds", value: 30 },
    { label: "1 minute", value: 60 },
    { label: "2 minutes", value: 120 },
    { label: "3 minutes", value: 180 },
    { label: "5 minutes", value: 300 },
    { label: "10 minutes", value: 600 },
    { label: "30 minutes", value: 1800 },
];

const PREF_KEYS: (keyof SystemPreferences)[] = ["screenTimeout", "lockTimeout", "rotationLock", "wallpaper", "showAlertsWhenLocked", "lockScreenPreviews",
    "LEDThrobberEnabled", "BlinkNotifications", "blinkNotifications", "phoenixAnnouncements",
    "sysUiEnableNextPrevGestures", "deviceKeys"];

export function ScreenPage() {
    const prefs = useLuna<SystemPreferences>((cb, err) => system.watchPreferences(PREF_KEYS, cb, err), []).value ?? {};
    // Advanced gestures need a gesture area (the TouchPad's Screen & Lock had none).
    const status = useLuna<SystemStatus>((cb, err) => systemStatus.watch(cb, err), []).value;
    const gestureArea = status?.gestureArea === true;
    // The Clicks Communicator's keys and switch, where the device has any.
    const deviceKeys = status?.keysAndSwitch ?? {};
    const hasKeys = !!(deviceKeys.promptKey || deviceKeys.clicksKey || deviceKeys.killSwitch);
    // picture.backlight. Not there yet, the slider still moves and sets it (27 November 2026): OSE's
    // settingsservice has no default for it, so on a device's first boot its get answers errorKey
    // ["backlight"] (PrefsDb8Get::sendResultReply), and the slider, disabled until an answer with a value,
    // never moved (Revision 22 in UTM). A set of a key with no description is kept all the same
    // (PrefsDb8Set: keys with no description go to the base kind), and the shell takes it from there
    // (LsmSystemStatus.brightness).
    const backlight = useLuna<number | undefined>(
        (cb, err) => settings.watch("picture", ["backlight"], (s) => cb(s?.backlight as number | undefined), err), []).value;
    // The value set here, shown until the service says what it is now: cleared on its next answer, not when
    // the drag ends (with no answer, the slider went back to where it was). Not while a drag goes on: its
    // own answers would pull the knob back under the finger.
    const [dragging, setDragging] = useState<number | null>(null);
    const held = useRef(false);
    useEffect(() => { if (!held.current) setDragging(null); }, [backlight]);
    const [lockMode, setLockMode] = useState<LockMode | null>(null);
    const [lockFlow, setLockFlow] = useState<LockMode | null>(null);
    const [picking, setPicking] = useState(false);
    // {page: "screen", section: "light"}: straight to the notification light.
    const launch = useLaunchParams<{ section?: string }>();
    const [lightPage, setLightPage] = useState(launch.section === "light");
    // A relaunch while Screen & Lock is open: the same page, new params.
    useEffect(() => { setLightPage(launch.section === "light"); }, [launch]);
    // The fingerprint reader, on a device that has one.
    const fp = useLuna<BiometricStatus>((cb, err) => biometric.watch(cb, err), []).value;
    // {page: "screen", section: "fingerprints"}: straight to Fingerprints.
    const [fingerprintsPage, setFingerprintsPage] = useState(launch.section === "fingerprints");
    useEffect(() => { setFingerprintsPage(launch.section === "fingerprints"); }, [launch]);
    // {page: "screen", section: "keys"}: straight to Keys and Switch.
    const [keysPage, setKeysPage] = useState(launch.section === "keys");
    useEffect(() => { setKeysPage(launch.section === "keys"); }, [launch]);

    useEffect(() => {
        deviceLock.mode().then(setLockMode).catch(() => setLockMode("none"));
    }, []);
    useBack(() => { setPicking(false); return true; }, picking);

    const setPref = (p: SystemPreferences) => void system.setPreferences(p);
    // Another picture (one Photos set): no tile is checked.
    const file = prefs.wallpaper?.wallpaperFile;
    const wallpaper = file ? WALLPAPERS.find((w) => file === APP_DIR + w.file) ?? null : WALLPAPERS[0];

    if (lightPage)
        return <NotificationLightPage onDone={() => setLightPage(false)} />;
    if (fingerprintsPage)
        return <FingerprintsPage onDone={() => setFingerprintsPage(false)} />;
    if (keysPage)
        return <KeysAndSwitchPage onDone={() => setKeysPage(false)} />;

    if (picking) {
        return (
            <WallpaperPicker title="Wallpaper" icon="icons/screen.png" chosen={wallpaper} testPrefix="wallpaper"
                             onPick={(w) => {
                                 if (w) setPref({ wallpaper: { wallpaperName: w.name, wallpaperFile: APP_DIR + w.file } });
                                 setPicking(false);
                             }} />
        );
    }

    return (
        <Page>
            <PageHeader title="Screen & Lock" icon="icons/screen.png" />

            <Group label="Brightness">
                <div className="pui-slider-row">
                    <span className="pui-slider-end brightness-less" />
                    <Slider value={dragging ?? backlight ?? 70} min={5} max={100} label="Brightness" testId="brightness"
                            onChange={(v) => { held.current = true; setDragging(v); void settings.set("picture", { backlight: v }).catch(() => {}); }}
                            onChangeComplete={(v) => { held.current = false; setDragging(v); void settings.set("picture", { backlight: v }).catch(() => {}); }} />
                    <span className="pui-slider-end brightness-more" />
                </div>
            </Group>

            <Group label="Screen">
                <ListSelector title="Turn off after" value={prefs.screenTimeout ?? 60} options={TIMEOUTS}
                              onChange={(v) => setPref({ screenTimeout: v })} testId="timeout" />
                <Row title="Rotation lock">
                    <ToggleButton value={!!prefs.rotationLock} label="Rotation lock" onChange={(v) => setPref({ rotationLock: v })} />
                </Row>
            </Group>

            {gestureArea && (
                <Group label="Gestures">
                    <Row title="Advanced gestures" subtitle="Swipe across to switch apps" testId="advanced-gestures">
                        <ToggleButton value={prefs.sysUiEnableNextPrevGestures !== false} label="Advanced gestures"
                                      onChange={(v) => setPref({ sysUiEnableNextPrevGestures: v })} />
                    </Row>
                </Group>
            )}

            <Group label="Wallpaper">
                <Row title={wallpaper ? wallpaper.name : prefs.wallpaper?.wallpaperName || "Picture"} chevron
                     onClick={() => setPicking(true)} testId="wallpaper"
                     icon={<span className="wallpaper-mini"
                                 style={wallpaper ? { backgroundImage: `url(${wallpaper.thumb})` } : undefined} />} />
            </Group>

            <Group label="Notifications">
                <Row title="Show when locked">
                    <ToggleButton value={prefs.showAlertsWhenLocked !== false} label="Show notifications when locked"
                                  onChange={(v) => setPref({ showAlertsWhenLocked: v })} />
                </Row>
                <Row title="Show previews" subtitle={'Off, the lock screen says only "New Message"'} testId="lock-previews"
                     disabled={prefs.showAlertsWhenLocked === false}>
                    <ToggleButton value={prefs.lockScreenPreviews !== false} label="Show previews when locked"
                                  disabled={prefs.showAlertsWhenLocked === false} testId="lock-previews-toggle"
                                  onChange={(v) => setPref({ lockScreenPreviews: v })} />
                </Row>
                <Row title="Notification light" chevron testId="notification-light" onClick={() => setLightPage(true)}
                     subtitle={prefs.LEDThrobberEnabled === false ? "Off"
                         : (typeof prefs.BlinkNotifications === "boolean" ? prefs.BlinkNotifications : prefs.blinkNotifications) === false
                             ? "Blink notifications off" : "Blinks for what you have not seen"} />
                {hasKeys && (
                    <Row title="Keys and switch" chevron testId="keys-and-switch" onClick={() => setKeysPage(true)}
                         subtitle={deviceKeys.killSwitch
                             ? `Switch: ${(KILL_SWITCH.find((k) => k.value === prefs.deviceKeys?.killSwitch) ?? KILL_SWITCH[0]).label}`
                             : "The Clicks Key's shortcut"} />
                )}
                <Row title="Announcements" subtitle="News from Phoenix"
                     testId="announcements">
                    <ToggleButton value={prefs.phoenixAnnouncements !== false} label="Phoenix announcements" testId="announcements-toggle"
                                  onChange={(v) => setPref({ phoenixAnnouncements: v })} />
                </Row>
            </Group>

            <Group label="Secure unlock">
                <ListSelector<LockMode> title="Unlock with" value={lockMode ?? "none"} disabled={lockMode === null} testId="lock-mode"
                              options={[{ label: "Off", value: "none" }, { label: "Simple PIN", value: "pin" }, { label: "Password", value: "password" }]}
                              onChange={(m) => setLockFlow(m)} />
                {lockMode && lockMode !== "none" && (
                    <>
                        <ListSelector title="Lock after" value={prefs.lockTimeout ?? 0} options={LOCK_AFTER}
                                      onChange={(v) => setPref({ lockTimeout: v })} testId="lock-after" />
                        <Row title={lockMode === "pin" ? "Change PIN" : "Change password"} chevron onClick={() => setLockFlow(lockMode)} />
                    </>
                )}
                {/* A passcode first: a finger stands in for it (Fingerprints.tsx). */}
                {fp?.available && (
                    <Row title="Fingerprints" chevron testId="fingerprints" disabled={!lockMode || lockMode === "none"}
                         onClick={() => { if (lockMode && lockMode !== "none") setFingerprintsPage(true); }}
                         subtitle={!lockMode || lockMode === "none" ? "Set a PIN or password first"
                             : fp.fingers.length === 0 ? "Unlock with a finger"
                             : `${fp.fingers.length} ${fp.fingers.length === 1 ? "fingerprint" : "fingerprints"}`} />
                )}
            </Group>

            <PasscodeDialog
                target={lockFlow}
                current={lockMode ?? "none"}
                onDone={(m) => { if (m) setLockMode(m); setLockFlow(null); }}
            />
        </Page>
    );
}

type Step = "current" | "enter" | "confirm";

/**
 * Setting, changing or turning off the PIN / password: enter the current
 * code (if there is one), then the new one twice.
 */
function PasscodeDialog({ target, current, onDone }: { target: LockMode | null; current: LockMode; onDone: (m: LockMode | null) => void }) {
    const [step, setStep] = useState<Step>("enter");
    const [old, setOld] = useState("");
    const [first, setFirst] = useState("");
    const [code, setCode] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [shownFor, setShownFor] = useState<LockMode | null>(null);
    if (target !== shownFor) {
        setShownFor(target);
        setStep(current !== "none" ? "current" : "enter");
        setOld(""); setFirst(""); setCode(""); setError(null);
    }
    if (!target) return null;

    const oldKind = current === "pin" ? "PIN" : "password";
    const kind = target === "pin" ? "PIN" : "password";
    const isPin = (step === "current" ? current : target) === "pin";

    async function next() {
        setError(null);
        if (step === "current") {
            const okCode = await deviceLock.matches(code).catch(() => false);
            if (!okCode) {
                setError(`That ${oldKind} is not correct.`);
                setCode("");
                return;
            }
            setOld(code);
            setCode("");
            if (target === "none") {
                await deviceLock.set("none", undefined, code);
                onDone("none");
            } else {
                setStep("enter");
            }
            return;
        }
        if (step === "enter") {
            if (target === "pin" && !/^\d{4,}$/.test(code)) {
                setError("A PIN needs at least 4 digits.");
                return;
            }
            if (target === "password" && code.length < 4) {
                setError("Passwords need at least 4 characters.");
                return;
            }
            setFirst(code);
            setCode("");
            setStep("confirm");
            return;
        }
        if (code !== first) {
            setError(`The ${kind}s do not match. Try again.`);
            setCode("");
            setFirst("");
            setStep("enter");
            return;
        }
        try {
            await deviceLock.set(target!, code, old || undefined);
            onDone(target);
        } catch (e) {
            setError(e instanceof LunaError ? e.errorText : String(e));
        }
    }

    const title = step === "current" ? `Enter current ${oldKind}`
        : step === "enter" ? `Enter new ${kind}` : `Confirm ${kind}`;
    return (
        <Dialog open title={title} onClose={() => onDone(null)} testId="passcode">
            <TextField type="password" inputMode={isPin ? "numeric" : "text"} value={code} autoFocus key={step}
                       onChange={(v) => setCode(isPin ? v.replace(/\D/g, "") : v)} onSubmit={next} maxLength={isPin ? 8 : 64}
                       placeholder={isPin ? "PIN" : "Password"} testId="passcode-field" />
            {error && <ErrorText>{error}</ErrorText>}
            <Button variant="affirmative" disabled={code.length === 0} onClick={next} data-testid="passcode-next">
                {step === "confirm" || (step === "current" && target === "none") ? "Done" : "Next"}
            </Button>
            <Button variant="dark" onClick={() => onDone(null)}>Cancel</Button>
        </Dialog>
    );
}
