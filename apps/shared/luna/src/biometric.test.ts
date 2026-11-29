// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// approved(): only the user's yes, or a device that confirmed it has no
// passcode (NOT_AVAILABLE), is an approval. A lock that could not be read,
// any other error or no service at all is not (Codex on #162).

import { afterEach, describe, expect, it } from "vitest";
import { approved, setBridgeFactory } from "./index";

function answer(reply: object | null) {
    setBridgeFactory(() => {
        const bridge = {
            onservicecallback: null as ((json: string) => void) | null,
            call() {
                if (reply) setTimeout(() => bridge.onservicecallback?.(JSON.stringify(reply)), 0);
                else throw new Error("no such service");
            },
            cancel() {},
        };
        return bridge;
    });
}
afterEach(() => setBridgeFactory(null));

describe("approved()", () => {
    it("is the user's answer", async () => {
        answer({ returnValue: true, approved: true });
        expect(await approved("Copy")).toBe(true);
        answer({ returnValue: true, approved: false });
        expect(await approved("Copy")).toBe(false);
    });
    it("is true only when the device confirmed it has no passcode", async () => {
        answer({ returnValue: false, errorCode: "NOT_AVAILABLE", errorText: "No passcode is set" });
        expect(await approved("Copy")).toBe(true);
    });
    it("is false when the lock could not be read, on any other error, and without the service", async () => {
        answer({ returnValue: false, errorCode: "LOCK_STATE_UNKNOWN", errorText: "The device lock could not be read" });
        expect(await approved("Copy")).toBe(false);
        answer({ returnValue: false, errorCode: "BUSY", errorText: "This app is already asking" });
        expect(await approved("Copy")).toBe(false);
        answer(null);
        expect(await approved("Copy")).toBe(false);
    });
    it("is false once its caller has gone, and withdraws the request", async () => {
        const calls: string[] = [];
        let pending: ((json: string) => void) | null = null;
        setBridgeFactory(() => {
            const bridge = {
                onservicecallback: null as ((json: string) => void) | null,
                call(uri: string) {
                    calls.push(uri);
                    if (uri.endsWith("/authenticate")) pending = (j) => bridge.onservicecallback?.(j);
                    else setTimeout(() => bridge.onservicecallback?.(JSON.stringify({ returnValue: true })), 0);
                },
                cancel() {},
            };
            return bridge;
        });
        const life = new AbortController();
        const answerP = approved("Copy", life.signal);
        life.abort();
        pending!(JSON.stringify({ returnValue: true, approved: true }));
        expect(await answerP).toBe(false);
        expect(calls.some((u) => u.endsWith("/cancelAuthenticate"))).toBe(true);
    });
});
