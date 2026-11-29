// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// service.js against webos-service's own API (nodejs-module-webos-service
// lib/service.js), as services/devmode/service.test.ts drives it:
// register(name, request, cancel); a message has uniqueToken,
// isSubscription, payload and respond, and no "cancel" event of its own
// (Codex on #163: message.on("cancel") threw, and the shell's start-up
// subscriptions to getStatus and phoenix/prompts failed on a device).
// Also com.palm.systemmanager's service.js, which had the same mistake.

import { createRequire } from "node:module";
import Module from "node:module";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

function fakeWebosService(answers: Record<string, Any> = {}) {
    const methods: Record<string, { request: (m: Any) => void; cancel?: (m: Any) => void }> = {};
    class Service {
        activityManager = { create() {} };
        constructor(public name: string) {}
        register(name: string, request: (m: Any) => void, cancel?: (m: Any) => void) { methods[name] = { request, cancel }; return true; }
        call(uri: string, params: Any, cb: (m: Any) => void) {
            const key = Object.keys(answers).find((k) => uri.endsWith(k));
            setTimeout(() => cb({ payload: key ? answers[key] : { returnValue: true } }), 0);
        }
        subscribe() { return { on() { return this; } }; }
    }
    return { Service, methods };
}

function loadWith(file: string, fake: Any, dbus?: Any) {
    const M = Module as Any;
    const load = M._load;
    M._load = function (request: string, ...rest: Any[]) {
        if (request === "dbus-next" && dbus) return dbus;
        return request === "webos-service" ? fake.Service : load.call(this, request, ...rest);
    };
    try {
        delete require.cache[require.resolve(file)];
        return require(file);
    } finally {
        M._load = load;
    }
}
const tick = () => new Promise((r) => setTimeout(r, 20));
// As webos-service's Message: no .on.
function message(token: string, payload: Any, sender: string) {
    const replies: Any[] = [];
    return { replies, m: { payload, isSubscription: !!payload.subscribe, uniqueToken: token, sender, senderServiceName: sender,
                           respond: (r: Any) => replies.push(r) } };
}

afterEach(() => {
    delete require.cache[require.resolve("./service.js")];
    delete require.cache[require.resolve("../systemmanager/service.js")];
});

describe("com.webosphoenix.biometric's service.js on webos-service", () => {
    it("the shell's subscriptions are answered, and stopped through the methods' cancel callback", async () => {
        const fake = fakeWebosService({ "/getDeviceLockMode": { returnValue: true, lockMode: "pin" } });
        loadWith("./service.js", fake);
        for (const name of ["getStatus", "enroll", "phoenix/verify", "phoenix/prompts"])
            expect(typeof fake.methods[name].cancel, name).toBe("function");
        expect(typeof fake.methods.authenticate.cancel).toBe("function");
        expect(fake.methods.rename.cancel).toBeUndefined();
        const SHELL = "com.webos.surfacemanager";
        const status = message("s1", { subscribe: true }, SHELL);
        expect(() => fake.methods.getStatus.request(status.m)).not.toThrow();
        const prompts = message("p1", { subscribe: true }, SHELL);
        expect(() => fake.methods["phoenix/prompts"].request(prompts.m)).not.toThrow();
        await tick();
        expect(status.replies[0]).toMatchObject({ returnValue: true, subscribed: true, lockMode: "pin" });
        expect(prompts.replies[0]).toMatchObject({ returnValue: true, subscribed: true, prompt: null });
        // An app asks: the shell's subscription hears it.
        fake.methods.authenticate.request(message("a1", { reason: "Copy" }, "org.example.app").m);
        await tick();
        expect(prompts.replies[prompts.replies.length - 1].prompt).toMatchObject({ appId: "org.example.app", reason: "Copy" });
        // The app's call cancelled (it went): the sheet stops asking.
        const ask2 = message("a2", { reason: "Show" }, "org.example.other");
        fake.methods.authenticate.request(ask2.m);
        await tick();
        fake.methods.authenticate.cancel!(ask2.m);
        await tick();
        expect(ask2.replies[0]).toEqual({ returnValue: true, approved: false });
        expect(prompts.replies[prompts.replies.length - 1].prompt).toMatchObject({ appId: "org.example.app" });
        // Cancelled: it hears nothing more; twice is nothing.
        expect(() => fake.methods["phoenix/prompts"].cancel!(prompts.m)).not.toThrow();
        expect(() => fake.methods["phoenix/prompts"].cancel!(prompts.m)).not.toThrow();
        const heard = prompts.replies.length;
        fake.methods.cancelAuthenticate.request(message("c1", {}, "org.example.app").m);
        await tick();
        expect(prompts.replies.length).toBe(heard);
    });
});

