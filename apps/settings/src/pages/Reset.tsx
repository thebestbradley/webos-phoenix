// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Settings > Device Info > Reset: the user chooses how much to reset or
// erase (the owner, 29 November 2026: "reset should have the same variations
// that ios has and follow the different levels of erasing and reset that ios
// offers. the user should be able to choose the level of erasing").
//
// iOS's Settings > General > Transfer or Reset iPhone > Reset, in its order:
// Reset All Settings, Reset Network Settings, Reset Keyboard Dictionary,
// Reset Home Screen Layout, Reset Location & Privacy; then the erases: legacy
// webOS's Erase Apps & Data, which kept the files on the USB drive (iOS has
// none), and Erase All Content and Settings, webOS's Full Erase. The levels,
// what each clears and keeps, come from the reset service
// (org.webosphoenix.service.reset levels; @phoenix/luna deviceReset).
//
// Each asks first, with the device's PIN or password when one is set (as
// Developer Mode does: com.palm.systemmanager matchDevicePasscode), then
// takes the service's confirmation token and resets with it. An erase asks
// twice, as the original's Erase Device did ("Are you really sure? You
// cannot undo this operation.", core-apps com.palm.app.accounts
// source/palmID/DeviceEraseConfirmDialog.js:39-60).

import { useEffect, useState } from "react";
import { deviceLock, deviceReset, LunaError, type LockMode, type ResetLevel, type ResetMethod } from "@phoenix/luna";
import { Button, Dialog, ErrorText, Group, Page, PageHeader, Row, Spinner, TextField } from "@phoenix/ui";

const RESETS: ResetMethod[] = ["resetSettings", "resetNetworkSettings", "resetKeyboardDictionary", "resetHomeScreen", "resetLocationPrivacy"];
const ERASES: ResetMethod[] = ["eraseUserData", "fullErase"];

// What the list and the sheet say beyond the service's own title and line.
const LABELS: Partial<Record<ResetMethod, string>> = { eraseUserData: "Erase Apps & Data (keep my files)" };
const SHEETS: Partial<Record<ResetMethod, { message: string; action: string }>> = {
    resetSettings: { message: "Every setting goes back to its default, network settings and the keyboard dictionary included. Your data, files, apps, accounts and added keyboards are kept.", action: "Reset All Settings" },
    resetNetworkSettings: { message: "Wi-Fi networks and passwords, VPN profiles and cellular settings are forgotten. Everything else is kept.", action: "Reset Network Settings" },
    resetKeyboardDictionary: { message: "The keyboard forgets the words it learned and the words you added to the dictionary. Your text shortcuts are kept.", action: "Reset Dictionary" },
    resetHomeScreen: { message: "The launcher's pages, tabs and dock go back to how they first were. No app is removed.", action: "Reset Home Screen" },
    resetLocationPrivacy: { message: "Apps forget whether they may use your location and ask again.", action: "Reset Location & Privacy" },
    eraseUserData: { message: "This removes every app you installed and all your data: accounts, memos, messages, settings. The files on the USB drive (pictures, music, documents) are kept. The device restarts and setup runs again. It cannot be undone.", action: "Erase" },
    fullErase: { message: "This erases everything: every app, all your data and every file on the USB drive (pictures, music, videos, documents). The device restarts as new. It cannot be undone.", action: "Erase Everything" },
};

export function ResetPage() {
    const [levels, setLevels] = useState<ResetLevel[] | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [lockMode, setLockMode] = useState<LockMode>("none");
    const [asking, setAsking] = useState<ResetLevel | null>(null);
    const [done, setDone] = useState<string | null>(null);

    useEffect(() => {
        deviceReset.levels().then((r) => setLevels(r.levels), (e) => setLoadError(e instanceof LunaError ? e.errorText : String(e)));
        deviceLock.mode().then(setLockMode).catch(() => setLockMode("none"));
    }, []);

    const row = (method: ResetMethod) => {
        const l = levels?.find((x) => x.method === method);
        if (!l) return null;
        return (
            <Row key={method} title={LABELS[method] ?? l.title} subtitle={l.summary} className="wrap-subtitle wrap-title"
                 testId={(l.erases ? "erase-" : "reset-") + method} onClick={() => { setDone(null); setAsking(l); }} />
        );
    };

    return (
        <Page>
            <PageHeader title="Reset" icon="icons/deviceinfo.png" />
            {loadError && <ErrorText>{loadError}</ErrorText>}
            {!levels && !loadError ? <Row title="Loading…"><Spinner /></Row> : levels && (
                <>
                    <Group label="Reset">{RESETS.map(row)}</Group>
                    <Group label="Erase">{ERASES.map(row)}</Group>
                </>
            )}
            {done && <div className="pui-note" data-testid="reset-done">{done}</div>}
            <ResetSheet level={asking} lockMode={lockMode} onClose={() => setAsking(null)}
                        onDone={(text) => { setAsking(null); setDone(text); }} />
        </Page>
    );
}

function ResetSheet({ level, lockMode, onClose, onDone }: {
    level: ResetLevel | null; lockMode: LockMode; onClose: () => void; onDone: (text: string) => void;
}) {
    const [code, setCode] = useState("");
    const [sure, setSure] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => { setCode(""); setSure(false); setError(null); }, [level]);

    const isPin = lockMode === "pin";
    const kind = isPin ? "PIN" : "password";
    const needsCode = lockMode !== "none";
    const sheet = level ? SHEETS[level.method] : undefined;

    async function confirm() {
        if (!level) return;
        setError(null);
        setBusy(true);
        try {
            if (needsCode && !sure) {
                if (!(await deviceLock.matches(code).catch(() => false))) {
                    setError(`That ${kind} is not correct.`);
                    setCode("");
                    return;
                }
            }
            // An erase: once more.
            if (level.erases && !sure) {
                setSure(true);
                return;
            }
            const r = await deviceReset.run(level.method, await deviceReset.confirmation(level.method));
            const skipped = r.skipped?.length ? ` Not on this device: ${[...new Set(r.skipped.map((s) => s.store))].join(", ")}.` : "";
            onDone(r.restarting ? "Erased. The device restarts, and setup runs again." : `${level.title} is done.${skipped}`);
        } catch (e) {
            setError(e instanceof LunaError ? e.errorText : String(e));
        } finally {
            setBusy(false);
        }
    }

    const open = !!level;
    const title = level ? (sure ? level.title : `${level.title}?`) : "";
    const message = sure ? "Are you really sure? You cannot undo this." : sheet?.message ?? level?.summary;
    return (
        <Dialog open={open} onClose={busy ? undefined : onClose} testId="reset-dialog" title={title} message={message}>
            {needsCode && !sure && (
                <TextField type="password" inputMode={isPin ? "numeric" : "text"} value={code} autoFocus
                           onChange={(v) => setCode(isPin ? v.replace(/\D/g, "") : v)} onSubmit={() => void confirm()}
                           maxLength={isPin ? 8 : 64} placeholder={isPin ? "PIN" : "Password"} testId="reset-passcode" />
            )}
            {error && <ErrorText>{error}</ErrorText>}
            <Button variant="negative" busy={busy} disabled={needsCode && !sure && code.length === 0}
                    onClick={() => void confirm()} data-testid="reset-confirm">
                {sure ? sheet?.action ?? "Erase" : level?.erases ? "Continue" : sheet?.action ?? "Reset"}
            </Button>
            <Button variant="dark" disabled={busy} onClick={onClose} data-testid="reset-cancel">Cancel</Button>
        </Dialog>
    );
}
