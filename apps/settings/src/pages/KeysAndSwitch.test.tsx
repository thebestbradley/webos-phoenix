// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Screen & Lock > Keys and Switch against the simulated system service: no
// row on a device without the Clicks Communicator's keys; with them, the
// Clicks Key's shortcut (the flashlight by default, an app, a Just Type
// action, nothing) and the kill switch's job (Do Not Disturb by default),
// kept as deviceKeys and told to the shell (hostStatus).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { call } from "@phoenix/luna";
import { ScreenPage } from "./Screen";
import { actionShortcut, shortcutValue } from "./KeysAndSwitch";

const REPO = resolve(__dirname, "../../../..");
const posts: { type: string; payload: Record<string, unknown> }[] = [];
type Runtime = { applyHostStatus(st: object, opts?: object): void };
const rt = () => (window as unknown as { __phoenixRuntime: Runtime }).__phoenixRuntime;

beforeAll(() => {
    (window as unknown as Record<string, unknown>).phoenixHost = {
        postToHost: (type: string, payload: Record<string, unknown>) => { posts.push({ type, payload }); },
    };
    new Function(readFileSync(resolve(REPO, "runtime/phoenix-runtime.js"), "utf8")).call(window);
    // The installed apps (apps.json): Tasks, with its Quick Action (New
    // Task), and Calculator.
    const apps = JSON.stringify([
        { id: "org.webosphoenix.tasks", launchPointId: "org.webosphoenix.tasks_default", title: "Tasks", icon: "/usr/palm/applications/org.webosphoenix.tasks/icon.png",
          universalSearch: JSON.parse(readFileSync(resolve(REPO, "apps/tasks/public/appinfo.json"), "utf8")).universalSearch },
        { id: "org.webosphoenix.calculator", launchPointId: "org.webosphoenix.calculator_default", title: "Calculator",
          icon: "/usr/palm/applications/org.webosphoenix.calculator/icon.png" },
    ]);
    const ps = (window as unknown as { PalmSystem: { getResource(p: string): string | undefined } }).PalmSystem;
    const get = ps.getResource;
    ps.getResource = (p: string) => (p === "/usr/share/phoenix/apps.json" ? apps : get.call(ps, p));
});
beforeEach(() => cleanup());

const prefs = async () =>
    ((await call("luna://com.webos.service.systemservice/getPreferences", { keys: ["deviceKeys"] })) as Record<string, unknown>).deviceKeys as
        Record<string, unknown>;
const lastKeys = () => {
    for (let i = posts.length - 1; i >= 0; --i)
        if (posts[i].type === "systemStatus" && posts[i].payload.deviceKeys)
            return posts[i].payload.deviceKeys as Record<string, unknown>;
    return null;
};
// Opens a ListSelector and picks the option labelled `label`.
async function choose(testId: string, label: string) {
    fireEvent.click(screen.getByTestId(testId));
    const menu = await screen.findByRole("listbox");
    fireEvent.click(within(menu).getByText(label));
}

describe("Keys and Switch", () => {
    it("the shortcut's value and a Quick Action's launch", () => {
        expect(shortcutValue(undefined)).toBe("flashlight");
        expect(shortcutValue({ kind: "app", appId: "com.palm.app.email" })).toBe("app:com.palm.app.email");
        expect(actionShortcut({ id: "org.webosphoenix.tasks", url: "org.webosphoenix.tasks", displayName: "New Task", enabled: true,
                                launchParam: "text" } as never))
            .toEqual({ kind: "action", appId: "org.webosphoenix.tasks", params: { text: "" }, title: "New Task" });
        expect(actionShortcut({ id: "a", displayName: "B", enabled: true, launchParam: { newEmail: true } } as never))
            .toEqual({ kind: "action", appId: "a", params: { newEmail: true }, title: "B" });
    });

    it("no row on a device without the keys", async () => {
        render(<ScreenPage />);
        await screen.findByTestId("notification-light");
        expect(screen.queryByTestId("keys-and-switch")).toBeNull();
    });

    it("the defaults, then a Just Type action, an app and the switch's job", async () => {
        // The shell says the device has them (sim.qml, PhoenixViewsRoot: getSystemStatus keysAndSwitch).
        rt().applyHostStatus({ keysAndSwitch: { promptKey: true, clicksKey: true, killSwitch: true } });
        render(<ScreenPage />);
        const row = await screen.findByTestId("keys-and-switch");
        await waitFor(() => expect(row.textContent).toContain("Switch: Do Not Disturb"));
        fireEvent.click(row);
        await screen.findByTestId("keys-prompt");
        await waitFor(() => expect(screen.getByTestId("keys-clicks").textContent).toContain("Flashlight"));
        expect(screen.getByTestId("keys-switch").textContent).toContain("Do Not Disturb");
        expect((await prefs()).killSwitch).toBe("dnd");

        // A Quick Action (Settings > Just Type's list).
        await waitFor(() => expect(screen.getByTestId("keys-clicks")).toBeTruthy());
        fireEvent.click(screen.getByTestId("keys-clicks"));
        const menu = await screen.findByRole("listbox");
        const action = await within(menu).findByText(/^Just Type: New Task$/);
        fireEvent.click(action);
        await waitFor(async () => expect((await prefs()).clicksKey).toEqual({ kind: "action", appId: "org.webosphoenix.tasks",
                                                                                params: { text: "" }, title: "New Task" }));
        await waitFor(() => expect((lastKeys()?.clicksKey as Record<string, unknown>)?.kind).toBe("action"));

        // An app.
        await waitFor(() => expect(screen.getByTestId("keys-clicks").textContent).toContain("New Task"));
        await choose("keys-clicks", "Calculator");
        await waitFor(async () => expect(((await prefs()).clicksKey as Record<string, unknown>)?.kind).toBe("app"));
        expect(((await prefs()).clicksKey as Record<string, unknown>)?.appId).toMatch(/calculator/);

        // The switch's job; the shortcut stays.
        await choose("keys-switch", "Airplane Mode");
        await waitFor(async () => expect((await prefs()).killSwitch).toBe("airplane"));
        expect(((await prefs()).clicksKey as Record<string, unknown>)?.kind).toBe("app");
        await waitFor(() => expect(lastKeys()?.killSwitch).toBe("airplane"));
        await waitFor(() => expect(screen.getByTestId("keys-switch-note").textContent).toContain("Wi-Fi"));
        await choose("keys-switch", "Notification light off");
        await waitFor(async () => expect((await prefs()).killSwitch).toBe("light"));

        // Nothing, and the flashlight again.
        await choose("keys-clicks", "Nothing");
        await waitFor(async () => expect((await prefs()).clicksKey).toEqual({ kind: "none" }));
        await choose("keys-clicks", "Flashlight");
        await waitFor(async () => expect((await prefs()).clicksKey).toEqual({ kind: "flashlight" }));
    });

    it("only what the device has; the deep link", async () => {
        rt().applyHostStatus({ keysAndSwitch: { promptKey: false, clicksKey: true, killSwitch: false } });
        render(<ScreenPage />);
        fireEvent.click(await screen.findByTestId("keys-and-switch"));
        await screen.findByTestId("keys-clicks");
        expect(screen.queryByTestId("keys-prompt")).toBeNull();
        expect(screen.queryByTestId("keys-switch")).toBeNull();
    });
});
