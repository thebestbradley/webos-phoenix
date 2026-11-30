// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// com.webosphoenix.biometric on a device: the fprintd backend against a fake
// fprintd (the repository has no D-Bus fake, so this stands in for the
// connection backends.js is given: fprintd's methods, its claim and its
// signals, as fprintd's src/device.c answers them), the Halium stub, the
// choice by device.json, and the core's rules with that reader under it.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const backends = require("./backends.js") as Any;
const bio = require("./biometric.js") as Any;

const DEVICE = "/net/reactivated/Fprint/Device/0";

// fprintd with one reader: its calls, its claim, the prints it holds by
// finger name, and the signals it sends.
function fakeFprintd(opts: Any = {}) {
    const calls: string[] = [];
    const listeners: Record<string, ((...a: Any[]) => void)[]> = {};
    const prints: string[] = opts.prints ? opts.prints.slice() : [];
    let claimed = false;
    let operation = "";
    const stopping: (() => void)[] = [];
    const listing: (() => void)[] = [];
    const starting: ((e?: Any) => void)[] = [];
    const err = (name: string) => Object.assign(new Error(name), { type: "net.reactivated.Fprint.Error." + name });
    const device = {
        call(method: string, ...args: Any[]) {
            calls.push(method + (args.length ? "(" + args.join(",") + ")" : ""));
            switch (method) {
            case "Claim":
                if (opts.inUse) return Promise.reject(err("AlreadyInUse"));
                if (claimed) return Promise.reject(err("AlreadyInUse"));
                claimed = true;
                return Promise.resolve();
            case "Release":
                if (!claimed) return Promise.reject(err("ClaimDevice"));
                claimed = false;
                return Promise.resolve();
            case "ListEnrolledFingers": {
                const answer = () => (prints.length ? Promise.resolve(prints.slice()) : Promise.reject(err("NoEnrolledPrints")));
                if (opts.holdList) return new Promise((res) => { listing.push(() => res(answer())); });
                return answer();
            }
            case "EnrollStart":
            case "VerifyStart":
                // holdStart: the start answers when the test says (finishStart).
                if (opts.holdStart) {
                    return new Promise<void>((res, rej) => { starting.push((e?: Any) => {
                        if (e) return rej(e);
                        if (!claimed) return rej(err("ClaimDevice"));
                        operation = method === "EnrollStart" ? "enroll:" + args[0] : "verify";
                        res();
                    }); });
                }
                if (!claimed) return Promise.reject(err("ClaimDevice"));
                // failStarts: the starts after the first n are refused.
                if (opts.failStartsAfter !== undefined && calls.filter((c) => c.startsWith(method)).length > opts.failStartsAfter)
                    return Promise.reject(err("Internal"));
                if (operation) return Promise.reject(err("AlreadyInUse"));
                operation = method === "EnrollStart" ? "enroll:" + args[0] : "verify";
                return Promise.resolve();
            case "EnrollStop":
            case "VerifyStop":
                // failStop: fprintd refuses the stop (nothing changes).
                if (opts.failStop) return Promise.reject(err("Internal"));
                // holdStop: fprintd still stopping (VerifyStop answers late).
                if (opts.holdStop) return new Promise<void>((res) => { stopping.push(() => { operation = ""; res(); }); });
                operation = "";
                return Promise.resolve();
            case "DeleteEnrolledFinger": {
                if (!claimed) return Promise.reject(err("ClaimDevice"));
                if (opts.deleteFails && opts.deleteFails.includes(String(args[0]))) return Promise.reject(err("PrintsNotDeleted"));
                const i = prints.indexOf(String(args[0]));
                if (i < 0) return Promise.reject(err("NoEnrolledPrints"));
                prints.splice(i, 1);
                return Promise.resolve();
            }
            }
            return Promise.reject(new Error("unknown method " + method));
        },
        on(signal: string, fn: Any) { (listeners[signal] = listeners[signal] || []).push(fn); },
        off(signal: string, fn: Any) { listeners[signal] = (listeners[signal] || []).filter((f) => f !== fn); },
        get(prop: string) { return prop === "num-enroll-stages" ? Promise.resolve(opts.stages ?? 3) : Promise.reject(new Error(prop)); }
    };
    const manager = {
        call(method: string) {
            calls.push("Manager." + method);
            return opts.noDevice ? Promise.reject(err("NoSuchDevice")) : Promise.resolve(DEVICE);
        },
        on() {}, off() {}, get() { return Promise.reject(new Error("none")); }
    };
    const bus = {
        proxy(service: string, path: string, iface: string) {
            expect(service).toBe("net.reactivated.Fprint");
            if (iface === "net.reactivated.Fprint.Manager") return Promise.resolve(manager);
            expect(path).toBe(DEVICE);
            expect(iface).toBe("net.reactivated.Fprint.Device");
            return Promise.resolve(device);
        }
    };
    return {
        bus, calls, prints,
        get claimed() { return claimed; },
        get operation() { return operation; },
        // fprintd's signal, once the operation has started.
        emit(signal: string, result: string, done: boolean) {
            if (signal === "EnrollStatus" && result === "enroll-completed") prints.push(operation.slice("enroll:".length));
            (listeners[signal] || []).slice().forEach((fn) => fn(result, done));
        },
        listening(signal: string) { return (listeners[signal] || []).length; },
        allowDelete() { opts.deleteFails = []; },
        set failStop(v: boolean) { opts.failStop = v; },
        holdStop() { opts.holdStop = true; },
        // holdList: ListEnrolledFingers answers when let go (finishList).
        holdList() { opts.holdList = true; },
        finishList() { opts.holdList = false; listing.splice(0).forEach((f) => f()); },
        holdStart() { opts.holdStart = true; },
        // The held start answers: with e, an error.
        finishStart(e?: Any) { opts.holdStart = false; starting.splice(0).forEach((f) => f(e)); },
        finishStopping() { opts.holdStop = false; stopping.splice(0).forEach((f) => f()); }
    };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 10; i++) await tick(); }

