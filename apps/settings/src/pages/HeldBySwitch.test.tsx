// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Clicks Communicator's kill switch holds airplane mode or the mute on
// while it is set (the shell's keysAndSwitch.held, DeviceKeys.held): the
// Airplane Mode and Sounds pages show the toggle held, and say why.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AirplanePage } from "./Airplane";
import { SoundsPage } from "./Sounds";

const REPO = resolve(__dirname, "../../../..");
type Runtime = { applyHostStatus(st: object, opts?: object): void };
const rt = () => (window as unknown as { __phoenixRuntime: Runtime }).__phoenixRuntime;

beforeAll(() => {
    (window as unknown as Record<string, unknown>).phoenixHost = { postToHost: () => {} };
    new Function(readFileSync(resolve(REPO, "runtime/phoenix-runtime.js"), "utf8")).call(window);
});
beforeEach(() => {
    cleanup();
    rt().applyHostStatus({ keysAndSwitch: { killSwitch: true, held: "" } });
});

const toggle = (id: string) => screen.getByTestId(id) as HTMLElement;
const isDisabled = (el: HTMLElement) =>
    el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true" || !!el.querySelector("[disabled]");

describe("held by the kill switch", () => {
    for (const [name, Page, id, held] of [["Airplane Mode", AirplanePage, "airplane-toggle", "airplane"],
                                          ["Sounds", SoundsPage, "mute-toggle", "dnd"]] as const) {
        it(`${name}: the toggle is held while the switch holds it, free after`, async () => {
            render(<Page />);
            await screen.findByTestId(id);
            await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
            expect(isDisabled(toggle(id))).toBe(false);
            expect(screen.queryByText("On because of the kill switch")).toBeNull();
            await act(async () => {
                rt().applyHostStatus({ keysAndSwitch: { killSwitch: true, held } });
                await new Promise((r) => setTimeout(r, 20));
            });
            expect(isDisabled(toggle(id))).toBe(true);
            expect(screen.getByText("On because of the kill switch")).toBeTruthy();
            await act(async () => {
                rt().applyHostStatus({ keysAndSwitch: { killSwitch: true, held: "" } });
                await new Promise((r) => setTimeout(r, 20));
            });
            expect(isDisabled(toggle(id))).toBe(false);
        });
    }
});
