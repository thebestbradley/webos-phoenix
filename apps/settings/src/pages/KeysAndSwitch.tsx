// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Keys and Switch (docs/CLICKS-COMMUNICATOR.md, 4): the
// Clicks Communicator's own keys, on a device whose device.json has them
// (com.palm.systemmanager getSystemStatus keysAndSwitch, as the shell says).
//   Prompt Key   hold it to talk to the Assistant (nothing to set: what it
//                does is said here)
//   Clicks Key   deviceKeys.clicksKey: the flashlight (the default), an app,
//                a Just Type action (a Quick Action, Settings > Just Type's
//                list: its app with its launch parameter empty, as Just Type
//                launches it) or nothing
//   Kill switch  deviceKeys.killSwitch: while it is on, Do Not Disturb (the
//                default: the sound muted, as the Pre's ringer switch), airplane
//                mode or the notification light off
// The shell does what they say (DeviceKeys.qml); a new job for the switch
// while it is on takes over at once (the old one undone).
// Deep link: {page: "screen", section: "keys"}.

import { useEffect, useState } from "react";
import type { ClicksKeyShortcut, DeviceKeysPrefs, KillSwitchFunction, SearchItem, SearchList, SystemPreferences, SystemStatus } from "@phoenix/luna";
import { appPicker, system, systemStatus, universalSearch } from "@phoenix/luna";
import { useLuna } from "@phoenix/luna/react";
import { Group, ListSelector, Note, Page, PageHeader, Row } from "@phoenix/ui";
import { useBack } from "../nav";

const KEYS: (keyof SystemPreferences)[] = ["deviceKeys"];

export const KILL_SWITCH: { label: string; value: KillSwitchFunction; subtitle: string }[] = [
    { label: "Do Not Disturb", value: "dnd", subtitle: "Sounds and the ringer muted" },
    { label: "Airplane Mode", value: "airplane", subtitle: "Phone, Wi-Fi and Bluetooth off" },
    { label: "Notification light off", value: "light", subtitle: "The light stays dark" },
];

/** The shortcut as one ListSelector value: "flashlight", "none", "app:<id>", "action:<id>". */
export function shortcutValue(s: ClicksKeyShortcut | undefined): string {
    if (!s) return "flashlight";
    if (s.kind === "app" || s.kind === "action") return `${s.kind}:${s.appId}`;
    return s.kind;
}

/** A Quick Action's launch: its app, with its launch parameter (a name, or the original's object) empty. */
export function actionShortcut(a: SearchItem): ClicksKeyShortcut {
    const lp = (a as SearchItem & { launchParam?: unknown }).launchParam;
    const params: Record<string, unknown> = typeof lp === "string" && lp ? { [lp]: "" } : lp && typeof lp === "object" ? { ...(lp as object) } : {};
    return { kind: "action", appId: a.url || a.id, params, title: a.displayName };
}

export function KeysAndSwitchPage({ onDone }: { onDone: () => void }) {
    const prefs = useLuna<SystemPreferences>((cb, err) => system.watchPreferences(KEYS, cb, err), []).value ?? {};
    const has = useLuna<SystemStatus>((cb, err) => systemStatus.watch(cb, err), []).value?.keysAndSwitch ?? {};
    const list = useLuna<SearchList>((cb, err) => universalSearch.watchList(cb, err), []).value;
    const [apps, setApps] = useState<{ id: string; title: string }[]>([]);
    useEffect(() => { appPicker.list().then(setApps).catch(() => setApps([])); }, []);
    useBack(() => { onDone(); return true; });

    const keys: DeviceKeysPrefs = prefs.deviceKeys ?? {};
    const set = (p: Partial<DeviceKeysPrefs>) => void system.setPreferences({ deviceKeys: { ...keys, ...p } });
    const actions = (list?.actions ?? []).filter((a) => a.enabled !== false);
    const shortcut = keys.clicksKey;
    const value = shortcutValue(shortcut);

    const options: { label: string; value: string }[] = [
        { label: "Flashlight", value: "flashlight" },
        ...actions.map((a) => ({ label: `Just Type: ${a.displayName}`, value: `action:${a.url || a.id}` })),
        ...apps.slice().sort((a, b) => a.title.localeCompare(b.title)).map((a) => ({ label: a.title, value: `app:${a.id}` })),
        { label: "Nothing", value: "none" },
    ];
    // A choice no longer listed (an app removed): still shown as it is.
    if (!options.some((o) => o.value === value) && shortcut && (shortcut.kind === "app" || shortcut.kind === "action"))
        options.splice(1, 0, { label: shortcut.title || shortcut.appId, value });

    const pick = (v: string) => {
        if (v === "flashlight" || v === "none") return set({ clicksKey: { kind: v } });
        const [kind, ...rest] = v.split(":");
        const id = rest.join(":");
        if (kind === "action") {
            const a = actions.find((x) => (x.url || x.id) === id);
            if (a) set({ clicksKey: actionShortcut(a) });
        } else if (kind === "app") {
            const a = apps.find((x) => x.id === id);
            set({ clicksKey: { kind: "app", appId: id, title: a?.title } });
        }
    };
    const fn: KillSwitchFunction = KILL_SWITCH.some((k) => k.value === keys.killSwitch) ? keys.killSwitch! : "dnd";

    return (
        <Page>
            <PageHeader title="Keys and Switch" icon="icons/screen.png" />

            {has.promptKey && (
                <Group label="Prompt Key">
                    <Row title="Talk to the Assistant" testId="keys-prompt"
                         subtitle="Hold it while you speak; a press listens until you stop" />
                </Group>
            )}

            {has.clicksKey && (
                <Group label="Clicks Key">
                    <ListSelector title="Press it for" value={value} options={options} testId="keys-clicks"
                                  onChange={pick} />
                </Group>
            )}

            {has.killSwitch && (
                <Group label="Switch">
                    <ListSelector<KillSwitchFunction> title="When it is on" value={fn} testId="keys-switch"
                                                      options={KILL_SWITCH.map((k) => ({ label: k.label, value: k.value }))}
                                                      onChange={(v) => set({ killSwitch: v })} />
                    <Note testId="keys-switch-note">
                        {KILL_SWITCH.find((k) => k.value === fn)!.subtitle} while the switch is on; off again when it is off.
                    </Note>
                </Group>
            )}
        </Page>
    );
}