describe("fprintd backend", () => {
    it("finds the default device and its enrol stages", async () => {
        const f = fakeFprintd({ stages: 5 });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root", sensor: "usb" });
        expect(await r.info()).toEqual({ available: true, sensor: "usb", stages: 5 });
        const none = backends.createFprintdBackend({ bus: fakeFprintd({ noDevice: true }).bus, user: "root" });
        expect(await none.info()).toMatchObject({ available: false, reason: "No fingerprint reader" });
    });

    it("enrols into a finger fprintd does not have: claim, start, stages, completed, stop, release", async () => {
        const f = fakeFprintd({ stages: 3, prints: ["right-index-finger"] });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
        const events: Any[] = [];
        r.enroll((e: Any) => events.push(e));
        await settle();
        expect(f.calls).toEqual(["Manager.GetDefaultDevice", "Claim(root)", "ListEnrolledFingers(root)", "EnrollStart(left-index-finger)"]);
        f.emit("EnrollStatus", "enroll-stage-passed", false);
        f.emit("EnrollStatus", "enroll-swipe-too-short", false);
        f.emit("EnrollStatus", "enroll-stage-passed", false);
        f.emit("EnrollStatus", "enroll-completed", true);
        await settle();
        expect(events).toEqual([
            { type: "progress", done: 1, needed: 3 },
            { type: "retry", message: "Too quick. Touch and hold" },
            { type: "progress", done: 2, needed: 3 },
            { type: "done", ref: "left-index-finger" }
        ]);
        expect(f.calls.slice(-2)).toEqual(["EnrollStop", "Release"]);
        expect(f.claimed).toBe(false);
        expect(f.listening("EnrollStatus")).toBe(0);
        expect(f.prints).toEqual(["right-index-finger", "left-index-finger"]);
    });

    it("says why an enrolment ended: a duplicate, a full reader, the reader in use", async () => {
        const f = fakeFprintd();
        const r = backends.createFprintdBackend({ bus: f.bus });
        const events: Any[] = [];
        r.enroll((e: Any) => events.push(e));
        await settle();
        f.emit("EnrollStatus", "enroll-duplicate", true);
        await settle();
        expect(events).toEqual([{ type: "failed", message: "This finger is already enrolled" }]);
        expect(f.claimed).toBe(false);

        const busy = backends.createFprintdBackend({ bus: fakeFprintd({ inUse: true }).bus });
        const e2: Any[] = [];
        busy.enroll((e: Any) => e2.push(e));
        await settle();
        expect(e2).toEqual([{ type: "failed", message: "The reader is in use" }]);
    });

    it("stops and releases the reader when cancelled", async () => {
        const f = fakeFprintd();
        const r = backends.createFprintdBackend({ bus: f.bus });
        const h = r.enroll(() => {});
        await settle();
        expect(f.operation).toBe("enroll:right-index-finger");
        h.cancel();
        await settle();
        expect(f.calls.slice(-2)).toEqual(["EnrollStop", "Release"]);
        expect(f.claimed).toBe(false);
        // Cancelled before the claim: it is given back as soon as it comes.
        const g = fakeFprintd();
        backends.createFprintdBackend({ bus: g.bus }).enroll(() => {}).cancel();
        await settle();
        expect(g.claimed).toBe(false);
        expect(g.operation).toBe("");
    });

    it("verifies any finger; a no-match starts the next verify, a partial read is a retry", async () => {
        const f = fakeFprintd({ prints: ["right-index-finger"] });
        const r = backends.createFprintdBackend({ bus: f.bus });
        const events: Any[] = [];
        r.verify((e: Any) => events.push(e));
        await settle();
        expect(f.calls).toEqual(["Manager.GetDefaultDevice", "Claim(root)", "VerifyStart(any)"]);
        f.emit("VerifyStatus", "verify-no-match", true);
        await settle();
        expect(f.calls.slice(-2)).toEqual(["VerifyStop", "VerifyStart(any)"]);
        f.emit("VerifyStatus", "verify-finger-not-centered", false);
        f.emit("VerifyStatus", "verify-match", true);
        await settle();
        expect(events).toEqual([{ type: "nomatch" }, { type: "retry", message: "Centre your finger on the sensor" }, { type: "match" }]);
        expect(f.calls.slice(-2)).toEqual(["VerifyStop", "Release"]);
        expect(f.claimed).toBe(false);
    });

    it("removes a print by its finger name, claimed", async () => {
        const f = fakeFprintd({ prints: ["right-index-finger", "left-thumb"] });
        const r = backends.createFprintdBackend({ bus: f.bus });
        await r.remove("left-thumb");
        expect(f.prints).toEqual(["right-index-finger"]);
        expect(f.calls).toEqual(["Manager.GetDefaultDevice", "Claim(root)", "DeleteEnrolledFinger(left-thumb)", "Release"]);
        // Already gone (fprintd: NoEnrolledPrints): removed, not an error.
        await r.remove("left-thumb");
        expect(f.claimed).toBe(false);
        // A print the reader would not delete is an error.
        const g = fakeFprintd({ prints: ["left-thumb"], deleteFails: ["left-thumb"] });
        await expect(backends.createFprintdBackend({ bus: g.bus }).remove("left-thumb")).rejects.toThrow();
        expect(g.claimed).toBe(false);
    });
});

describe("the reader by device.json", () => {
    it("fprintd, Halium's stub, or none", async () => {
        const f = fakeFprintd();
        const fp = backends.chooseBackend({ backend: "fprintd", sensor: "usb" }, { bus: () => f.bus, user: "root" });
        expect(await fp.info()).toMatchObject({ available: true, sensor: "usb" });
        const noClient = backends.chooseBackend({ backend: "fprintd" }, { bus: () => { throw new Error("no dbus-next"); } });
        expect(await noClient.info()).toMatchObject({ available: false, reason: "No D-Bus client for fprintd" });
        const halium = backends.chooseBackend({ backend: "halium", sensor: "spacebar" }, {});
        expect(await halium.info()).toMatchObject({ available: false, sensor: "spacebar" });
        expect((await halium.info()).reason).toMatch(/Halium bridge/);
        const events: Any[] = [];
        halium.verify((e: Any) => events.push(e));
        await settle();
        expect(events[0].type).toBe("failed");
        expect(await backends.chooseBackend(null, {}).info()).toMatchObject({ available: false, reason: "No fingerprint reader" });
    });
});

