// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Notification light on a profile from before it, and a
// relaunch into it (its own file: a fresh runtime and preferences).
//   - A profile that saved only Settings' old key (blinkNotifications:
//     false) keeps blinking off: in the runtime (getPreferences, the shell's
//     hostStatus) and on the page, not hidden by BlinkNotifications' default.
//   - Screen & Lock open, a relaunch with {page: "screen", section:
//     "light"} opens the light's page (webOSRelaunch).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { call } from "@phoenix/luna";
import { ScreenPage } from "./Screen";

const posts: { type: string; payload: Record<string, unknown> }[] = [];

beforeAll(() => {
    (window as unknown as Record<string, unknown>).phoenixHost = {
        postToHost: (type: string, payload: Record<string, unknown>) => { posts.push({ type, payload }); },
    };
    new Function(readFileSync(resolve(__dirname, "../../../../runtime/phoenix-runtime.js"), "utf8")).call(window);
});

const lastLight = () => {
    for (let i = posts.length - 1; i >= 0; --i)
        if (posts[i].type === "systemStatus" && posts[i].payload.notificationLight)
            return posts[i].payload.notificationLight as Record<string, unknown>;
    return null;
};

describe("Notification light, a profile from before", () => {
    it("keeps blinkNotifications: false over BlinkNotifications' default", async () => {
        await call("luna://com.webos.service.systemservice/setPreferences", { blinkNotifications: false });
        const p = (await call("luna://com.webos.service.systemservice/getPreferences", { keys: ["BlinkNotifications"] })) as
            { BlinkNotifications?: boolean };
        expect(p.BlinkNotifications).toBe(false);
        await waitFor(() => expect(lastLight()?.blink).toBe(false));

        render(<ScreenPage />);
        fireEvent.click(await screen.findByTestId("notification-light"));
        await waitFor(() => expect(screen.getByTestId("light-blink-toggle").getAttribute("aria-checked")).toBe("false"));
        // Turned on here: both keys, so they agree from then on.
        fireEvent.click(screen.getByTestId("light-blink-toggle"));
        await waitFor(() => expect(lastLight()?.blink).toBe(true));
        const both = (await call("luna://com.webos.service.systemservice/getPreferences",
                                 { keys: ["BlinkNotifications", "blinkNotifications"] })) as Record<string, boolean>;
        expect(both).toMatchObject({ BlinkNotifications: true, blinkNotifications: true });
    });
});

describe("Notification light, a relaunch", () => {
    it("opens from {page: \"screen\", section: \"light\"} with Screen & Lock already open", async () => {
        const ps = (window as unknown as { PalmSystem: { launchParams?: string } }).PalmSystem;
        ps.launchParams = JSON.stringify({ page: "screen" });
        render(<ScreenPage />);
        await screen.findByTestId("notification-light");
        expect(screen.queryByTestId("light-on-toggle")).toBeNull();
        act(() => {
            document.dispatchEvent(new CustomEvent("webOSRelaunch", { detail: { page: "screen", section: "light" } }));
        });
        await screen.findByTestId("light-on-toggle");
    });
});
