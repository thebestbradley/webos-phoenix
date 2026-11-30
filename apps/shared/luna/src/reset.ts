// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.reset (Phoenix): reset and erase, at the level the
// user chooses (iOS's resets and webOS's erases; services/reset/reset.js on a
// device, the runtime's in the simulator; docs/APP-RUNTIME.md, "Reset and
// erase"):
//
//   levels {}            -> {levels: [ResetLevel], stores: {store: label}}
//   <method> {}          -> errorCode 1 (confirmation required) with {token, expiresIn}
//   <method> {token}     -> {level, restarting, skipped: [{store, error}]}
//
// Only a caller holding phoenix.reset.management may ask (Settings).

import { call, LunaError } from "./bridge";

const RESET = "luna://org.webosphoenix.service.reset/";

export type ResetMethod = "resetKeyboardDictionary" | "resetHomeScreen" | "resetLocationPrivacy" | "resetNetworkSettings"
    | "resetSettings" | "eraseUserData" | "fullErase";

export type ResetStore = "preferences" | "systemSettings" | "wifi" | "vpn" | "cellular" | "keyboard" | "launcher"
    | "location" | "accounts" | "apps" | "appData" | "passcode" | "files" | "language" | "wallpaper" | "system";

export interface ResetLevel {
    id: string;
    method: ResetMethod;
    title: string;
    /** One line: what it clears and what it keeps. */
    summary: string;
    clears: ResetStore[];
    keeps: ResetStore[];
    /** An erase: done at the next boot, and the device restarts. */
    erases: boolean;
    restarts: boolean;
}

export interface ResetResult {
    level: string;
    restarting: boolean;
    /** What a device without one of the services could not reset. */
    skipped?: { store: ResetStore; error: string }[];
}

/** The service's error codes. */
export const RESET_CONFIRM_REQUIRED = 1;
export const RESET_BAD_TOKEN = 2;
export const RESET_DENIED = 3;

export const deviceReset = {
    async levels(): Promise<{ levels: ResetLevel[]; stores: Record<ResetStore, string> }> {
        const r = await call(RESET + "levels", {}) as unknown as { levels: ResetLevel[]; stores: Record<ResetStore, string> };
        return { levels: r.levels ?? [], stores: r.stores ?? ({} as Record<ResetStore, string>) };
    },
    /** The level's confirmation: the token its first call answers with (nothing is reset yet). */
    async confirmation(method: ResetMethod): Promise<string> {
        try {
            await call(RESET + method, {});
        } catch (e) {
            const token = e instanceof LunaError && e.errorCode === RESET_CONFIRM_REQUIRED ? (e.reply as { token?: unknown }).token : undefined;
            if (typeof token === "string" && token) return token;
            throw e;
        }
        throw new Error(`${method} did not ask for a confirmation`);
    },
    /** The level, confirmed with its token. */
    async run(method: ResetMethod, token: string): Promise<ResetResult> {
        return await call(RESET + method, { token }) as unknown as ResetResult;
    },
};