// The core over the fprintd backend: what Settings and the shell see.
describe("the service over fprintd", () => {
    function world(opts: Any = {}) {
        const f = fakeFprintd({ stages: 2, ...(opts.fprintd || {}) });
        let saved: Any = null;
        let now = 1_000_000;
        const passcode: Any = { code: "2580", mode: opts.mode || "pin", matched: 0, hold: false, release: null };
        const core = bio.createBiometric({
            state: { load: () => (saved ? JSON.parse(saved) : null), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: backends.createFprintdBackend({ bus: f.bus, user: "root" }),
            passcode: {
                verify: (p: string) => {
                    const good = p === passcode.code;
                    const answer = () => { if (good) { passcode.matched++; core.passcodeEvent("matched"); } return good; };
                    // hold: the check waits until the test calls release().
                    if (passcode.hold) return new Promise((r) => { passcode.release = () => r(answer()); });
                    return Promise.resolve(answer());
                },
                lockMode: () => Promise.resolve(passcode.mode)
            },
            now: () => now,
            bootId: () => "boot-1",
            random: (() => { let n = 0; return () => "token-" + ++n; })(),
            isShell: (s: string) => s === "shell",
            isSystemManager: (s: string) => s === "sm",
            appOf: (s: string) => s
        });
        // A finger enrolled as Settings does it.
        const enrol = async () => {
            const { token } = await core.methods.authorize({ passCode: "2580" }, "settings");
            const stream: Any[] = [];
            await core.methods.enroll({ token, subscribe: true }, "settings", (r: Any) => stream.push(r));
            await settle();
            f.emit("EnrollStatus", "enroll-completed", true);
            await settle();
            return stream;
        };
        const verify = async () => {
            const events: Any[] = [];
            const first = await core.methods["phoenix/verify"]({ session: "unlock", subscribe: true }, "shell", (r: Any) => events.push(r));
            await settle();
            return { first, events };
        };
        return { f, core, passcode, enrol, verify, state: () => JSON.parse(saved || "null"),
                 setState: (o: Any) => { saved = JSON.stringify(o); }, advance: (ms: number) => { now += ms; } };
    }

    // Codex on #162 (6fb99fd1): a token named after an inherited property
    // ("constructor", "__proto__", "toString") looked up a truthy value on
    // Object.prototype and passed, so enrolling needed no passcode.
    it("an enrolment token must be one authorize issued, not an inherited name", async () => {
        const w = world();
        for (const token of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
            const r = await w.core.methods.enroll({ token, subscribe: true }, "settings", () => {});
            expect(r, token).toMatchObject({ returnValue: false, errorCode: "NOT_AUTHORIZED" });
        }
        expect(w.f.operation).toBeFalsy();
        const { token } = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        const ok = await w.core.methods.enroll({ token, subscribe: true }, "settings", () => {});
        expect(ok).toMatchObject({ stage: "started" });
    });

    // Codex on #162 (71593bc9): enrolling took over from a read whose
    // VerifyStop had not answered yet, and claimed the reader it still held.
    it("an enrolment taking over from a read waits for the reader to be released", async () => {
        const w = world();
        await w.enrol();
        const r = await w.verify();
        expect(r.first).toMatchObject({ event: "started" });
        expect(w.f.operation).toBe("verify");
        const { token } = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        w.f.holdStop();
        const stream: Any[] = [];
        const pending = w.core.methods.enroll({ token, subscribe: true }, "settings", (x: Any) => stream.push(x));
        await settle();
        expect(r.events[r.events.length - 1]).toMatchObject({ errorCode: "CANCELLED" });
        expect(w.f.claimed).toBe(true);
        expect(w.f.operation).toBe("verify", "the read is still stopping");
        w.f.finishStopping();
        const first = await pending;
        await settle();
        expect(stream.filter((x) => x.returnValue === false)).toEqual([]);
        expect(first).toMatchObject({ stage: "started" });
        expect(w.f.operation).toBe("enroll:left-index-finger");
        w.f.emit("EnrollStatus", "enroll-completed", true);
        await settle();
        expect(w.state().fingers.length).toBe(2);
    });

    // Codex on #162: removals ran at once, each claiming the reader; all but
    // one failed (AlreadyInUse), silently, and the prints stayed.
    it("turning the passcode off removes every print from the reader, one at a time", async () => {
        const w = world();
        await w.enrol();
        await w.enrol();
        expect(w.f.prints).toEqual(["right-index-finger", "left-index-finger"]);
        await w.core.passcodeEvent("removed");
        await settle();
        expect(w.f.prints).toEqual([]);
        expect(w.state().fingers).toEqual([]);
        expect(w.state().pendingRemoval || []).toEqual([]);
        expect(w.f.claimed).toBe(false);
    });

    it("keeps a print the reader would not delete, retries it, and reads no finger until it is gone", async () => {
        const w = world({ fprintd: { deleteFails: ["left-index-finger"] } });
        await w.enrol();
        await w.enrol();
        await w.core.passcodeEvent("removed");
        await settle();
        expect(w.f.prints).toEqual(["left-index-finger"]);
        expect(w.state().pendingRemoval).toEqual(["left-index-finger"]);
        // A new passcode and a new finger: the left-over print must not unlock.
        w.passcode.mode = "pin";
        await w.core.passcodeEvent("matched");
        await w.enrol();
        const r = await w.verify();
        expect(r.first).toMatchObject({ returnValue: false, errorCode: "NOT_AVAILABLE" });
        expect(w.f.operation).toBe("");
        // Once the reader lets it go, reading resumes.
        w.f.allowDelete();
        const r2 = await w.verify();
        expect(r2.first).toMatchObject({ event: "started" });
        expect(w.f.prints).toEqual(["right-index-finger"]);
        expect(w.state().pendingRemoval).toEqual([]);
    });

    it("refuses to read while the reader holds a print Phoenix does not know, removing it first", async () => {
        const w = world({ fprintd: { prints: ["left-thumb"] } });
        await w.enrol();
        expect(w.f.prints).toEqual(["left-thumb", "right-index-finger"]);
        const r = await w.verify();
        expect(r.first).toMatchObject({ event: "started" });
        expect(w.f.prints).toEqual(["right-index-finger"], "the stranger's print is deleted before any verify");
        // One the reader will not delete: no reading at all.
        const v = world({ fprintd: { prints: ["left-thumb"], deleteFails: ["left-thumb"] } });
        await v.enrol();
        expect((await v.verify()).first).toMatchObject({ returnValue: false, errorCode: "NOT_AVAILABLE" });
        expect(v.f.operation).toBe("");
    });

    // Codex on #162 (4735156599): a pending removal whose print was already
    // gone stayed pending for ever (fprintd answers NoEnrolledPrints), and
    // no finger was read again. A removal overlapping the passcode's
    // removal, and a service stopped between deleting and saving, leave one.
    it("a removal overlapping the passcode's removal leaves nothing pending", async () => {
        const w = world();
        await w.enrol();
        const removing = w.core.methods.remove({ id: "f1" }, "settings");
        await w.core.passcodeEvent("removed");
        expect(await removing).toMatchObject({ returnValue: true });
        await settle();
        expect(w.f.prints).toEqual([]);
        expect(w.state().pendingRemoval).toEqual([]);
        // A new passcode and a new finger are read.
        await w.core.passcodeEvent("matched");
        await w.enrol();
        const r = await w.verify();
        expect(r.first).toMatchObject({ event: "started" });
    });

    it("a pending removal the reader no longer holds is done, not kept", async () => {
        const w = world();
        await w.enrol();
        // Stopped after fprintd deleted it, before the state was saved.
        const s = w.state();
        s.pendingRemoval = ["left-thumb"];
        w.setState(s);
        const r = await w.verify();
        expect(r.first).toMatchObject({ event: "started" });
        expect(w.state().pendingRemoval).toEqual([]);
    });

    // Codex on #163 (05206f95): a passcode change while authorize was still
    // checking the old passcode issued a token after the revocation.
    it("a passcode change while authorize is checking issues no token", async () => {
        for (const ev of ["changed", "removed"]) {
            const w = world();
            w.passcode.hold = true;
            const pending = w.core.methods.authorize({ passCode: "2580" }, "settings");
            await settle();
            await w.core.passcodeEvent(ev);
            w.passcode.release();
            const r = await pending;
            expect(r, ev).toMatchObject({ returnValue: false, errorCode: "NOT_AUTHORIZED" });
            expect(r.token, ev).toBeUndefined();
        }
        // Without a change in between, the same check gives a token.
        const w = world();
        w.passcode.hold = true;
        const pending = w.core.methods.authorize({ passCode: "2580" }, "settings");
        await settle();
        w.passcode.release();
        expect(await pending).toMatchObject({ token: expect.any(String) });
    });

    // Codex on #162: a token from before the passcode changed still enrolled.
    it("a changed or removed passcode revokes tokens and ends an enrolment", async () => {
        const w = world();
        const { token } = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        await w.core.passcodeEvent("changed");
        expect(await w.core.methods.enroll({ token }, "settings")).toMatchObject({ returnValue: false, errorCode: "NOT_AUTHORIZED" });
        const t2 = (await w.core.methods.authorize({ passCode: "2580" }, "settings")).token;
        const stream: Any[] = [];
        await w.core.methods.enroll({ token: t2, subscribe: true }, "settings", (r: Any) => stream.push(r));
        await settle();
        expect(w.f.operation).toMatch(/^enroll:/);
        await w.core.passcodeEvent("changed");
        await settle();
        expect(stream[stream.length - 1]).toMatchObject({ returnValue: false });
        expect(w.f.operation).toBe("");
        expect(w.f.claimed).toBe(false);
        w.f.emit("EnrollStatus", "enroll-completed", true);
        await settle();
        expect(w.state()?.fingers ?? []).toEqual([]);
        const t3 = (await w.core.methods.authorize({ passCode: "2580" }, "settings")).token;
        await w.core.passcodeEvent("removed");
        expect(await w.core.methods.enroll({ token: t3 }, "settings")).toMatchObject({ errorCode: "NOT_AUTHORIZED" });
    });

    it("enrols with the passcode's token, and keeps names and fprintd's finger name only", async () => {
        const w = world();
        expect(await w.core.methods.enroll({ token: "nope" }, "settings")).toMatchObject({ returnValue: false, errorCode: "NOT_AUTHORIZED" });
        expect(await w.core.methods.authorize({ passCode: "0000" }, "settings")).toMatchObject({ returnValue: false, errorCode: "WRONG_PASSCODE" });
        const auth = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        expect(auth).toMatchObject({ returnValue: true, token: "token-1", expiresIn: 600 });
        const stream: Any[] = [];
        const first = await w.core.methods.enroll({ token: auth.token, subscribe: true }, "settings", (r: Any) => stream.push(r));
        expect(first).toMatchObject({ stage: "started", needed: 2, subscribed: true });
        await settle();
        w.f.emit("EnrollStatus", "enroll-stage-passed", false);
        w.f.emit("EnrollStatus", "enroll-completed", true);
        await settle();
        expect(stream.map((r) => r.stage)).toEqual(["progress", "done"]);
        expect(stream[1].finger).toEqual({ id: "f1", name: "Finger 1" });
        expect(w.state().fingers).toEqual([{ id: "f1", name: "Finger 1", ref: "right-index-finger" }]);
        expect(JSON.stringify(w.state())).not.toMatch(/template|print/i);
        const st = await w.core.methods.getStatus({}, "settings");
        expect(st).toMatchObject({ available: true, canUnlock: true, passcodeRequired: null, fingers: [{ id: "f1", name: "Finger 1" }] });
        // The token runs out.
        w.advance(bio.TOKEN_MS + 1);
        expect(await w.core.methods.enroll({ token: auth.token }, "settings")).toMatchObject({ errorCode: "NOT_AUTHORIZED" });
    });

    it("needs a passcode to enrol at all", async () => {
        const w = world({ mode: "none" });
        expect(await w.core.methods.authorize({ passCode: "" }, "settings")).toMatchObject({ errorCode: "NO_PASSCODE" });
    });

    it("unlocks through fprintd's verify; removing takes the print off the reader", async () => {
        const w = world();
        const { token } = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        await w.core.methods.enroll({ token }, "settings", () => {});
        await settle();
        w.f.emit("EnrollStatus", "enroll-completed", true);
        await settle();
        const events: Any[] = [];
        expect(await w.core.methods["phoenix/verify"]({ session: "unlock" }, "app", () => {})).toMatchObject({ errorCode: "DENIED" });
        expect(await w.core.methods["phoenix/verify"]({ session: "unlock", subscribe: true }, "shell", (r: Any) => events.push(r)))
            .toMatchObject({ event: "started" });
        await settle();
        w.f.emit("VerifyStatus", "verify-match", true);
        await settle();
        expect(events).toEqual([{ returnValue: true, event: "match", id: "" }]);
        expect(w.f.claimed).toBe(false);
        expect(await w.core.methods.remove({ id: "f1" }, "settings")).toMatchObject({ returnValue: true });
        expect(w.f.prints).toEqual([]);
        expect(w.state().fingers).toEqual([]);
    });
});

// Codex on #162 (41ad1543): a read or an enrolment cancelled while it was
// still setting up (status, the reader's cleanup) started the reader all the
// same, after its caller had gone; on fprintd that claim blocks the next.
describe("cancelled while setting up", () => {
    function slowWorld() {
        let release: () => void = () => {};
        let slow = false;
        const calls = { verify: 0, enroll: 0, cancelled: 0 };
        let saved: Any = JSON.stringify({ ...bio.emptyState(), fingers: [{ id: "f1", name: "Finger 1", ref: "t1" }],
                                          passcodeBoot: "boot-1", lastPasscodeAt: 1_000_000 });
        const reader = {
            info: () => {
                const r = { available: true, sensor: "spacebar", stages: 3 };
                return slow ? new Promise((res) => { release = () => res(r); }) : Promise.resolve(r);
            },
            verify: () => { calls.verify++; return { cancel() { calls.cancelled++; } }; },
            enroll: () => { calls.enroll++; return { cancel() { calls.cancelled++; } }; },
            remove: () => Promise.resolve(),
            list: () => Promise.resolve(["t1"]),
        };
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader,
            passcode: { verify: async (p: string) => p === "2580", lockMode: async () => "pin" },
            now: () => 1_000_000, bootId: () => "boot-1", random: () => "tok",
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
        return { core, calls, slowDown() { slow = true; }, fast() { slow = false; }, release: () => release(), take: () => release };
    }

    it("a read cancelled before it started never starts the reader", async () => {
        const w = slowWorld();
        w.slowDown();
        const emitted: Any[] = [];
        const pending = w.core.methods["phoenix/verify"]({ session: "prompt", purpose: "prompt", subscribe: true }, "shell", (r: Any) => emitted.push(r));
        expect(await w.core.methods["phoenix/cancelVerify"]({ session: "prompt" }, "shell")).toMatchObject({ returnValue: true });
        w.release();
        expect(await pending).toMatchObject({ returnValue: false, errorCode: "CANCELLED" });
        await settle();
        expect(w.calls.verify).toBe(0);
    });

    it("a newer read of the same session replaces one still setting up", async () => {
        const w = slowWorld();
        w.slowDown();
        const first = w.core.methods["phoenix/verify"]({ session: "unlock", subscribe: true }, "shell", () => {});
        const firstRelease = w.take();
        w.slowDown();
        const second = w.core.methods["phoenix/verify"]({ session: "unlock", subscribe: true }, "shell", () => {});
        firstRelease();
        w.release();
        expect(await first).toMatchObject({ errorCode: "CANCELLED" });
        expect(await second).toMatchObject({ event: "started" });
        expect(w.calls.verify).toBe(1);
    });

    it("an enrolment cancelled before it started never starts the reader", async () => {
        const w = slowWorld();
        const { token } = await w.core.methods.authorize({ passCode: "2580" }, "settings");
        w.slowDown();
        const pending = w.core.methods.enroll({ token, subscribe: true }, "settings", () => {});
        await w.core.methods.cancelEnroll({}, "settings");
        w.release();
        expect(await pending).toMatchObject({ returnValue: false, errorCode: "CANCELLED" });
        await settle();
        expect(w.calls.enroll).toBe(0);
        // And the reader is free for the next one.
        w.fast();
        expect(await w.core.methods.enroll({ token, subscribe: true }, "settings", () => {})).toMatchObject({ stage: "started" });
        expect(w.calls.enroll).toBe(1);
    });
});

// Codex on #162 (51a560d3): an enrolment cancelled after its claim, while
// fprintd still listed the prints, went on to EnrollStart, and its error
// path then released the next operation's claim.
describe("fprintd: a cancelled operation never touches the reader again", () => {
    // The clean-up waits for the call that is out (one at a time), so a
    // late answer never lands on the next operation's claim.
    it("an enrolment cancelled during its set-up starts nothing and releases only its own claim", async () => {
        const f = fakeFprintd({ stages: 3 });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
        f.holdList();
        const events: Any[] = [];
        const h = r.enroll((e: Any) => events.push(e));
        await settle();
        expect(f.calls).toEqual(["Manager.GetDefaultDevice", "Claim(root)", "ListEnrolledFingers(root)"]);
        let freed = false;
        const done = h.cancel().then(() => { freed = true; });
        await settle();
        expect(freed).toBe(false, "the prints' list is still out");
        f.finishList();
        await done;
        expect(f.claimed).toBe(false);
        expect(f.calls.filter((c) => c.startsWith("EnrollStart"))).toEqual([]);
        // The next operation claims the reader, and keeps it.
        const v = r.verify(() => {});
        await settle();
        expect(f.operation).toBe("verify");
        expect(f.claimed).toBe(true, "the read's claim is still the read's");
        expect(events).toEqual([]);
        await v.cancel();
        expect(f.claimed).toBe(false);
    });

    it("a read cancelled after a no-match does not start again", async () => {
        const f = fakeFprintd({ prints: ["right-index-finger"], holdStop: false });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
        const h = r.verify(() => {});
        await settle();
        f.holdStop();
        f.emit("VerifyStatus", "verify-no-match", true);
        const done = h.cancel();
        f.finishStopping();
        await done;
        await settle();
        expect(f.calls.filter((c) => c === "VerifyStart(any)").length).toBe(1);
        expect(f.claimed).toBe(false);
    });

    // Codex on #162 (4735156592): a cancel while VerifyStart was out, and
    // VerifyStart failing before the cancel's Stop answered, settled the
    // cancel at once: the next read then found the claim still held.
    it("a start that fails during a cancel's Stop settles the cancel only once the claim is released", async () => {
        const f = fakeFprintd({ prints: ["right-index-finger"] });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
        f.holdStart();
        const h = r.verify(() => {});
        await settle();
        expect(f.calls).toContain("VerifyStart(any)");
        f.holdStop();
        let freed = false;
        const done = h.cancel().then(() => { freed = true; });
        f.finishStart(Object.assign(new Error("Internal"), { type: "net.reactivated.Fprint.Error.Internal" }));
        await settle();
        expect(f.claimed).toBe(true);
        expect(freed).toBe(false, "the reader is still claimed");
        f.finishStopping();
        await done;
        expect(f.claimed).toBe(false);
        expect(f.calls.filter((c) => c === "Release").length).toBe(1);
        const v = r.verify(() => {});
        await settle();
        expect(f.operation).toBe("verify");
        await v.cancel();
    });

    // Codex on #162 (4735306654): after a no-match, a VerifyStop or the
    // next VerifyStart that failed was only logged: the read stayed live,
    // claimed, reading nothing, and its caller never heard it end.
    for (const how of ["VerifyStart", "VerifyStop"]) {
        it(`a read whose restart fails (${how}) ends, failed, and frees the reader`, async () => {
            const f = fakeFprintd({ prints: ["right-index-finger"], ...(how === "VerifyStart" ? { failStartsAfter: 1 } : {}) });
            const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
            const events: Any[] = [];
            r.verify((e: Any) => events.push(e));
            await settle();
            expect(f.operation).toBe("verify");
            if (how === "VerifyStop") f.failStop = true;
            f.emit("VerifyStatus", "verify-no-match", true);
            await settle();
            expect(events).toEqual([{ type: "nomatch" }, { type: "failed", message: "The reader failed" }]);
            expect(f.claimed).toBe(false);
        });
    }

    it("a removal that could not claim the reader releases nobody's claim", async () => {
        const f = fakeFprintd({ prints: ["left-thumb"] });
        const r = backends.createFprintdBackend({ bus: f.bus, user: "root" });
        r.verify(() => {});
        await settle();
        await expect(r.remove("left-thumb")).rejects.toThrow();
        expect(f.claimed).toBe(true);
        expect(f.operation).toBe("verify");
    });
});

// Codex on #162 (51a560d3): a failed lock-mode query read as "no passcode",
// so authenticate answered NOT_AVAILABLE and Passwords showed the secret.
describe("a lock mode that cannot be read is not \"no passcode\"", () => {
    function core(lockMode: () => Promise<string>) {
        let saved: Any = JSON.stringify({ ...bio.emptyState(), fingers: [{ id: "f1", name: "Finger 1", ref: "t1" }],
                                          passcodeBoot: "boot-1", lastPasscodeAt: 1_000_000 });
        return bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: { info: async () => ({ available: true, sensor: "", stages: 3 }), verify: () => ({ cancel() {} }),
                      enroll: () => ({ cancel() {} }), remove: async () => {}, list: async () => ["t1"] },
            passcode: { verify: async () => true, lockMode },
            now: () => 1_000_000, bootId: () => "boot-1", random: () => "tok",
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
    }
    it("authenticate, authorize, verify and the status fail closed", async () => {
        const c = core(() => Promise.reject(new Error("systemmanager is down")));
        expect(await c.methods.authenticate({ reason: "Copy" }, "app")).toMatchObject({ returnValue: false, errorCode: "LOCK_STATE_UNKNOWN" });
        expect(await c.methods.authorize({ passCode: "2580" }, "settings")).toMatchObject({ errorCode: "LOCK_STATE_UNKNOWN" });
        expect(await c.methods["phoenix/verify"]({ session: "unlock" }, "shell")).toMatchObject({ returnValue: false });
        const st = await c.methods.getStatus({}, "settings");
        expect(st.lockMode).toBe("unknown");
        expect(st.canUnlock).toBe(false);
        // Only a confirmed "none" is "no passcode".
        expect(await core(async () => "none").methods.authenticate({ reason: "Copy" }, "app")).toMatchObject({ errorCode: "NOT_AVAILABLE" });
        expect(await core(async () => "pinn").methods.authenticate({ reason: "Copy" }, "app")).toMatchObject({ errorCode: "LOCK_STATE_UNKNOWN" });
    });
});

// Read end to end for #162: a sixth print the reader made (another
// enrolment finished first) was removed beside the enrolment's release and
// its failure ignored.
describe("a print enrolled past the limit", () => {
    it("is removed in turn and kept listed until the reader deletes it", async () => {
        let saved: Any = JSON.stringify({ ...bio.emptyState(), passcodeBoot: "boot-1", lastPasscodeAt: 1_000_000,
            fingers: [1, 2, 3, 4].map((n) => ({ id: "f" + n, name: "Finger " + n, ref: "t" + n })) });
        let onEvent: Any = null;
        const removed: string[] = [];
        let refuse = true;
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: { info: async () => ({ available: true, sensor: "", stages: 1 }),
                      enroll: (fn: Any) => { onEvent = fn; return { cancel: () => Promise.resolve() }; },
                      verify: () => ({ cancel: () => Promise.resolve() }),
                      remove: async (ref: string) => { if (refuse) throw new Error("in use"); removed.push(ref); },
                      list: async () => JSON.parse(saved).fingers.map((f: Any) => f.ref).concat(removed.includes("t6") || !onEvent ? [] : ["t6"]) },
            passcode: { verify: async () => true, lockMode: async () => "pin" },
            now: () => 1_000_000, bootId: () => "boot-1", random: () => "tok",
            isShell: () => true, isSystemManager: () => false, appOf: (s: string) => s,
        });
        const { token } = await core.methods.authorize({ passCode: "2580" }, "settings");
        const stream: Any[] = [];
        await core.methods.enroll({ token, subscribe: true }, "settings", (r: Any) => stream.push(r));
        // Another finger made it to five meanwhile.
        const st = JSON.parse(saved);
        st.fingers.push({ id: "f5", name: "Finger 5", ref: "t5" });
        saved = JSON.stringify(st);
        onEvent({ type: "done", ref: "t6" });
        await settle();
        expect(stream[stream.length - 1]).toMatchObject({ errorCode: "FULL" });
        expect(JSON.parse(saved).pendingRemoval).toEqual(["t6"]);
        refuse = false;
        expect(await core.methods["phoenix/verify"]({ session: "unlock" }, "shell")).toMatchObject({ event: "started" });
        expect(removed).toEqual(["t6"]);
        expect(JSON.parse(saved).pendingRemoval).toEqual([]);
    });
});

