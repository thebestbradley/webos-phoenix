// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Fingerprints (docs/CLICKS-COMMUNICATOR.md, 3): Phoenix's
// own, webOS 1 to 3 had no reader. Enrol up to five fingers (touch the
// sensor until the bar fills, lifting between touches), name, rename and
// remove them, and "Unlock with fingerprint".
//
// A passcode first, and the passcode to come in, as on every phone with a
// reader: a finger stands in for the passcode, so whoever adds one must
// show they know it (the page asks for it as it opens; the service takes
// it only as a token, com.webosphoenix.biometric authorize, good for ten
// minutes), and with no passcode there would be nothing for the finger to
// stand in for, nor a way back in once the finger stops counting (after a
// restart, after 48 hours, after 5 failed fingers). Turning the passcode
// off removes the fingers.
//
// Phoenix keeps each finger's name and an id; the print itself stays in
// the reader (or the phone's secure hardware), which does the matching.
//
// Services: com.webosphoenix.biometric getStatus {subscribe}, authorize,
// enroll {subscribe}, cancelEnroll, rename, remove, setUnlockEnabled.

import { useEffect, useRef, useState } from "react";
import { biometric, LunaError, type BiometricStatus, type Enrollment, type Finger } from "@phoenix/luna";
import { useLuna } from "@phoenix/luna/react";
import { Button, Dialog, ErrorText, Group, Note, Page, PageHeader, Row, TextField, ToggleButton } from "@phoenix/ui";
import { useBack } from "../nav";

export function FingerprintsPage({ onDone }: { onDone: () => void }) {
    const status = useLuna<BiometricStatus>((cb, err) => biometric.watch(cb, err), []).value;
    const [token, setToken] = useState<string | null>(null);
    const [enrolling, setEnrolling] = useState(false);
    const [editing, setEditing] = useState<Finger | null>(null);
    useBack(() => { onDone(); return true; });

    const pin = status?.lockMode !== "password";
    const fingers = status?.fingers ?? [];
    const max = status?.maxFingers ?? 5;

    // The passcode as the page opens.
    if (!token) {
        return <PasscodeAsk pin={pin} onToken={setToken} onCancel={onDone} />;
    }

    return (
        <Page>
            <PageHeader title="Fingerprints" icon="icons/screen.png" />

            <Group>
                <Row title="Unlock with fingerprint" subtitle={fingers.length ? undefined : "Add a fingerprint first"}
                     disabled={!fingers.length} testId="fp-unlock">
                    <ToggleButton value={status?.unlockEnabled !== false} label="Unlock with fingerprint" disabled={!fingers.length}
                                  testId="fp-unlock-toggle" onChange={(v) => void biometric.setUnlockEnabled(v)} />
                </Row>
            </Group>

            <Group label="Fingerprints">
                {fingers.map((f) => (
                    <Row key={f.id} title={f.name} chevron onClick={() => setEditing(f)} testId={`fp-finger-${f.id}`} />
                ))}
                <Row title="Add a fingerprint" chevron disabled={fingers.length >= max} testId="fp-add"
                     subtitle={fingers.length >= max ? `At most ${max}` : undefined}
                     onClick={() => { if (fingers.length < max) setEnrolling(true); }} />
            </Group>

            <Note testId="fp-note">
                {pin ? "Your PIN" : "Your password"} is still needed after a restart, when it has not been entered for 48 hours,
                after 5 fingers that are not recognized, and once it is changed. Phoenix keeps only each fingerprint's name: the print
                stays in the reader.
            </Note>

            {enrolling && (
                <EnrollDialog token={token} onExpired={() => { setEnrolling(false); setToken(null); }}
                              onDone={() => setEnrolling(false)} />
            )}
            <EditDialog finger={editing} onDone={() => setEditing(null)} />
        </Page>
    );
}

function PasscodeAsk({ pin, onToken, onCancel }: { pin: boolean; onToken: (t: string) => void; onCancel: () => void }) {
    const [code, setCode] = useState("");
    const [error, setError] = useState<string | null>(null);
    const kind = pin ? "PIN" : "password";
    async function next() {
        setError(null);
        try {
            onToken(await biometric.authorize(code));
        } catch (e) {
            setCode("");
            const why = e instanceof LunaError ? String(e.reply.errorCode) : "";
            setError(why === "WRONG_PASSCODE" ? `That ${kind} is not correct.` : e instanceof LunaError ? e.errorText : String(e));
        }
    }
    return (
        <Page>
            <PageHeader title="Fingerprints" icon="icons/screen.png" />
            <Dialog open title={`Enter your ${kind}`} message="To add or change fingerprints." onClose={onCancel} testId="fp-passcode">
                <TextField type="password" inputMode={pin ? "numeric" : "text"} value={code} autoFocus
                           onChange={(v) => setCode(pin ? v.replace(/\D/g, "") : v)} onSubmit={next} maxLength={pin ? 8 : 64}
                           placeholder={pin ? "PIN" : "Password"} testId="fp-passcode-field" />
                {error && <ErrorText testId="fp-passcode-error">{error}</ErrorText>}
                <Button variant="affirmative" disabled={!code} onClick={next} data-testid="fp-passcode-next">Next</Button>
                <Button variant="dark" onClick={onCancel}>Cancel</Button>
            </Dialog>
        </Page>
    );
}

