// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Settings > Device Info > Reset: iOS's resets and webOS's erases, from the
// reset service's own list, each confirmed (with the passcode when one is
// set) and asked for with the service's token; the erases twice, as the
// original's Erase Device did (DeviceEraseConfirmDialog.js).

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
    lockMode: "none" as string,
    pin: "1234",
    levels: [] as unknown[],
    calls: [] as string[],
    fail: null as null | { errorCode: number; errorText: string },
}));
vi.mock("@phoenix/luna", async (orig) => {
    const real = await orig<typeof import("@phoenix/luna")>();
    const { createRequire } = await import("node:module");
    const req = createRequire(import.meta.url);
    svc.levels = JSON.parse(JSON.stringify(req("../../../../services/reset/reset.js").LEVELS));
    return {
        ...real,
        deviceLock: {
            ...real.deviceLock,
            mode: () => Promise.resolve(svc.lockMode),
            matches: (code: string) => { svc.calls.push("matches:" + code); return Promise.resolve(code === svc.pin); },
        },
        deviceReset: {
            levels: () => Promise.resolve({ levels: svc.levels, stores: {} }),
            confirmation: (m: string) => { svc.calls.push("confirmation:" + m); return Promise.resolve("tok-" + m); },
            run: (m: string, token: string) => {
                svc.calls.push("run:" + m + ":" + token);
                if (svc.fail) return Promise.reject(new real.LunaError("luna://org.webosphoenix.service.reset/" + m, { returnValue: false, ...svc.fail }));
                return Promise.resolve({ level: m, restarting: m === "eraseUserData" || m === "fullErase", skipped: [] });
            },
        },
    };
});

import { ResetPage } from "./Reset";
import { BackProvider } from "../nav";

beforeEach(() => {
    svc.lockMode = "none";
    svc.calls = [];
    svc.fail = null;
});
afterEach(() => { vi.restoreAllMocks(); });

const page = () => render(<BackProvider><ResetPage /></BackProvider>);
const click = (id: string) => act(() => { fireEvent.click(screen.getByTestId(id)); });

describe("Settings > Device Info > Reset", () => {
    it("lists the resets, then the erases, each with what it clears and keeps", async () => {
        page();
        await screen.findByTestId("reset-resetSettings");
        const rows = screen.getAllByRole("button").filter((b) => b.dataset.testid?.startsWith("reset-") || b.dataset.testid?.startsWith("erase-"));
        expect(rows.map((r) => r.dataset.testid)).toEqual(["reset-resetSettings", "reset-resetNetworkSettings",
            "reset-resetKeyboardDictionary", "reset-resetHomeScreen", "reset-resetLocationPrivacy", "erase-eraseUserData", "erase-fullErase"]);
        expect(screen.getByTestId("reset-resetSettings").textContent).toContain("Reset All Settings");
        expect(screen.getByTestId("reset-resetSettings").textContent).toContain("Your data, files, apps, accounts and added keyboards are kept.");
        expect(screen.getByTestId("erase-eraseUserData").textContent).toContain("Erase Apps & Data (keep my files)");
        expect(screen.getByTestId("erase-eraseUserData").textContent).toContain("The files on the USB drive are kept.");
        expect(screen.getByTestId("erase-fullErase").textContent).toContain("Erase All Content and Settings");
        expect(svc.calls).toEqual([]);
    });

    it("a reset asks first; Cancel leaves everything", async () => {
        page();
        await screen.findByTestId("reset-resetNetworkSettings");
        click("reset-resetNetworkSettings");
        expect(screen.getByTestId("reset-dialog").textContent).toContain("Reset Network Settings?");
        expect(screen.getByTestId("reset-dialog").textContent).toContain("Wi-Fi networks and passwords");
        expect(screen.queryByTestId("reset-passcode")).toBeNull();
        click("reset-cancel");
        await waitFor(() => expect(screen.queryByTestId("reset-confirm")).toBeNull());
        expect(svc.calls).toEqual([]);
    });

    it("confirmed, it asks the service for its token, then resets with it", async () => {
        page();
        await screen.findByTestId("reset-resetKeyboardDictionary");
        click("reset-resetKeyboardDictionary");
        click("reset-confirm");
        await screen.findByTestId("reset-done");
        expect(svc.calls).toEqual(["confirmation:resetKeyboardDictionary", "run:resetKeyboardDictionary:tok-resetKeyboardDictionary"]);
        expect(screen.getByTestId("reset-done").textContent).toContain("Reset Keyboard Dictionary is done");
    });

    it("with a PIN set, it takes the right PIN only", async () => {
        svc.lockMode = "pin";
        page();
        await screen.findByTestId("reset-resetSettings");
        click("reset-resetSettings");
        const field = await screen.findByTestId("reset-passcode");
        expect(screen.getByTestId("reset-confirm").hasAttribute("disabled")).toBe(true);
        fireEvent.change(field, { target: { value: "9999" } });
        click("reset-confirm");
        expect(await screen.findByText("That PIN is not correct.")).toBeTruthy();
        expect(svc.calls).toEqual(["matches:9999"]);
        fireEvent.change(screen.getByTestId("reset-passcode"), { target: { value: "1234" } });
        click("reset-confirm");
        await screen.findByTestId("reset-done");
        expect(svc.calls).toEqual(["matches:9999", "matches:1234", "confirmation:resetSettings", "run:resetSettings:tok-resetSettings"]);
    });

    for (const method of ["eraseUserData", "fullErase"]) {
        it(`${method}: asked twice, as the original's Erase Device, then the restart`, async () => {
            page();
            await screen.findByTestId("erase-" + method);
            click("erase-" + method);
            expect(screen.getByTestId("reset-dialog").textContent).toContain(method === "fullErase"
                ? "every file on the USB drive" : "The files on the USB drive (pictures, music, documents) are kept");
            click("reset-confirm");
            expect(await screen.findByText("Are you really sure? You cannot undo this.")).toBeTruthy();
            expect(svc.calls).toEqual([]);
            click("reset-confirm");
            await screen.findByTestId("reset-done");
            expect(svc.calls).toEqual(["confirmation:" + method, "run:" + method + ":tok-" + method]);
            expect(screen.getByTestId("reset-done").textContent).toContain("restarts");
        });
    }

    it("says why the service refused", async () => {
        svc.fail = { errorCode: 3, errorText: "Not permitted" };
        page();
        await screen.findByTestId("reset-resetHomeScreen");
        click("reset-resetHomeScreen");
        click("reset-confirm");
        expect(await screen.findByText("Not permitted")).toBeTruthy();
        expect(screen.queryByTestId("reset-done")).toBeNull();
    });
});