// Codex on #162 (cf10948c): an app's view that went while its approval
// waited withdraws it: the sheet stops asking and the answer is no.
describe("cancelAuthenticate", () => {
    it("withdraws the caller's approval, and only the caller's", async () => {
        const saved: Any = { v: JSON.stringify({ ...bio.emptyState(), passcodeBoot: "boot-1", lastPasscodeAt: 1 }) };
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved.v), save: (o: Any) => { saved.v = JSON.stringify(o); } },
            reader: backends.createNoReader(),
            passcode: { verify: async () => true, lockMode: async () => "pin" },
            now: () => 1_000, bootId: () => "boot-1", random: (() => { let n = 0; return () => "t" + ++n; })(),
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
        const a = core.methods.authenticate({ reason: "Copy" }, "passwords");
        const b = core.methods.authenticate({ reason: "Sign in" }, "other");
        await settle();
        expect((await core.methods["phoenix/prompts"]({}, "shell")).prompt.appId).toBe("passwords");
        expect(await core.methods.cancelAuthenticate({}, "passwords")).toMatchObject({ returnValue: true });
        expect(await a).toEqual({ returnValue: true, approved: false });
        expect((await core.methods["phoenix/prompts"]({}, "shell")).prompt.appId).toBe("other");
        await core.methods["phoenix/answer"]({ token: (await core.methods["phoenix/prompts"]({}, "shell")).prompt.token, approved: true }, "shell");
        expect(await b).toEqual({ returnValue: true, approved: true });
    });
});

