// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Fingerprints against the fingerprint service itself
// (services/biometric/biometric.js, as the device and the simulator run it)
// over a fake reader: no row without a reader, a passcode first, the
// passcode as the page opens, the guided enrolment (touches with a lift
// between, its progress, then a name), renaming, removing, at most five,
// and "Unlock with fingerprint".

import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setBridgeFactory } from "@phoenix/luna";
import { ScreenPage } from "./Screen";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const require = createRequire(import.meta.url);
const bio = require(resolve(__dirname, "../../../../services/biometric/biometric.js")) as Any;

let w: Any;

function makeWorld(opts: Any = {}) {
    const x: Any = { lockMode: opts.lockMode ?? "pin", passcode: "2580", saved: null, templates: [] as string[], next: 1,
                     active: null, available: opts.available !== false, tries: 0 };
    x.reader = {
        info: async () => (x.available ? { available: true, sensor: "spacebar", stages: 3 } : { available: false, sensor: "", reason: "none" }),
        enroll(onEvent: Any) { const a = { onEvent, down: false, done: 0 }; x.active = a; return { cancel() { if (x.active === a) x.active = null; } }; },
        verify(onEvent: Any) { return { cancel() {} , onEvent }; },
        async remove(ref: string) { x.templates = x.templates.filter((t: string) => t !== ref); },
    };
    // A finger on the sensor, as the simulator's reader takes it.
    x.touch = () => {
        const a = x.active;
        if (!a) return;
        if (a.down) return a.onEvent({ type: "retry", message: "Lift your finger, then touch again" });
        a.down = true;
        a.done++;
        if (a.done < 3) return a.onEvent({ type: "progress", done: a.done, needed: 3 });
        const ref = "t" + x.next++;
        x.templates.push(ref);
        x.active = null;
        a.onEvent({ type: "done", ref });
    };
    x.lift = () => { if (x.active) x.active.down = false; };
    let n = 0;
    x.core = bio.createBiometric({
        state: { load: () => (x.saved ? JSON.parse(x.saved) : null), save: (o: Any) => { x.saved = JSON.stringify(o); } },
        reader: x.reader,
        passcode: {
            verify: async (p: string) => { x.tries++; const good = p === x.passcode; if (good) await x.core.passcodeEvent("matched"); return good; },
            lockMode: async () => x.lockMode,
        },
        now: () => 1_800_000_000_000,
        bootId: () => "boot-1",
        random: () => "token-" + ++n,
        isShell: () => false,
        isSystemManager: () => false,
        appOf: (s: string) => s,
    });
    return x;
}

beforeEach(() => {
    w = makeWorld();
    setBridgeFactory(() => {
        let stopped = false;
        let emit: Any = null;
        const bridge: Any = {
            onservicecallback: null,
            call(uri: string, json: string) {
                const params = JSON.parse(json);
                const reply = (r: Any) => setTimeout(() => { if (!stopped) bridge.onservicecallback?.(JSON.stringify(r)); }, 0);
                if (/getDeviceLockMode$/.test(uri)) return reply({ returnValue: true, lockMode: w.lockMode, policyState: "none", retriesLeft: 0 });
                const m = /^luna:\/\/com\.webosphoenix\.biometric\/(\w+)$/.exec(uri);
                if (!m) return reply({ returnValue: true });
                emit = params.subscribe ? reply : null;
                w.core.methods[m[1]](params, "org.webosphoenix.settings", emit).then(reply);
            },
            cancel() {
                stopped = true;
                if (emit) w.core.unwatch(emit);
            },
        };
        return bridge;
    });
});
afterAll(() => setBridgeFactory(null));

async function openPage() {
    render(<ScreenPage />);
    fireEvent.click(await screen.findByTestId("fingerprints"));
    await screen.findByTestId("fp-passcode");
}
async function enterPasscode(code: string) {
    fireEvent.change(screen.getByTestId("fp-passcode-field"), { target: { value: code } });
    fireEvent.click(screen.getByTestId("fp-passcode-next"));
}
async function enrol(name?: string) {
    fireEvent.click(await screen.findByTestId("fp-add"));
    await screen.findByTestId("fp-enroll");
    await waitFor(() => expect(w.active).not.toBeNull());
    for (let i = 0; i < 3; i++) {
        act(() => { w.touch(); w.lift(); });
    }
    await screen.findByTestId("fp-name");
    if (name) fireEvent.change(screen.getByTestId("fp-name-field"), { target: { value: name } });
    fireEvent.click(screen.getByTestId("fp-name-done"));
    await waitFor(() => expect(screen.queryByTestId("fp-name")).toBeNull());
}

