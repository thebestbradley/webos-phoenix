// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Authenticator checks the device passcode but never sets it (the lead's
// decision, 30 November 2026): without one it sends the user to Settings'
// Screen & Lock and says why; it holds systemmanager.passcode.check
// (matchDevicePasscode), not systemmanager.passcode, and nothing it builds
// from names setDevicePasscode.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apps, deviceLockCheck, setBridgeFactory, type ServiceBridge } from "@phoenix/luna";
import { App, NeedsPasscode, SCREEN_LOCK_APP, SCREEN_LOCK_PARAMS } from "./App";

const APPS = resolve(__dirname, "../..");
const sources = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => ({ file: join(dir, f), text: readFileSync(join(dir, f), "utf8") }));

afterEach(() => {
    setBridgeFactory(null);
    vi.restoreAllMocks();
});

describe("Authenticator and the device passcode", () => {
    it("without a passcode: opens Settings at Screen & Lock and says why it cannot set one", () => {
        const launch = vi.spyOn(apps, "launch").mockResolvedValue({} as never);
        render(<NeedsPasscode />);
        expect(screen.getByTestId("needs-passcode-why").textContent).toMatch(/Only Settings can set or change how your device unlocks/);
        fireEvent.click(screen.getByTestId("open-screen-lock"));
        expect(launch).toHaveBeenCalledWith("org.webosphoenix.settings", { page: "screen" });
        expect([SCREEN_LOCK_APP, SCREEN_LOCK_PARAMS]).toEqual(["org.webosphoenix.settings", { page: "screen" }]);
    });

    it("without a passcode: asks Settings for one and never calls setDevicePasscode", async () => {
        const calls: string[] = [];
        setBridgeFactory(() => {
            const b: ServiceBridge = {
                onservicecallback: null,
                call(uri: string) {
                    calls.push(uri);
                    const reply = /getDeviceLockMode$/.test(uri) ? { returnValue: true, lockMode: "none" } : { returnValue: true };
                    setTimeout(() => b.onservicecallback?.(JSON.stringify(reply)), 0);
                },
                cancel() { /* nothing */ },
            } as ServiceBridge;
            return b;
        });
        const launch = vi.spyOn(apps, "launch").mockResolvedValue({} as never);
        localStorage.clear();
        render(<App />);
        await waitFor(() => expect(screen.getByTestId("needs-passcode")).toBeTruthy());
        fireEvent.click(screen.getByTestId("open-screen-lock"));
        expect(launch).toHaveBeenCalledWith("org.webosphoenix.settings", { page: "screen" });
        expect(calls.some((u) => /getDeviceLockMode$/.test(u))).toBe(true);
        expect(calls.filter((u) => /setDevicePasscode/.test(u))).toEqual([]);
    });

    it("the passcode checker it uses cannot set one", () => {
        expect(Object.keys(deviceLockCheck).sort()).toEqual(["matches", "mode", "watchLocked"]);
    });

    it("nothing Authenticator builds from imports the setter or names setDevicePasscode", () => {
        // Its sources and @phoenix/secrets (its auto-lock): what goes into its build
        // besides @phoenix/luna, whose deviceLock (with set) it must not import.
        for (const { file, text } of [...sources(join(APPS, "authenticator/src")), ...sources(join(APPS, "shared/secrets/src"))]) {
            expect(text, file).not.toMatch(/setDevicePasscode/);
            const imports = [...text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']@phoenix\/luna["']/g)]
                .flatMap((m) => m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]));
            expect(imports, file).not.toContain("deviceLock");
        }
    });

    it("holds the check group, not the one that sets the passcode", () => {
        const info = JSON.parse(readFileSync(join(APPS, "authenticator/public/appinfo.json"), "utf8")) as { requiredPermissions: string[] };
        expect(info.requiredPermissions).toContain("systemmanager.passcode.check");
        expect(info.requiredPermissions).not.toContain("systemmanager.passcode");
        const api = JSON.parse(readFileSync(join(APPS, "../services/systemmanager/sysbus/com.palm.systemmanager.api.json"), "utf8")) as Record<string, string[]>;
        expect(api["systemmanager.passcode.check"]).toEqual(["com.palm.systemmanager/matchDevicePasscode"]);
        expect(api["systemmanager.passcode"]).toContain("com.palm.systemmanager/setDevicePasscode");
    });
});