// Codex on #162 (1719b2b2): an approval cancelled while it still asked the
// status or the lock mode reached the sheet all the same, and the app's
// next one was BUSY until that stale sheet went.
describe("an approval cancelled while setting up", () => {
    function world() {
        const gates: Record<string, (() => void)[]> = { info: [], lock: [] };
        const slow: Record<string, boolean> = { info: false, lock: false };
        const wait = (k: string, v: Any) => (slow[k] ? new Promise((res) => { gates[k].push(() => res(v)); }) : Promise.resolve(v));
        let saved = JSON.stringify({ ...bio.emptyState(), passcodeBoot: "boot-1", lastPasscodeAt: 1 });
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: { info: () => wait("info", { available: false, sensor: "", reason: "none" }), enroll: () => ({ cancel() {} }),
                      verify: () => ({ cancel() {} }), remove: async () => {} },
            passcode: { verify: async () => true, lockMode: () => wait("lock", "pin") },
            now: () => 1_000, bootId: () => "boot-1", random: (() => { let n = 0; return () => "t" + ++n; })(),
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
        return { core, slow, open: (k: string) => { slow[k] = false; gates[k].splice(0).forEach((g) => g()); } };
    }
    for (const step of ["info", "lock"]) {
        it(`withdrawn during the ${step === "info" ? "status" : "lock mode"}: no sheet, the answer no, the next one not BUSY`, async () => {
            const w = world();
            w.slow[step] = true;
            const first = w.core.methods.authenticate({ reason: "Copy" }, "passwords");
            await settle();
            expect(await w.core.methods.cancelAuthenticate({}, "passwords")).toMatchObject({ returnValue: true });
            w.open(step);
            expect(await first).toEqual({ returnValue: true, approved: false });
            await settle();
            expect((await w.core.methods["phoenix/prompts"]({}, "shell")).prompt).toBeNull();
            const next = w.core.methods.authenticate({ reason: "Copy" }, "passwords");
            await settle();
            const prompt = (await w.core.methods["phoenix/prompts"]({}, "shell")).prompt;
            expect(prompt).toMatchObject({ appId: "passwords" });
            await w.core.methods["phoenix/answer"]({ token: prompt.token, approved: true }, "shell");
            expect(await next).toEqual({ returnValue: true, approved: true });
        });
    }
    it("a second request of the same app while the first sets up is BUSY", async () => {
        const w = world();
        w.slow.info = true;
        const first = w.core.methods.authenticate({ reason: "Copy" }, "passwords");
        expect(await w.core.methods.authenticate({ reason: "Show" }, "passwords")).toMatchObject({ errorCode: "BUSY" });
        w.open("info");
        await settle();
        await w.core.methods["phoenix/answer"]({ token: (await w.core.methods["phoenix/prompts"]({}, "shell")).prompt.token, approved: false }, "shell");
        expect(await first).toEqual({ returnValue: true, approved: false });
    });
});