describe("Screen & Lock > Fingerprints", () => {
    it("is not there without a reader", async () => {
        w = makeWorld({ available: false });
        render(<ScreenPage />);
        await screen.findByTestId("lock-mode");
        await new Promise((r) => setTimeout(r, 30));
        expect(screen.queryByTestId("fingerprints")).toBeNull();
    });

    it("needs a passcode first", async () => {
        w = makeWorld({ lockMode: "none" });
        render(<ScreenPage />);
        const row = await screen.findByTestId("fingerprints");
        expect(row.textContent).toContain("Set a PIN or password first");
        expect(row.className).toContain("disabled");
        fireEvent.click(row);
        expect(screen.queryByTestId("fp-passcode")).toBeNull();
    });

    it("asks for the passcode as it opens; a wrong one is refused", async () => {
        await openPage();
        await enterPasscode("1111");
        expect((await screen.findByTestId("fp-passcode-error")).textContent).toBe("That PIN is not correct.");
        expect(screen.queryByTestId("fp-add")).toBeNull();
        await enterPasscode("2580");
        await screen.findByTestId("fp-add");
        expect(w.tries).toBe(2);
    });

    it("enrols with progress, a lift between touches, and a name", async () => {
        await openPage();
        await enterPasscode("2580");
        fireEvent.click(await screen.findByTestId("fp-add"));
        await screen.findByTestId("fp-enroll");
        await waitFor(() => expect(screen.getByTestId("fp-progress-text").textContent).toBe("0 of 3"));
        act(() => w.touch());
        await waitFor(() => expect(screen.getByTestId("fp-progress-text").textContent).toBe("1 of 3"));
        expect(screen.getByTestId("fp-progress").getAttribute("aria-valuenow")).toBe("1");
        act(() => w.touch());
        expect((await screen.findByTestId("fp-retry")).textContent).toBe("Lift your finger, then touch again");
        act(() => { w.lift(); w.touch(); w.lift(); });
        await waitFor(() => expect(screen.getByTestId("fp-progress-text").textContent).toBe("2 of 3"));
        act(() => w.touch());
        await screen.findByTestId("fp-name");
        expect((screen.getByTestId("fp-name-field") as HTMLInputElement).value).toBe("Finger 1");
        fireEvent.change(screen.getByTestId("fp-name-field"), { target: { value: "Right thumb" } });
        fireEvent.click(screen.getByTestId("fp-name-done"));
        await waitFor(() => expect(screen.getByTestId("fp-finger-f1").textContent).toContain("Right thumb"));
        // Only names and the reader's handle are kept.
        expect(JSON.parse(w.saved).fingers).toEqual([{ id: "f1", name: "Right thumb", ref: "t1" }]);
        await waitFor(() => expect(screen.getByTestId("fp-unlock-toggle").getAttribute("aria-checked")).toBe("true"));
    });

    it("renames, removes, and stops at five", async () => {
        await openPage();
        await enterPasscode("2580");
        for (let i = 0; i < 5; i++) await enrol();
        await waitFor(() => expect(screen.getByTestId("fp-add").textContent).toContain("At most 5"));
        expect(screen.getByTestId("fp-add").className).toContain("disabled");
        fireEvent.click(screen.getByTestId("fp-add"));
        expect(screen.queryByTestId("fp-enroll")).toBeNull();

        fireEvent.click(screen.getByTestId("fp-finger-f2"));
        fireEvent.change(await screen.findByTestId("fp-edit-field"), { target: { value: "Left index" } });
        fireEvent.click(screen.getByTestId("fp-edit-save"));
        await waitFor(() => expect(screen.getByTestId("fp-finger-f2").textContent).toContain("Left index"));

        fireEvent.click(screen.getByTestId("fp-finger-f3"));
        fireEvent.click(await screen.findByTestId("fp-edit-remove"));
        await waitFor(() => expect(screen.queryByTestId("fp-finger-f3")).toBeNull());
        expect(w.templates).toEqual(["t1", "t2", "t4", "t5"]);
        await waitFor(() => expect(screen.getByTestId("fp-add").className).not.toContain("disabled"));
    });

    it("turns unlocking with a finger off and on", async () => {
        await openPage();
        await enterPasscode("2580");
        await enrol();
        const toggle = await screen.findByTestId("fp-unlock-toggle");
        fireEvent.click(toggle);
        await waitFor(() => expect(JSON.parse(w.saved).unlockEnabled).toBe(false));
        await waitFor(() => expect(screen.getByTestId("fp-unlock-toggle").getAttribute("aria-checked")).toBe("false"));
        fireEvent.click(screen.getByTestId("fp-unlock-toggle"));
        await waitFor(() => expect(JSON.parse(w.saved).unlockEnabled).toBe(true));
    });

    it("cancelling an enrolment frees the reader", async () => {
        await openPage();
        await enterPasscode("2580");
        fireEvent.click(await screen.findByTestId("fp-add"));
        await waitFor(() => expect(w.active).not.toBeNull());
        fireEvent.click(screen.getByTestId("fp-enroll-cancel"));
        await waitFor(() => expect(w.active).toBeNull());
        expect(JSON.parse(w.saved || "null")?.fingers ?? []).toEqual([]);
    });
});
