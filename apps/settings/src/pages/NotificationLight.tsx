// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Notification light (docs/CLICKS-COMMUNICATOR.md, 2): the
// light that pulses while the screen is off and something is unseen, as
// webOS's LED throbber did (LunaSysMgr's CoreNaviManager.cpp:520-588).
//   Light                LEDThrobberEnabled: the light at all
//   Blink notifications  BlinkNotifications: notifications light it (the
//                        original's preference, Preferences.cpp:577-582);
//                        blinkNotifications, Settings' key before, written
//                        too, so a device's saved old key never disagrees
//   What lights it       notificationLight.patterns: missed calls, messages,
//                        reminders and alarms, other apps, a low battery,
//                        charging (off until turned on, as Clicks describes it)
//   App colours          notificationLight.appColors: each app's own in place
//                        of its icon's (a contact's, set in Contacts, comes first)
//   Quiet                notificationLight.quietHours, followDnd
// The shell reads them (runtime hostStatus notificationLight, the shell's
// NotificationLight.js settings). The kill switch's "turn off the light"
// is the shell's (lane 4), not a preference.

import type { NotificationLightKind, NotificationLightPrefs, SystemPreferences } from "@phoenix/luna";
import { system } from "@phoenix/luna";
import { useLuna } from "@phoenix/luna/react";
import { Group, ListSelector, Page, PageHeader, Row, ToggleButton } from "@phoenix/ui";
import { useBack } from "../nav";

const KEYS: (keyof SystemPreferences)[] = ["LEDThrobberEnabled", "BlinkNotifications", "blinkNotifications", "notificationLight"];

/** Phoenix's palette for the light (Contacts' Light colour has the same). */
export const LIGHT_COLORS = [
    { label: "White", value: "#ffffff" },
    { label: "Red", value: "#ff3b30" },
    { label: "Orange", value: "#ff9500" },
    { label: "Yellow", value: "#ffcc00" },
    { label: "Green", value: "#34c759" },
    { label: "Teal", value: "#00c7be" },
    { label: "Blue", value: "#007aff" },
    { label: "Purple", value: "#af52de" },
    { label: "Pink", value: "#ff2d55" },
];

const KINDS: { kind: NotificationLightKind; title: string; subtitle: string }[] = [
    { kind: "missedCall", title: "Missed calls", subtitle: "Three pulses" },
    { kind: "message", title: "Messages and email", subtitle: "Two pulses, as webOS's" },
    { kind: "reminder", title: "Reminders, alarms", subtitle: "One slow pulse" },
    { kind: "other", title: "Other apps", subtitle: "Two pulses" },
    { kind: "battery", title: "Low battery", subtitle: "A red blink" },
    { kind: "charging", title: "Charging", subtitle: "Steady while charging" },
];

/** The apps most notifications come from; any other app keeps its icon's colour unless set here. */
const LIGHT_APPS = [
    { id: "org.webosphoenix.messaging", title: "Messaging" },
    { id: "org.webosphoenix.phone", title: "Phone" },
    { id: "com.palm.app.email", title: "Email" },
    { id: "com.palm.app.calendar", title: "Calendar" },
    { id: "com.palm.app.clock", title: "Clock" },
    { id: "org.webosphoenix.tasks", title: "Tasks" },
];