// Read for #162: a getStatus subscription cancelled while its first status
// was being asked left its watcher behind, answering a gone caller.
describe("getStatus cancelled while it asks", () => {
    it("leaves no watcher", async () => {
        let release: () => void = () => {};
        let slow = true;
        let saved = JSON.stringify(bio.emptyState());
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: { info: () => (slow ? new Promise((r) => { release = () => r({ available: false }); }) : Promise.resolve({ available: false })),
                      enroll: () => ({ cancel() {} }), verify: () => ({ cancel() {} }), remove: async () => {} },
            passcode: { verify: async () => true, lockMode: async () => "pin" },
            now: () => 1, bootId: () => "b", random: () => "t", isShell: () => true, isSystemManager: () => false, appOf: (s: string) => s,
        });
        const heard: Any[] = [];
        const emit = (r: Any) => heard.push(r);
        const first = core.methods.getStatus({ subscribe: true }, "shell", emit);
        core.unwatch(emit);
        slow = false;
        release();
        await first;
        await core.methods.setUnlockEnabled({ enabled: false });
        await settle();
        expect(heard).toEqual([]);
    });
});

// Codex on #163 (6fb99fd1): a security policy waiting for a new passcode
// (a 4-digit PIN under a new 6-digit policy) still let a finger unlock.
// The original asks for the new passcode before anything else
// (LockWindow::tryUnlock, LockWindow.cpp:1257-1287); a finger must too.
describe("a pending security policy", () => {
    function world(policy: () => Promise<string>) {
        let saved = JSON.stringify({ ...bio.emptyState(), fingers: [{ id: "f1", name: "Finger 1", ref: "t1" }],
                                     passcodeBoot: "boot-1", lastPasscodeAt: 1_000 });
        let onEvent: Any = null;
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved), save: (o: Any) => { saved = JSON.stringify(o); } },
            reader: { info: async () => ({ available: true, sensor: "", stages: 3 }), enroll: () => ({ cancel() {} }),
                      verify: (fn: Any) => { onEvent = fn; return { cancel() {} }; }, remove: async () => {}, list: async () => ["t1"] },
            passcode: { verify: async () => true, lockMode: async () => "pin", policy },
            now: () => 2_000, bootId: () => "boot-1", random: () => "tok",
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
        return { core, event: (e: Any) => onEvent(e) };
    }
    it("needs the passcode in place of a finger, and no finger is read", async () => {
        const w = world(async () => "pending");
        expect(await w.core.methods.getStatus({}, "shell")).toMatchObject({ canUnlock: false, passcodeRequired: "policy" });
        expect(await w.core.methods["phoenix/verify"]({ session: "unlock" }, "shell")).toMatchObject({ errorCode: "PASSCODE_REQUIRED", passcodeRequired: "policy" });
        // A policy that could not be read is taken as pending.
        const u = world(() => Promise.reject(new Error("down")));
        expect(await u.core.methods.getStatus({}, "shell")).toMatchObject({ canUnlock: false, passcodeRequired: "policy" });
        // An active one, or none, changes nothing.
        expect(await world(async () => "active").core.methods.getStatus({}, "shell")).toMatchObject({ canUnlock: true, passcodeRequired: null });
    });
    it("one that arrives while a finger is down turns the match into the passcode", async () => {
        let state = "none";
        const w = world(async () => state);
        const events: Any[] = [];
        expect(await w.core.methods["phoenix/verify"]({ session: "unlock", subscribe: true }, "shell", (r: Any) => events.push(r)))
            .toMatchObject({ event: "started" });
        state = "pending";
        w.event({ type: "match", ref: "t1" });
        await settle();
        expect(events).toEqual([{ returnValue: false, errorCode: "PASSCODE_REQUIRED", errorText: "Enter the passcode", passcodeRequired: "policy" }]);
    });
    // Codex on #162 (00be7e06): a lockdown or passcode change while the
    // match's policy check was out still answered "match" when it said none.
    for (const late of ["lockdown", "changed"]) {
        it(`a ${late} while the match's policy check is out ends it without a match`, async () => {
            let answer: (v: string) => void = () => {};
            let held = false;
            const w = world(() => held ? new Promise((r) => { answer = r; }) : Promise.resolve("none"));
            const events: Any[] = [];
            expect(await w.core.methods["phoenix/verify"]({ session: "approve", subscribe: true }, "shell", (r: Any) => events.push(r)))
                .toMatchObject({ event: "started" });
            held = true;
            w.event({ type: "match", ref: "t1" });
            await settle();
            if (late === "lockdown") await w.core.methods["phoenix/lockdown"]({}, "shell");
            else await w.core.passcodeEvent("changed");
            answer("none");
            await settle();
            expect(events.some((e) => e.event === "match"), JSON.stringify(events)).toBe(false);
            expect(events.length).toBe(1);
            expect(events[0].returnValue).toBe(false);
        });
    }
});

