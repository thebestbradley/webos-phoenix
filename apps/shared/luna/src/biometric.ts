// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// com.webosphoenix.biometric: the fingerprint reader (services/biometric;
// docs/CLICKS-COMMUNICATOR.md, 3). Phoenix's own: webOS 1 to 3 had none.
//
// For apps (ACG group biometric.authenticate):
//   biometric.authenticate(reason) -> true or false: the shell's sheet asks
//       "Use fingerprint for <app>: <reason>", the passcode its fallback.
//       The app hears only the answer, never the print. Rejects with
//       NOT_AVAILABLE when the device has no passcode (nothing to approve
//       with): go on as without the API.
// For Settings (biometric.manage): the fingers' names, enrolling (with a
// token the passcode gives), renaming, removing, "Unlock with fingerprint".

import { call, subscribe, LunaError, type Subscription } from "./bridge";
import type { LockMode } from "./types";

const SERVICE = "luna://com.webosphoenix.biometric";

/**
 * The longest reason the approval sheet shows, in characters (code points):
 * services/biometric/biometric.js REASON_MAX, which the services' test
 * checks this against.
 */
export const BIOMETRIC_REASON_MAX = 200;

const CHAR = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g;
const charCount = (s: string) => (s.match(CHAR) || []).length;
type Segmenter = new (locale?: string, o?: { granularity: "grapheme" }) => { segment(s: string): Iterable<{ segment: string }> };

/**
 * A reason as the sheet shows it (the service's clampReason, the same rule):
 * control characters as spaces, trimmed, and past `max` characters cut to
 * fit with an ellipsis, between graphemes (never inside a surrogate pair or
 * an emoji). Codex on #162 (4733824035): the service refused a reason past
 * its limit, so an entry's long title meant the approval never came.
 */
export function clampReason(text: string, max: number = BIOMETRIC_REASON_MAX): string {
    const s = String(text).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    if (charCount(s) <= max) return s;
    const Seg = (Intl as unknown as { Segmenter?: Segmenter }).Segmenter;
    const parts = Seg ? Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), (g) => g.segment) : s.match(CHAR) || [];
    let out = "", used = 0;
    for (const part of parts) {
        const n = charCount(part);
        if (used + n > max - 1) break;
        out += part;
        used += n;
    }
    return out.trim() + "\u2026";
}

export interface Finger {
    id: string;
    name: string;
}

/** Why the passcode is needed in place of a finger now. */
export type PasscodeReason = "restart" | "timeout" | "failures" | "changed" | "lockdown";

export interface BiometricStatus {
    /** The device has a reader Phoenix can use. */
    available: boolean;
    /** Why not, when it has none. */
    reason?: string;
    sensor: string;
    maxFingers: number;
    fingers: Finger[];
    unlockEnabled: boolean;
    lockMode: LockMode;
    /** A finger unlocks the device (enrolled, on, a passcode set). */
    canUnlock: boolean;
    passcodeRequired: PasscodeReason | null;
    failuresLeft: number;
}

/** One answer of an enrolment in progress. */
export type EnrollUpdate =
    | { stage: "started"; needed: number }
    | { stage: "progress"; done: number; needed: number }
    | { stage: "retry"; message: string }
    | { stage: "done"; finger: Finger };

export interface Enrollment {
    cancel(): void;
}

function status(r: Partial<BiometricStatus>): BiometricStatus {
    return {
        available: !!r.available, reason: r.reason, sensor: String(r.sensor || ""), maxFingers: Number(r.maxFingers) || 5,
        fingers: Array.isArray(r.fingers) ? r.fingers.map((f) => ({ id: String(f.id), name: String(f.name) })) : [],
        unlockEnabled: r.unlockEnabled !== false, lockMode: (r.lockMode as LockMode) || "none", canUnlock: !!r.canUnlock,
        passcodeRequired: (r.passcodeRequired as PasscodeReason) || null, failuresLeft: Number(r.failuresLeft) || 0,
    };
}

export const biometric = {
    async status(): Promise<BiometricStatus> {
        return status(await call(`${SERVICE}/getStatus`, {}) as Partial<BiometricStatus>);
    },
    /** getStatus {subscribe}: now and after every change (another page enrolled, a finger failed). */
    watch(cb: (s: BiometricStatus) => void, onError?: (e: LunaError) => void): Subscription {
        return subscribe(`${SERVICE}/getStatus`, {}, (r) => cb(status(r as Partial<BiometricStatus>)), onError);
    },
    /** The passcode, for a token enroll takes (good for its expiresIn seconds). */
    async authorize(passCode: string): Promise<string> {
        return String((await call(`${SERVICE}/authorize`, { passCode })).token);
    },
    /**
     * Enrol a finger: onUpdate hears each touch taken; onDone the finger
     * (named "Finger N"), onError why it ended. cancel() stops it.
     */
    enroll(token: string, onUpdate: (u: EnrollUpdate) => void, onError: (e: LunaError) => void): Enrollment {
        let ended = false;
        const sub = subscribe(`${SERVICE}/enroll`, { token }, (r) => {
            if (ended) return;
            const u = r as unknown as EnrollUpdate;
            if (u.stage === "done") ended = true;
            onUpdate(u);
            if (ended) sub.cancel();
        }, (e) => {
            if (ended) return;
            ended = true;
            sub.cancel();
            onError(e);
        });
        return {
            cancel() {
                if (ended) return;
                ended = true;
                sub.cancel();
                void call(`${SERVICE}/cancelEnroll`, {}).catch(() => {});
            },
        };
    },
    async rename(id: string, name: string): Promise<void> {
        await call(`${SERVICE}/rename`, { id, name });
    },
    async remove(id: string): Promise<void> {
        await call(`${SERVICE}/remove`, { id });
    },
    async setUnlockEnabled(enabled: boolean): Promise<void> {
        await call(`${SERVICE}/setUnlockEnabled`, { enabled });
    },
    /**
     * The user's approval, by finger or passcode, on the shell's sheet:
     * true or false. Rejects (LunaError NOT_AVAILABLE) when the device has
     * no passcode to approve with. A reason past BIOMETRIC_REASON_MAX is cut
     * to fit (clampReason).
     */
    async authenticate(reason: string, signal?: AbortSignal): Promise<boolean> {
        if (signal?.aborted) return false;
        // The caller gone before the answer: the sheet stops asking.
        const withdraw = () => { void call(`${SERVICE}/cancelAuthenticate`, {}).catch(() => {}); };
        signal?.addEventListener("abort", withdraw, { once: true });
        try {
            const r = !!(await call(`${SERVICE}/authenticate`, { reason: clampReason(reason) })).approved;
            return r && !signal?.aborted;
        } finally {
            signal?.removeEventListener("abort", withdraw);
        }
    },
};

/**
 * The user approved, by finger or passcode, or the device confirmed it has
 * no passcode to ask with (NOT_AVAILABLE: true then too). Anything else is
 * not approved: a refusal, the device lock that could not be read
 * (LOCK_STATE_UNKNOWN), the service missing or failing (Codex on #162).
 * signal: the caller's view going (abort): the sheet stops asking and the
 * answer is false, whatever the user then does.
 */
export async function approved(reason: string, signal?: AbortSignal): Promise<boolean> {
    try {
        return await biometric.authenticate(reason, signal);
    } catch (e) {
        return !signal?.aborted && e instanceof LunaError && String(e.reply.errorCode) === "NOT_AVAILABLE";
    }
}