/** The guided enrolment: touches until the bar fills, then a name. */
function EnrollDialog({ token, onDone, onExpired }: { token: string; onDone: () => void; onExpired: () => void }) {
    const [done, setDone] = useState(0);
    const [needed, setNeeded] = useState(0);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [finger, setFinger] = useState<Finger | null>(null);
    const [name, setName] = useState("");
    const run = useRef<Enrollment | null>(null);

    useEffect(() => {
        const e = biometric.enroll(token, (u) => {
            if (u.stage === "started") setNeeded(u.needed);
            else if (u.stage === "progress") { setDone(u.done); setNeeded(u.needed); setMessage(null); }
            else if (u.stage === "retry") setMessage(u.message);
            else if (u.stage === "done") { setFinger(u.finger); setName(u.finger.name); }
        }, (err) => {
            if (String(err.reply.errorCode) === "NOT_AUTHORIZED") onExpired();
            else setError(err.errorText);
        });
        run.current = e;
        return () => e.cancel();
        // The enrolment runs once, for the dialog's life.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    async function save() {
        if (finger && name.trim() && name.trim() !== finger.name)
            await biometric.rename(finger.id, name.trim()).catch(() => {});
        onDone();
    }

    if (finger) {
        return (
            <Dialog open title="Fingerprint added" message="Name it, to tell it from the others." onClose={() => void save()} testId="fp-name">
                <TextField value={name} onChange={setName} onSubmit={() => void save()} maxLength={32} autoFocus testId="fp-name-field" />
                <Button variant="affirmative" disabled={!name.trim()} onClick={() => void save()} data-testid="fp-name-done">Done</Button>
            </Dialog>
        );
    }
    const pct = needed > 0 ? Math.round((100 * done) / needed) : 0;
    return (
        <Dialog open title="Touch the sensor"
                message="Touch the fingerprint sensor, lift your finger, and touch again until the bar is full."
                onClose={() => { run.current?.cancel(); onDone(); }} testId="fp-enroll">
            <div className="fp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={needed || 1} aria-valuenow={done}
                 data-testid="fp-progress">
                <div className="fp-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="fp-progress-text" data-testid="fp-progress-text">
                {needed > 0 ? `${done} of ${needed}` : "Getting the sensor ready"}
            </div>
            {message && <div className="fp-retry" data-testid="fp-retry">{message}</div>}
            {error && <ErrorText testId="fp-enroll-error">{error}</ErrorText>}
            <Button variant="dark" onClick={() => { run.current?.cancel(); onDone(); }} data-testid="fp-enroll-cancel">Cancel</Button>
        </Dialog>
    );
}

function EditDialog({ finger, onDone }: { finger: Finger | null; onDone: () => void }) {
    const [name, setName] = useState("");
    const [shownFor, setShownFor] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    if ((finger?.id ?? null) !== shownFor) {
        setShownFor(finger?.id ?? null);
        setName(finger?.name ?? "");
        setError(null);
    }
    if (!finger) return null;
    const act = (p: Promise<void>) => p.then(onDone, (e) => setError(e instanceof LunaError ? e.errorText : String(e)));
    return (
        <Dialog open title={finger.name} onClose={onDone} testId="fp-edit">
            <TextField value={name} onChange={setName} maxLength={32} testId="fp-edit-field"
                       onSubmit={() => { if (name.trim()) void act(biometric.rename(finger.id, name.trim())); }} />
            {error && <ErrorText>{error}</ErrorText>}
            <Button variant="affirmative" disabled={!name.trim()} data-testid="fp-edit-save"
                    onClick={() => void act(biometric.rename(finger.id, name.trim()))}>Save</Button>
            <Button variant="negative" data-testid="fp-edit-remove" onClick={() => void act(biometric.remove(finger.id))}>Remove</Button>
            <Button variant="dark" onClick={onDone}>Cancel</Button>
        </Dialog>
    );
}