// Codex on #163 (4730649525): phoenix/prompts gave the broker a wrapper
// around emit, but unwatch(emit) removed emit itself, so a cancelled or
// replaced subscription stayed registered and kept hearing approvals.
describe("phoenix/prompts cancelled or replaced", () => {
    function world() {
        const broker = bio.createPromptBroker({ now: () => 1_000, random: (() => { let n = 0; return () => "p" + ++n; })() });
        const live = new Set<Any>();
        const watch = broker.watch, unwatchFn = broker.unwatch;
        broker.watch = (fn: Any) => { live.add(fn); watch(fn); };
        broker.unwatch = (fn: Any) => { live.delete(fn); unwatchFn(fn); };
        const saved: Any = { v: JSON.stringify({ ...bio.emptyState(), passcodeBoot: "boot-1", lastPasscodeAt: 1 }) };
        const core = bio.createBiometric({
            state: { load: () => JSON.parse(saved.v), save: (o: Any) => { saved.v = JSON.stringify(o); } },
            reader: backends.createNoReader(), prompts: broker,
            passcode: { verify: async () => true, lockMode: async () => "pin" },
            now: () => 1_000, bootId: () => "boot-1", random: (() => { let n = 0; return () => "t" + ++n; })(),
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
        return { core, live };
    }
    it("unwatch leaves no watcher, and the gone caller hears nothing", async () => {
        const w = world();
        const heard: Any[] = [];
        const emit = (r: Any) => heard.push(r);
        await w.core.methods["phoenix/prompts"]({ subscribe: true }, "shell", emit);
        w.core.unwatch(emit);
        expect(w.live.size).toBe(0);
        const asked = w.core.methods.authenticate({ reason: "Copy" }, "passwords");
        await settle();
        expect(heard).toEqual([]);
        w.core.methods.cancelAuthenticate({}, "passwords");
        await asked;
    });
    it("a subscription replaced for the same caller leaves one watcher, which unwatch removes", async () => {
        const w = world();
        const heard: Any[] = [];
        const emit = (r: Any) => heard.push(r);
        await w.core.methods["phoenix/prompts"]({ subscribe: true }, "shell", emit);
        await w.core.methods["phoenix/prompts"]({ subscribe: true }, "shell", emit);
        expect(w.live.size).toBe(1);
        const asked = w.core.methods.authenticate({ reason: "Copy" }, "passwords");
        await settle();
        expect(heard.length).toBe(1);
        expect(heard[0].prompt).toMatchObject({ appId: "passwords" });
        w.core.unwatch(emit);
        expect(w.live.size).toBe(0);
        w.core.methods.cancelAuthenticate({}, "passwords");
        await asked;
        expect(heard.length).toBe(1);
    });
});

// Codex on #162 (4733824035): a 200-character entry title made Passwords'
// reason 222 characters, which the service refused (BAD_PARAMS), so the
// approval was always "Not approved." with no sheet, even on a device with
// no passcode (the check ran first). A reason past the limit is cut to it,
// with an ellipsis, on a character's boundary; only a reason that is not
// text, or is empty, is BAD_PARAMS. The apps' client cuts it the same way
// (apps/shared/luna/src/biometric.ts), from the same limit.
// A surrogate without its pair.
const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
describe("an approval's reason past the limit", () => {
    function core(lockMode: () => Promise<string>) {
        const saved: Any = { v: JSON.stringify({ ...bio.emptyState(), passcodeBoot: "boot-1", lastPasscodeAt: 1 }) };
        return bio.createBiometric({
            state: { load: () => JSON.parse(saved.v), save: (o: Any) => { saved.v = JSON.stringify(o); } },
            reader: backends.createNoReader(),
            passcode: { verify: async () => true, lockMode },
            now: () => 1_000, bootId: () => "boot-1", random: (() => { let n = 0; return () => "t" + ++n; })(),
            isShell: (s: string) => s === "shell", isSystemManager: () => false, appOf: (s: string) => s,
        });
    }
    const long = "Copy the password for " + "x".repeat(200);
    it("is cut to the limit and asked, not refused", async () => {
        const c = core(async () => "pin");
        const asked = c.methods.authenticate({ reason: long }, "passwords");
        await settle();
        const prompt = (await c.methods["phoenix/prompts"]({}, "shell")).prompt;
        expect(prompt).not.toBeNull();
        expect(Array.from(prompt.reason as string).length).toBe(bio.REASON_MAX);
        expect(prompt.reason.startsWith("Copy the password for xxx")).toBe(true);
        expect(prompt.reason.endsWith("…")).toBe(true);
        await c.methods["phoenix/answer"]({ token: prompt.token, approved: true }, "shell");
        expect(await asked).toEqual({ returnValue: true, approved: true });
    });
    it("is not refused on a device without a passcode", async () => {
        expect(await core(async () => "none").methods.authenticate({ reason: long }, "passwords")).toMatchObject({ errorCode: "NOT_AVAILABLE" });
    });
    it("is BAD_PARAMS only when it is not text, or is empty", async () => {
        const c = core(async () => "pin");
        for (const reason of [undefined, 42, { a: 1 }, "", "  \u0007 "])
            expect(await c.methods.authenticate({ reason }, "passwords")).toMatchObject({ returnValue: false, errorCode: "BAD_PARAMS" });
    });
    it("is cut on a character's boundary, never inside a surrogate pair or an emoji", () => {
        expect(bio.REASON_MAX).toBe(200);
        expect(bio.clampReason("Copy")).toBe("Copy");
        expect(bio.clampReason("x".repeat(200))).toBe("x".repeat(200));
        const emoji = bio.clampReason("a" + "\u{1F600}".repeat(250));
        expect(Array.from(emoji).length).toBe(200);
        expect(emoji).toBe("a" + "\u{1F600}".repeat(198) + "…");
        expect(lone.test(emoji)).toBe(false);
        // A family (code points joined by ZWJ) is kept whole or left out.
        const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
        const cut = bio.clampReason("y".repeat(196) + family);
        expect(cut).toBe("y".repeat(196) + "…");
        // Control characters are spaces; the cut text is trimmed.
        expect(bio.clampReason(" a\nb ")).toBe("a b");
        expect(bio.clampReason("z".repeat(198) + "     tail")).toBe("z".repeat(198) + "…");
    });
    it("agrees with the apps' client", async () => {
        const shared = await import("../../apps/shared/luna/src/biometric");
        expect(shared.BIOMETRIC_REASON_MAX).toBe(bio.REASON_MAX);
        for (const s of ["Copy", long, "a" + "\u{1F600}".repeat(250), "y".repeat(196) + "\u{1F468}‍\u{1F469}‍\u{1F467}", " a\nb "])
            expect(shared.clampReason(s)).toBe(bio.clampReason(s));
    });
});