// Codex on #163: a read's last answer left its message in the service's
// table for the service's life.
describe("the service's open subscriptions", () => {
    it("a read's terminal answer and a refused subscription leave nothing behind", async () => {
        const fake = fakeWebosService({ "/getDeviceLockMode": { returnValue: true, lockMode: "pin", policyState: "none" } });
        const svc = loadWith("./service.js", fake);
        const SHELL = "com.webos.surfacemanager";
        // No reader on this machine: the read is refused at once.
        const read = message("v1", { session: "unlock", subscribe: true }, SHELL);
        fake.methods["phoenix/verify"].request(read.m);
        await tick();
        expect(read.replies[0]).toMatchObject({ returnValue: false });
        expect(Object.keys(svc.live)).toEqual([]);
        // The status stays until cancelled.
        const status = message("s1", { subscribe: true }, SHELL);
        fake.methods.getStatus.request(status.m);
        await tick();
        expect(Object.keys(svc.live)).toEqual(["s1"]);
        fake.methods.getStatus.cancel!(status.m);
        expect(Object.keys(svc.live)).toEqual([]);
        // An approval's call is kept only while it waits.
        const ask = message("a1", { reason: "Copy" }, "org.example.app");
        fake.methods.authenticate.request(ask.m);
        await tick();
        expect(Object.keys(svc.live)).toEqual(["a1"]);
        fake.methods.cancelAuthenticate.request(message("c1", {}, "org.example.app").m);
        await tick();
        expect(ask.replies[0]).toEqual({ returnValue: true, approved: false });
        expect(Object.keys(svc.live)).toEqual([]);
    });
});

// fprintd as dbus-next shows it (its proxy objects, interfaces and
// Properties), with one print, for service.js's own adapter.
function fakeDbusNext() {
    const dev = new EventEmitter() as Any;
    const calls: string[] = [];
    let claimed = false;
    Object.assign(dev, {
        Claim: async () => { calls.push("Claim"); if (claimed) throw Object.assign(new Error("AlreadyInUse"), { type: "net.reactivated.Fprint.Error.AlreadyInUse" }); claimed = true; },
        Release: async () => { calls.push("Release"); claimed = false; },
        ListEnrolledFingers: async () => ["right-index-finger"],
        VerifyStart: async () => { calls.push("VerifyStart"); },
        VerifyStop: async () => { calls.push("VerifyStop"); },
    });
    const manager = { GetDefaultDevice: async () => "/net/reactivated/Fprint/Device/0" };
    const props = { Get: async () => ({ value: 5 }) };
    return {
        dev, calls, get claimed() { return claimed; },
        module: { systemBus: () => ({ getProxyObject: async (_n: string, p: string) => ({
            getInterface: (iface: string) => iface.endsWith(".Manager") ? manager : iface.endsWith("Properties") ? props : dev,
        }) }) },
    };
}

describe("a fprintd read through service.js", () => {
    it("its match ends the subscription: nothing stays in live, the reader is released", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-biometric-"));
        const bootId = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
        fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ fingers: [{ id: "f1", name: "Finger 1", ref: "right-index-finger" }],
            nextId: 2, unlockEnabled: true, failures: 0, required: null, passcodeBoot: bootId, lastPasscodeAt: Date.now(), pendingRemoval: [] }));
        fs.writeFileSync(path.join(dir, "device.json"), JSON.stringify({ fingerprint: { backend: "fprintd", sensor: "usb" } }));
        const env = { dir: process.env.PHOENIX_BIOMETRIC_DIR, cfg: process.env.PHOENIX_DEVICE_CONFIG };
        process.env.PHOENIX_BIOMETRIC_DIR = dir;
        process.env.PHOENIX_DEVICE_CONFIG = path.join(dir, "device.json");
        try {
            const fake = fakeWebosService({ "/getDeviceLockMode": { returnValue: true, lockMode: "pin", policyState: "none" } });
            const dbus = fakeDbusNext();
            const svc = loadWith("./service.js", fake, dbus.module);
            const read = message("v1", { session: "unlock", subscribe: true }, "com.webos.surfacemanager");
            fake.methods["phoenix/verify"].request(read.m);
            await tick();
            expect(read.replies[0]).toMatchObject({ event: "started" });
            expect(Object.keys(svc.live)).toEqual(["v1"]);
            expect(dbus.calls).toContain("VerifyStart");
            dbus.dev.emit("VerifyStatus", "verify-match", true);
            await tick();
            expect(read.replies[read.replies.length - 1]).toMatchObject({ event: "match" });
            expect(Object.keys(svc.live)).toEqual([]);
            expect(dbus.claimed).toBe(false);
        } finally {
            process.env.PHOENIX_BIOMETRIC_DIR = env.dir;
            process.env.PHOENIX_DEVICE_CONFIG = env.cfg;
            if (env.dir === undefined) delete process.env.PHOENIX_BIOMETRIC_DIR;
            if (env.cfg === undefined) delete process.env.PHOENIX_DEVICE_CONFIG;
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("com.palm.systemmanager's service.js on webos-service", () => {
    it("a getLockStatus subscription: answered, and stopped through the method's cancel callback", async () => {
        const fake = fakeWebosService();
        loadWith("../systemmanager/service.js", fake);
        const m = fake.methods.getLockStatus;
        expect(typeof m.cancel).toBe("function");
        const sub = message("l1", { subscribe: true }, "org.example.app");
        expect(() => m.request(sub.m)).not.toThrow();
        await tick();
        expect(sub.replies[0]).toMatchObject({ returnValue: true, subscribed: true });
        const SHELL = "com.webos.surfacemanager";
        fake.methods["phoenix/report"].request(message("r1", { deviceLocked: false }, SHELL).m);
        await tick();
        expect(sub.replies[sub.replies.length - 1]).toMatchObject({ locked: false });
        m.cancel!(sub.m);
        const heard = sub.replies.length;
        fake.methods["phoenix/report"].request(message("r2", { deviceLocked: true }, SHELL).m);
        await tick();
        expect(sub.replies.length).toBe(heard);
    });
});
