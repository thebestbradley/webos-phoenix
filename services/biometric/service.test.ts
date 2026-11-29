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

function loadWith(file: string, fake: Any) {
    const M = Module as Any;
    const load = M._load;
    M._load = function (request: string, ...rest: Any[]) {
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
