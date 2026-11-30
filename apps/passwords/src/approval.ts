// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The reason Passwords gives the system's approval sheet ("Use fingerprint
// for Passwords: <reason>"), within the service's limit (Codex on #162,
// 4733824035: an entry's 200-character title, which the editor allows, made
// a 222-character reason that com.webosphoenix.biometric refused, so Show
// and Copy were never approved). The title gives way first, the action
// stays whole; a custom field's label, from the database and so of any
// length, is cut before it goes into the action.

import { BIOMETRIC_REASON_MAX, clampReason } from "@phoenix/luna";

/** The longest field label an action names, in characters. */
const LABEL_MAX = 40;

/** "Show the <label>" or "Copy the <label>", the label cut to LABEL_MAX. */
export function fieldAction(verb: "Show" | "Copy", label: string): string {
    return `${verb} the ${clampReason(label.toLowerCase(), LABEL_MAX)}`;
}

/** "<what> for <title>", the title cut so the whole fits the service's limit. */
export function approvalReason(what: string, title: string): string {
    const head = `${what} for `;
    const room = BIOMETRIC_REASON_MAX - Array.from(head).length;
    return clampReason(room > 1 ? head + clampReason(title, room) : head + title);
}
