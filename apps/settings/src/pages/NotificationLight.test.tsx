// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Notification light against the simulated system service:
// the original's two preferences (LEDThrobberEnabled, BlinkNotifications),
// Phoenix's notificationLight, and what the shell is told (hostStatus).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

const prefs = async (keys: string[]) =>
    (await call("luna://com.webos.service.systemservice/getPreferences", { keys })) as Record<string, unknown>;
const lastLight = () => {
    for (let i = posts.length - 1; i >= 0; --i)
        if (posts[i].type === "systemStatus" && posts[i].payload.notificationLight)
            return posts[i].payload.notificationLight as Record<string, unknown>;
    return null;
};
const checked = (id: string) => screen.getByTestId(id).getAttribute("aria-checked");

describe("Notification light", () => {
    it("opens from Screen & Lock; the original's preferences, on by default", async () => {
        render(<ScreenPage />);
        fireEvent.click(await screen.findByTestId("notification-light"));
        await screen.findByTestId("light-on-toggle");
        const p = await prefs(["LEDThrobberEnabled", "BlinkNotifications"]);
        expect(p.LEDThrobberEnabled).toBe(true);
        expect(p.BlinkNotifications).toBe(true);
        await waitFor(() => expect(checked("light-blink-toggle")).toBe("true"));

        fireEvent.click(screen.getByTestId("light-blink-toggle"));
        await waitFor(async () => expect((await prefs(["BlinkNotifications"])).BlinkNotifications).toBe(false));
        await waitFor(() => expect(lastLight()?.blink).toBe(false));
        fireEvent.click(screen.getByTestId("light-blink-toggle"));
        await waitFor(() => expect(lastLight()?.blink).toBe(true));

        fireEvent.click(screen.getByTestId("light-on-toggle"));
        await waitFor(() => expect(lastLight()?.enabled).toBe(false));
        // Off: the rest is greyed out.
        await waitFor(() => expect(screen.getByTestId("light-kind-message").className).toContain("disabled"));
        fireEvent.click(screen.getByTestId("light-on-toggle"));
        await waitFor(() => expect(lastLight()?.enabled).toBe(true));
    });

    it("kinds, charging (off by default), quiet hours and Do Not Disturb", async () => {
        render(<ScreenPage />);
        fireEvent.click(await screen.findByTestId("notification-light"));
        await waitFor(() => expect(checked("light-kind-charging-toggle")).toBe("false"));
        expect(checked("light-kind-missedCall-toggle")).toBe("true");
        expect(screen.queryByTestId("light-charged")).toBeNull();

        fireEvent.click(screen.getByTestId("light-kind-charging-toggle"));
        await waitFor(() => expect((lastLight()?.patterns as Record<string, boolean>)?.charging).toBe(true));
        await screen.findByTestId("light-charged");
        fireEvent.click(screen.getByTestId("light-kind-missedCall-toggle"));
        await waitFor(() => expect((lastLight()?.patterns as Record<string, boolean>)?.missedCall).toBe(false));
        expect((lastLight()?.patterns as Record<string, boolean>)?.charging).toBe(true);

        fireEvent.click(screen.getByTestId("light-quiet-toggle"));
        await waitFor(() => expect((lastLight()?.quietHours as Record<string, unknown>)?.enabled).toBe(true));
        expect((lastLight()?.quietHours as Record<string, unknown>)?.start).toBe("22:00");
        await screen.findByTestId("light-quiet-start");
        fireEvent.click(screen.getByTestId("light-dnd-toggle"));
        await waitFor(() => expect(lastLight()?.followDnd).toBe(true));
    });

    it("an app's own colour in place of its icon's", async () => {
        render(<ScreenPage />);
        fireEvent.click(await screen.findByTestId("notification-light"));
        fireEvent.click(await screen.findByTestId("light-color-org.webosphoenix.messaging"));
        fireEvent.click(await screen.findByText("Purple"));
        await waitFor(() => expect((lastLight()?.appColors as Record<string, string>)?.["org.webosphoenix.messaging"]).toBe("#af52de"));
        fireEvent.click(screen.getByTestId("light-color-org.webosphoenix.messaging"));
        // The menu's item (each row shows "From its icon" too): the last one.
        fireEvent.click((await screen.findAllByText("From its icon")).at(-1)!);
        await waitFor(() => expect((lastLight()?.appColors as Record<string, string>)?.["org.webosphoenix.messaging"]).toBeUndefined());
    });

    it("reads what Screen & Lock wrote before (blinkNotifications)", async () => {
        await call("luna://com.webos.service.systemservice/setPreferences", { BlinkNotifications: null, blinkNotifications: false });
        await waitFor(() => expect(lastLight()?.blink).toBe(false));
        await call("luna://com.webos.service.systemservice/setPreferences", { BlinkNotifications: true });
        await waitFor(() => expect(lastLight()?.blink).toBe(true));
    });
});
