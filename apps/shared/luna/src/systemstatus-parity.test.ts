// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The shell's state as the apps hear it, the simulator's and the device's
// alike: the same reports fed to the simulator's runtime (applyHostStatus,
// what phoenix-sim's pushSystemStatus sends) and to the device's
// com.palm.systemmanager (phoenix/report, what LsmWindowSource sends; a
// fake bus as in systemmanager.test.ts) give the same getSystemStatus,
// getLockStatus and getDockModeStatus, and the same notifications.
// (Codex on #163: the device dropped keysAndSwitch.held.)

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { subscribe } from "./bridge";

const require = createRequire(import.meta.url);
const HERE = path.dirname(new URL(import.meta.url).pathname);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const sm = require("../../../../services/systemmanager/systemmanager.js") as Any;
type Runtime = { applyHostStatus(st: object): void };
const rt = () => (window as unknown as { __phoenixRuntime: Runtime }).__phoenixRuntime;

beforeAll(() => {
    (window as unknown as Record<string, unknown>).phoenixHost = { postToHost: () => {} };
    new Function(fs.readFileSync(path.resolve(HERE, "../../../../runtime/phoenix-runtime.js"), "utf8")).call(window);
});

function device() {
    let saved: Any = null;
    const m = sm.createSystemManager({
        state: { load: () => saved, save: (o: Any) => { saved = JSON.parse(JSON.stringify(o)); } },
        policies: () => Promise.resolve([]),
        kdf: { hash: (p: string) => p, verify: (p: string, s: string) => p === s },
        now: () => 1000000, wipe: () => {}, startup: { write: () => {} },
        isShell: (s: string) => s === "com.webos.surfacemanager",
        isKeyboard: () => false, biometric: () => {}
    });
    return m;
}
const strip = (r: Any) => { const o = { ...r }; delete o.returnValue; delete o.subscribed; return o; };
const settle = () => new Promise((r) => setTimeout(r, 30));

// The reports the shell sends, in order: every field either side keeps.
const REPORTS: Any[] = [
    { deviceLocked: true },
    { dockMode: true },
    { orientation: { ui: "left", device: "left" } },
    { ime: { visible: true } },
    { formFactor: "tablet" },
    { gestureArea: true },
    { keysAndSwitch: { promptKey: true, clicksKey: true, killSwitch: true, held: "" } },
    { keysAndSwitch: { promptKey: true, clicksKey: true, killSwitch: true, held: "airplane" } },
    { keysAndSwitch: { promptKey: true, clicksKey: true, killSwitch: true, held: "dnd" } },
    { keysAndSwitch: { promptKey: true, clicksKey: true, killSwitch: true, held: "rocket" } },
    { deviceLocked: false, dockMode: false, gestureArea: false }
];
const METHODS = ["getSystemStatus", "getLockStatus", "getDockModeStatus"];

describe("the shell's state, simulator and device alike", () => {
    it("the same reports give the same answers and the same notifications", async () => {
        const dev = device();
        const devHeard: Record<string, Any[]> = {}, simHeard: Record<string, Any[]> = {};
        const subs: { cancel(): void }[] = [];
        for (const m of METHODS) {
            devHeard[m] = [];
            simHeard[m] = [];
            dev.watch(m, (r: Any) => devHeard[m].push(strip(r)));
            subs.push(subscribe(`luna://com.palm.systemmanager/${m}`, {}, (r: Any) => simHeard[m].push(strip(r))));
        }
        await settle();
        // Both start from one first report (the shell's start).
        const first = { deviceLocked: false, dockMode: false, orientation: { ui: "up", device: "up" }, ime: { visible: false },
                        formFactor: "phone", gestureArea: false, keysAndSwitch: { promptKey: false, clicksKey: false, killSwitch: false, held: "" } };
        rt().applyHostStatus(first);
        await dev.methods["phoenix/report"](first, "com.webos.surfacemanager");
        await settle();
        const last: Record<string, string> = {};
        for (const m of METHODS) {
            devHeard[m].length = 0;
            simHeard[m].length = 0;
            last[m] = JSON.stringify(strip(await dev.methods[m]({}, "com.example.app")));
        }
        for (const report of REPORTS) {
            const before = Object.fromEntries(METHODS.map((m) => [m, devHeard[m].length]));
            rt().applyHostStatus(report);
            await dev.methods["phoenix/report"](report, "com.webos.surfacemanager");
            await settle();
            for (const m of METHODS) {
                const what = `${m} after ${JSON.stringify(report)}`;
                const d = strip(await dev.methods[m]({}, "com.example.app"));
                const s = await new Promise<Any>((res) => { const sub = subscribe(`luna://com.palm.systemmanager/${m}`, {}, (r: Any) => { sub.cancel(); res(strip(r)); }); });
                expect(d, what).toEqual(s);
                // A changed answer is heard by the device's subscribers, as
                // by the simulator's; an unchanged one is not.
                const now = JSON.stringify(s);
                if (now !== last[m]) {
                    expect(JSON.stringify(simHeard[m].at(-1) ?? null), what + ": the simulator notified").toBe(now);
                    expect(JSON.stringify(devHeard[m].at(-1) ?? null), what + ": the device notified").toBe(now);
                } else {
                    expect(devHeard[m].length, what + ": nothing to notify").toBe(before[m]);
                }
                last[m] = now;
            }
        }
        subs.forEach((s) => s.cancel());
    });
});

// What DeviceKeys keeps across a restart while the kill switch is on (what
// it did, and the setting as it was before it, put back when it goes off:
// the owner, 30 November 2026) is kept by the device's status and the
// simulator's alike: the device as system preferences (LsmSystemStatus:
// saved on each change, read at start before the switch is applied), the
// simulator in its settings (sim.qml: device/<name>).
describe("the kill switch's state across a restart, simulator and device alike", () => {
    const read = (p: string) => fs.readFileSync(path.resolve(HERE, "../../../../shell/qml", p), "utf8");
    const keys = read("Phoenix/Shell/DeviceKeys.qml");
    const lsm = read("Phoenix/Lsm/LsmSystemStatus.qml");
    const simStatus = read("Phoenix/Sim/SimSystemStatus.qml");
    const sim = read("sim.qml");
    for (const name of ["killSwitchApplied", "killSwitchPrior"]) {
        it(name, () => {
            expect(keys, "DeviceKeys keeps it").toMatch(new RegExp(`system\\.${name} = `));
            expect(simStatus, "the simulator's status has it").toMatch(new RegExp(`property string ${name}:`));
            expect(sim, "the simulator reads it at start").toContain(`${name}: root.savedValue("device/${name}")`);
            expect(sim, "the simulator saves it").toContain(`simSettings.setValue("device/${name}", status.${name})`);
            expect(lsm, "the device's status has it").toMatch(new RegExp(`property string ${name}:`));
            expect(lsm, "the device saves it").toContain(`on${name[0].toUpperCase()}${name.slice(1)}Changed: _savePref("${name}", ${name})`);
            expect(lsm, "the device asks for it at start").toMatch(new RegExp(`getPreferences[\\s\\S]*"${name}"|"${name}"[\\s\\S]*getPreferences`));
            expect(lsm, "the device reads it at start").toContain(`status.${name} = r.${name};`);
        });
    }
});