const HOURS = Array.from({ length: 24 }, (_, h) => {
    const v = `${String(h).padStart(2, "0")}:00`;
    const label = `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
    return { label, value: v };
});

function patternOn(l: NotificationLightPrefs, kind: NotificationLightKind) {
    const v = l.patterns?.[kind];
    return typeof v === "boolean" ? v : kind !== "charging";
}

export function NotificationLightPage({ onDone }: { onDone: () => void }) {
    const prefs = useLuna<SystemPreferences>((cb, err) => system.watchPreferences(KEYS, cb, err), []).value ?? {};
    useBack(() => { onDone(); return true; });
    const light = prefs.notificationLight ?? {};
    const on = prefs.LEDThrobberEnabled !== false;
    const blink = (typeof prefs.BlinkNotifications === "boolean" ? prefs.BlinkNotifications : prefs.blinkNotifications) !== false;
    const setLight = (p: Partial<NotificationLightPrefs>) => void system.setPreferences({ notificationLight: { ...light, ...p } });
    const quiet = { enabled: false, start: "22:00", end: "07:00", ...(light.quietHours ?? {}) };
    const colors = light.appColors ?? {};
    const apps = LIGHT_APPS.concat(Object.keys(colors).filter((id) => !LIGHT_APPS.some((a) => a.id === id))
        .map((id) => ({ id, title: id })));

    return (
        <Page>
            <PageHeader title="Notification Light" icon="icons/screen.png" />

            <Group label="Light">
                <Row title="Notification light" subtitle="With the screen off" testId="light-on">
                    <ToggleButton value={on} label="Notification light" testId="light-on-toggle"
                                  onChange={(v) => void system.setPreferences({ LEDThrobberEnabled: v })} />
                </Row>
                <Row title="Blink notifications" subtitle="Until you unlock" disabled={!on} testId="light-blink">
                    <ToggleButton value={blink} label="Blink notifications" disabled={!on} testId="light-blink-toggle"
                                  onChange={(v) => void system.setPreferences({ BlinkNotifications: v, blinkNotifications: v })} />
                </Row>
            </Group>

            <Group label="What lights it">
                {KINDS.map((k) => (
                    <Row key={k.kind} title={k.title} subtitle={k.subtitle} disabled={!on} testId={`light-kind-${k.kind}`}>
                        <ToggleButton value={patternOn(light, k.kind)} label={k.title} disabled={!on} testId={`light-kind-${k.kind}-toggle`}
                                      onChange={(v) => setLight({ patterns: { ...(light.patterns ?? {}), [k.kind]: v } })} />
                    </Row>
                ))}
                {patternOn(light, "charging") && (
                    <ListSelector title="When charged" value={light.chargedColor === "off" ? "off" : "green"} disabled={!on}
                                  testId="light-charged"
                                  options={[{ label: "Green", value: "green" }, { label: "Off", value: "off" }]}
                                  onChange={(v) => setLight({ chargedColor: v as "green" | "off" })} />
                )}
            </Group>

            <Group label="App colours">
                {apps.map((a) => (
                    <ListSelector key={a.id} title={a.title} value={colors[a.id] ?? ""} disabled={!on} testId={`light-color-${a.id}`}
                                  options={[{ label: "From its icon", value: "" }, ...LIGHT_COLORS]}
                                  onChange={(v) => {
                                      const next = { ...colors };
                                      if (v) next[a.id] = v; else delete next[a.id];
                                      setLight({ appColors: next });
                                  }} />
                ))}
                <Row title="Contacts first" subtitle="A contact's colour, set in Contacts" disabled />
            </Group>

            <Group label="Quiet">
                <Row title="Quiet hours" disabled={!on} testId="light-quiet">
                    <ToggleButton value={!!quiet.enabled} label="Quiet hours" disabled={!on} testId="light-quiet-toggle"
                                  onChange={(v) => setLight({ quietHours: { ...quiet, enabled: v } })} />
                </Row>
                {quiet.enabled && (
                    <>
                        <ListSelector title="From" value={quiet.start} options={HOURS} testId="light-quiet-start"
                                      onChange={(v) => setLight({ quietHours: { ...quiet, start: v } })} />
                        <ListSelector title="Until" value={quiet.end} options={HOURS} testId="light-quiet-end"
                                      onChange={(v) => setLight({ quietHours: { ...quiet, end: v } })} />
                    </>
                )}
                <Row title="With Do Not Disturb" subtitle="Dark while the ringer is off" disabled={!on} testId="light-dnd">
                    <ToggleButton value={!!light.followDnd} label="Dark with Do Not Disturb" disabled={!on} testId="light-dnd-toggle"
                                  onChange={(v) => setLight({ followDnd: v })} />
                </Row>
            </Group>
        </Page>
    );
}
